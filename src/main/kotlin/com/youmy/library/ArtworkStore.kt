package com.youmy.library

import com.youmy.db.DatabaseManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.jdbc.insert
import org.jetbrains.exposed.v1.jdbc.select
import org.jetbrains.exposed.v1.jdbc.selectAll
import org.slf4j.LoggerFactory
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.UUID

class ArtworkStore(
    private val db: DatabaseManager,
    dataDir: String,
    cacheDir: String,
) {
    /** Kept for direct embedders; production passes separate data and cache directories. */
    constructor(db: DatabaseManager, cacheDir: String) : this(db, cacheDir, cacheDir)

    private val rootDir: Path = Path.of(dataDir).resolve("artworks").toAbsolutePath().normalize()
    private val legacyRootDir: Path = Path.of(cacheDir).resolve("artworks").toAbsolutePath().normalize()

    /**
     * Persists a safe raster artwork image using content-addressed SHA-256 deduplication.
     * Returns null when data is empty, exceeds [MAX_ARTWORK_BYTES], or is not an allowed raster image.
     */
    suspend fun store(
        data: ByteArray,
        mimeType: String,
        width: Int? = null,
        height: Int? = null,
        sourceType: ArtworkSourceType,
    ): String? {
        if (data.isEmpty() || data.size > MAX_ARTWORK_BYTES) return null
        val safeMime = detectMimeFromBytes(data) ?: return null

        val hash = sha256Hex(data)
        val existing = db.dbRead {
            ArtworksTable
                .selectAll()
                .where { ArtworksTable.contentHash eq hash }
                .firstOrNull()
                ?.let { it[ArtworksTable.id] to it[ArtworksTable.storagePath] }
        }
        if (existing != null) {
            ensureFileOnDisk(existing.second, data)
            return existing.first
        }

        val ext = extensionForMime(safeMime)
        val relativePath = "${hash.substring(0, 2)}/${hash.substring(2, 4)}/$hash.$ext"
        writeFileAtomically(relativePath, data, ext)

        val now = System.currentTimeMillis()
        val newId = UUID.randomUUID().toString()
        return db.dbWrite {
            val raceExistingId = ArtworksTable
                .selectAll()
                .where { ArtworksTable.contentHash eq hash }
                .firstOrNull()
                ?.get(ArtworksTable.id)
            if (raceExistingId != null) {
                raceExistingId
            } else {
                ArtworksTable.insert {
                    it[id] = newId
                    it[contentHash] = hash
                    it[ArtworksTable.mimeType] = safeMime
                    it[ArtworksTable.width] = width
                    it[ArtworksTable.height] = height
                    it[fileSize] = data.size.toLong()
                    it[storagePath] = relativePath
                    it[ArtworksTable.sourceType] = sourceType.name
                    it[createdAt] = now
                }
                newId
            }
        }
    }

    internal suspend fun matches(id: String, bytes: ByteArray): Boolean {
        val hash = sha256Hex(bytes)
        return db.dbRead {
            ArtworksTable.select(ArtworksTable.contentHash).where { ArtworksTable.id eq id }
                .singleOrNull()?.get(ArtworksTable.contentHash) == hash
        }
    }

    fun resolvePath(storagePath: String): Path {
        val resolved = rootDir.resolve(storagePath).normalize()
        require(resolved.startsWith(rootDir)) { "Artwork storage path escapes artwork root" }
        return resolved
    }

    fun resolveExistingFile(storagePath: String): Path? {
        resolveExistingIn(rootDir, storagePath)?.let { return it }
        val legacy = resolveExistingIn(legacyRootDir, storagePath) ?: return null
        val expected = storagePath.substringAfterLast('/').substringBefore('.')
        if (!expected.matches(Regex("[0-9a-f]{64}"))) return null
        return legacy.takeIf { runCatching { sha256Hex(it) == expected }.getOrDefault(false) }
    }

    /**
     * Copy referenced artwork originals from the legacy cache into the persistent data directory.
     * Copied files are verified against the database hash before an atomic move. Old cache files
     * are never deleted, already migrated files only need a size check, and failures retry later.
     */
    suspend fun migrateLegacyCache(): Int = withContext(Dispatchers.IO) {
        if (rootDir == legacyRootDir) return@withContext 0
        val rows = db.dbRead {
            ArtworksTable.selectAll().map {
                Triple(it[ArtworksTable.storagePath], it[ArtworksTable.contentHash], it[ArtworksTable.fileSize])
            }
        }
        var migrated = 0
        for ((storagePath, contentHash, fileSize) in rows) {
            if (migrateOne(storagePath, contentHash, fileSize)) migrated++
        }
        migrated
    }

    private fun resolveExistingIn(root: Path, storagePath: String): Path? {
        val candidate = runCatching { root.resolve(storagePath).normalize() }.getOrNull() ?: return null
        if (!candidate.startsWith(root) || !Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) return null
        return try {
            val realRoot = root.toRealPath()
            val realFile = candidate.toRealPath()
            if (realFile.startsWith(realRoot)) realFile else null
        } catch (_: IOException) {
            null
        }
    }

    private fun hasExpectedSize(root: Path, storagePath: String, expectedSize: Long): Boolean {
        val file = resolveExistingIn(root, storagePath) ?: return false
        return runCatching { Files.size(file) == expectedSize }.getOrDefault(false)
    }

    private fun prepareSafeParent(relativePath: String): Path {
        val target = resolvePath(relativePath)
        val parent = target.parent ?: throw IOException("Missing artwork parent")
        Files.createDirectories(rootDir)
        val realRoot = rootDir.toRealPath()
        val relativeParent = rootDir.relativize(parent)
        var current = rootDir
        for (part in relativeParent) {
            current = current.resolve(part)
            Files.createDirectories(current)
            if (Files.isSymbolicLink(current) || !Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) {
                throw IOException("Unsafe artwork directory component")
            }
        }
        val realParent = parent.toRealPath()
        if (!realParent.startsWith(realRoot)) throw IOException("Artwork path escapes storage root")
        return parent
    }

    private fun migrateOne(storagePath: String, expectedHash: String, expectedSize: Long): Boolean {
        if (hasExpectedSize(rootDir, storagePath, expectedSize)) return false
        val source = resolveExistingIn(legacyRootDir, storagePath) ?: return false
        val destination = runCatching { resolvePath(storagePath) }.getOrNull() ?: return false
        if (source == destination) return false
        return try {
            if (Files.size(source) != expectedSize || sha256Hex(source) != expectedHash) {
                logger.warn("Skipping legacy artwork with mismatched digest: {}", storagePath)
                return false
            }
            val parent = prepareSafeParent(storagePath)
            if (Files.isSymbolicLink(destination)) throw IOException("Artwork destination is a symlink")
            val temp = Files.createTempFile(parent, ".tmp-", ".art")
            try {
                Files.copy(source, temp, StandardCopyOption.REPLACE_EXISTING)
                FileChannel.open(temp, StandardOpenOption.WRITE).use { it.force(true) }
                if (Files.size(temp) != expectedSize || sha256Hex(temp) != expectedHash) {
                    throw IOException("Migrated artwork verification failed")
                }
                try {
                    Files.move(temp, destination, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
                } catch (_: Exception) {
                    Files.move(temp, destination, StandardCopyOption.REPLACE_EXISTING)
                }
                if (!isValidFile(rootDir, storagePath, expectedHash, expectedSize)) {
                    throw IOException("Migrated artwork destination verification failed")
                }
            } finally {
                runCatching { Files.deleteIfExists(temp) }
            }
            true
        } catch (e: Exception) {
            logger.warn("Failed to migrate legacy artwork {}; old cache is kept for retry", storagePath, e)
            false
        }
    }

    private suspend fun ensureFileOnDisk(storagePath: String, data: ByteArray) {
        val hash = sha256Hex(data)
        if (isValidFile(rootDir, storagePath, hash, data.size.toLong())) return
        if (rootDir != legacyRootDir) migrateOne(storagePath, hash, data.size.toLong())
        if (isValidFile(rootDir, storagePath, hash, data.size.toLong())) return
        val ext = storagePath.substringAfterLast('.', "bin")
        writeFileAtomically(storagePath, data, ext)
    }

    private fun isValidFile(root: Path, storagePath: String, expectedHash: String, expectedSize: Long): Boolean {
        val file = resolveExistingIn(root, storagePath) ?: return false
        return runCatching {
            Files.size(file) == expectedSize && sha256Hex(file) == expectedHash
        }.getOrDefault(false)
    }

    private suspend fun writeFileAtomically(relativePath: String, data: ByteArray, ext: String) {
        withContext(Dispatchers.IO) {
            val targetPath = resolvePath(relativePath)
            val parent = prepareSafeParent(relativePath)
            if (Files.isSymbolicLink(targetPath)) throw IOException("Artwork destination is a symlink")
            val tempFile = parent.resolve(".tmp-${UUID.randomUUID()}.$ext")
            try {
                Files.write(tempFile, data)
                try {
                    Files.move(
                        tempFile,
                        targetPath,
                        StandardCopyOption.REPLACE_EXISTING,
                        StandardCopyOption.ATOMIC_MOVE,
                    )
                } catch (_: Exception) {
                    Files.move(tempFile, targetPath, StandardCopyOption.REPLACE_EXISTING)
                }
            } finally {
                runCatching { Files.deleteIfExists(tempFile) }
            }
        }
    }

    private fun extensionForMime(mimeType: String): String = when (mimeType.lowercase()) {
        "image/jpeg" -> "jpg"
        "image/png" -> "png"
        "image/webp" -> "webp"
        "image/gif" -> "gif"
        "image/bmp" -> "bmp"
        "image/avif" -> "avif"
        else -> "bin"
    }

    private fun sha256Hex(data: ByteArray): String = digestHex(MessageDigest.getInstance("SHA-256").digest(data))

    private fun sha256Hex(file: Path): String {
        val digest = MessageDigest.getInstance("SHA-256")
        Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS).use { input ->
            val buf = ByteArray(65536)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digestHex(digest.digest())
    }

    private fun digestHex(digest: ByteArray): String {
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(Character.forDigit((b.toInt() shr 4) and 0xF, 16))
            sb.append(Character.forDigit(b.toInt() and 0xF, 16))
        }
        return sb.toString()
    }

    companion object {
        private val logger = LoggerFactory.getLogger(ArtworkStore::class.java)
        const val MAX_ARTWORK_BYTES: Int = 16 * 1024 * 1024

        val SAFE_ARTWORK_MIMES: Set<String> = setOf(
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif",
            "image/bmp",
            "image/avif",
        )

        fun normalizeSafeMimeOrNull(raw: String?): String? {
            val normalized = raw
                ?.substringBefore(';')
                ?.trim()
                ?.lowercase()
                ?.let { if (it == "image/jpg") "image/jpeg" else it }
                ?: return null
            return normalized.takeIf { it in SAFE_ARTWORK_MIMES }
        }

        internal fun detectMimeFromBytes(data: ByteArray): String? {
            if (data.size >= 8 &&
                (data[0].toInt() and 0xFF) == 0x89 &&
                data[1].toInt() == 'P'.code &&
                data[2].toInt() == 'N'.code &&
                data[3].toInt() == 'G'.code &&
                data[4].toInt() == 0x0D &&
                data[5].toInt() == 0x0A &&
                data[6].toInt() == 0x1A &&
                data[7].toInt() == 0x0A
            ) {
                return "image/png"
            }
            if (data.size >= 3 &&
                (data[0].toInt() and 0xFF) == 0xFF &&
                (data[1].toInt() and 0xFF) == 0xD8 &&
                (data[2].toInt() and 0xFF) == 0xFF
            ) {
                return "image/jpeg"
            }
            if (data.size >= 12 &&
                matchesAscii(data, 0, "RIFF") &&
                matchesAscii(data, 8, "WEBP")
            ) {
                return "image/webp"
            }
            if (data.size >= 6 &&
                (matchesAscii(data, 0, "GIF87a") || matchesAscii(data, 0, "GIF89a"))
            ) {
                return "image/gif"
            }
            if (data.size >= 2 && data[0].toInt() == 'B'.code && data[1].toInt() == 'M'.code) {
                return "image/bmp"
            }
            if (data.size >= 12 &&
                matchesAscii(data, 4, "ftyp") &&
                (matchesAscii(data, 8, "avif") || matchesAscii(data, 8, "avis"))
            ) {
                return "image/avif"
            }
            return null
        }

        private fun matchesAscii(bytes: ByteArray, offset: Int, expected: String): Boolean {
            if (offset < 0 || expected.length > bytes.size - offset) return false
            for (i in expected.indices) {
                if ((bytes[offset + i].toInt() and 0xFF) != expected[i].code) return false
            }
            return true
        }
    }
}
