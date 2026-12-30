package com.youmy.library

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import javax.imageio.ImageIO
import kotlin.math.roundToInt

private const val MAX_DECODE_DIMENSION = 8192
private const val THUMBNAIL_LOCK_STRIPES = 64
// Bound simultaneous full-resolution decodes when a page requests many covers.
private val artworkDispatcher = Dispatchers.IO.limitedParallelism(2)

// Arbitrary OpenSubsonic sizes are still rendered on demand, but only this bounded
// set is persisted so clients cannot grow the thumbnail cache without limit.
internal val CACHEABLE_ARTWORK_SIZES = setOf(
    16, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048,
)

internal data class ScaledArtwork(val bytes: ByteArray, val mimeType: String, val etag: String)

internal fun artworkBaseEtag(contentHash: String): String = "\"$contentHash\""

internal fun artworkThumbnailEtag(contentHash: String, maxSide: Int): String = "\"$contentHash-s$maxSide\""

internal fun ifNoneMatchMatches(headerValue: String?, currentEtag: String): Boolean {
    if (headerValue.isNullOrBlank()) return false
    val normalizedCurrent = currentEtag.removePrefix("W/")
    return headerValue.split(',').any { rawCandidate ->
        val candidate = rawCandidate.trim()
        candidate == "*" || candidate.removePrefix("W/") == normalizedCurrent
    }
}

internal sealed interface CoverArtVariant {
    val etag: String

    data class Thumbnail(val artwork: ScaledArtwork) : CoverArtVariant {
        override val etag: String get() = artwork.etag
    }

    data class Original(override val etag: String) : CoverArtVariant
    data class NotModified(override val etag: String) : CoverArtVariant
}

/**
 * Disk cache for resized cover art shared by native and OpenSubsonic endpoints.
 * Files are content-addressed by original hash and target size, written atomically,
 * and concurrent misses for the same key use a striped mutex so resizing runs once
 * without keeping an unbounded lock map.
 */
class ArtworkThumbnailCache(cacheDir: String) {
    private val rootDir: Path = Path.of(cacheDir).resolve("thumbnails").toAbsolutePath().normalize()
    private val lockStripes = Array(THUMBNAIL_LOCK_STRIPES) { Mutex() }

    internal suspend fun resolveVariant(
        path: Path,
        maxSide: Int,
        contentHash: String,
        ifNoneMatch: String?,
    ): CoverArtVariant {
        if (maxSide !in CACHEABLE_ARTWORK_SIZES) {
            return resolveVariantLocked(path, maxSide, contentHash, ifNoneMatch, useCache = false)
        }
        val lock = lockStripes[Math.floorMod("$contentHash:$maxSide".hashCode(), lockStripes.size)]
        return lock.withLock {
            resolveVariantLocked(path, maxSide, contentHash, ifNoneMatch, useCache = true)
        }
    }

    private suspend fun resolveVariantLocked(
        path: Path,
        maxSide: Int,
        contentHash: String,
        ifNoneMatch: String?,
        useCache: Boolean,
    ): CoverArtVariant {
        val baseEtag = artworkBaseEtag(contentHash)
        val thumbnailEtag = artworkThumbnailEtag(contentHash, maxSide)

        if (useCache) {
            cachedPathOrNull(contentHash, maxSide)?.let { cachedPath ->
                if (ifNoneMatchMatches(ifNoneMatch, thumbnailEtag)) {
                    return CoverArtVariant.NotModified(thumbnailEtag)
                }
                readCached(cachedPath, contentHash, maxSide)?.let { return CoverArtVariant.Thumbnail(it) }
            }
        }

        val dimensions = readDimensions(path) ?: return originalOrNotModified(baseEtag, ifNoneMatch)
        val (origW, origH) = dimensions
        if (
            origW <= 0 || origH <= 0 ||
            origW > MAX_DECODE_DIMENSION || origH > MAX_DECODE_DIMENSION ||
            maxOf(origW, origH) <= maxSide
        ) {
            return originalOrNotModified(baseEtag, ifNoneMatch)
        }
        if (ifNoneMatchMatches(ifNoneMatch, thumbnailEtag)) return CoverArtVariant.NotModified(thumbnailEtag)

        val scaled = resizeUncached(path, maxSide, contentHash, dimensions)
            ?: return originalOrNotModified(baseEtag, ifNoneMatch)
        if (useCache) store(contentHash, maxSide, scaled)
        return CoverArtVariant.Thumbnail(scaled)
    }

    private suspend fun cachedPathOrNull(contentHash: String, maxSide: Int): Path? = withContext(Dispatchers.IO) {
        for (ext in listOf("jpg", "png")) {
            val candidate = runCatching { pathFor(contentHash, maxSide, ext) }.getOrNull() ?: continue
            if (Files.isRegularFile(candidate)) return@withContext candidate
        }
        null
    }

    private suspend fun readCached(path: Path, contentHash: String, maxSide: Int): ScaledArtwork? =
        withContext(Dispatchers.IO) {
            val ext = path.fileName.toString().substringAfterLast('.', "")
            val mime = when (ext) {
                "png" -> "image/png"
                "jpg" -> "image/jpeg"
                else -> return@withContext null
            }
            val bytes = try {
                Files.readAllBytes(path)
            } catch (_: IOException) {
                return@withContext null
            }
            if (bytes.isEmpty()) return@withContext null
            ScaledArtwork(bytes, mime, artworkThumbnailEtag(contentHash, maxSide))
        }

    private suspend fun store(contentHash: String, maxSide: Int, scaled: ScaledArtwork) =
        withContext(Dispatchers.IO) {
            val ext = if (scaled.mimeType == "image/png") "png" else "jpg"
            try {
                val target = pathFor(contentHash, maxSide, ext)
                val parent = target.parent
                Files.createDirectories(parent)
                val temp = Files.createTempFile(parent, ".tmp-", ".thumb")
                try {
                    Files.write(temp, scaled.bytes)
                    try {
                        Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                    } catch (_: AtomicMoveNotSupportedException) {
                        Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING)
                    }
                } finally {
                    Files.deleteIfExists(temp)
                }
            } catch (_: IOException) {
                // Cache persistence is best effort; the caller still serves the scaled bytes.
            } catch (_: IllegalArgumentException) {
                // Ignore an invalid hash instead of failing the artwork response.
            }
        }

    private fun pathFor(contentHash: String, maxSide: Int, ext: String): Path {
        require(contentHash.matches(Regex("[0-9a-f]{64}"))) { "Invalid artwork content hash" }
        val resolved = rootDir.resolve(contentHash.substring(0, 2))
            .resolve("$contentHash-s$maxSide.$ext")
            .normalize()
        require(resolved.startsWith(rootDir)) { "Thumbnail path escapes cache root" }
        return resolved
    }
}

/**
 * Resolves a thumbnail before decoding or scaling. Validators are only honored after
 * confirming a cached thumbnail exists or the original is large enough to scale, so
 * guessed size ETags on small originals and `*` both keep an accurate ETag.
 */
internal suspend fun resolveCoverArtVariant(
    path: Path,
    maxSide: Int,
    contentHash: String,
    cache: ArtworkThumbnailCache,
    ifNoneMatch: String?,
): CoverArtVariant = cache.resolveVariant(path, maxSide, contentHash, ifNoneMatch)

private fun originalOrNotModified(etag: String, ifNoneMatch: String?): CoverArtVariant =
    if (ifNoneMatchMatches(ifNoneMatch, etag)) {
        CoverArtVariant.NotModified(etag)
    } else {
        CoverArtVariant.Original(etag)
    }

private suspend fun readDimensions(path: Path): Pair<Int, Int>? = withContext(Dispatchers.IO) {
    val file = path.toFile()
    if (!file.isFile) return@withContext null
    try {
        ImageIO.createImageInputStream(file).use { input ->
            if (input == null) return@withContext null
            val readers = ImageIO.getImageReaders(input)
            if (!readers.hasNext()) return@withContext null
            val reader = readers.next()
            try {
                reader.setInput(input, true, true)
                reader.getWidth(0) to reader.getHeight(0)
            } finally {
                reader.dispose()
            }
        }
    } catch (_: IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}

private suspend fun resizeUncached(
    path: Path,
    maxSide: Int,
    contentHash: String,
    dimensions: Pair<Int, Int>,
): ScaledArtwork? = withContext(artworkDispatcher) {
    try {
        val (origW, origH) = dimensions
        val src = ImageIO.read(path.toFile()) ?: return@withContext null
        val scale = maxSide.toDouble() / maxOf(origW, origH).toDouble()
        val targetW = (origW * scale).roundToInt().coerceAtLeast(1)
        val targetH = (origH * scale).roundToInt().coerceAtLeast(1)
        val hasAlpha = src.colorModel.hasAlpha()
        val imageType = if (hasAlpha) BufferedImage.TYPE_INT_ARGB else BufferedImage.TYPE_INT_RGB

        val resized = BufferedImage(targetW, targetH, imageType)
        val g2d = resized.createGraphics()
        try {
            g2d.setRenderingHint(
                RenderingHints.KEY_INTERPOLATION,
                RenderingHints.VALUE_INTERPOLATION_BILINEAR,
            )
            g2d.setRenderingHint(
                RenderingHints.KEY_RENDERING,
                RenderingHints.VALUE_RENDER_QUALITY,
            )
            g2d.drawImage(src, 0, 0, targetW, targetH, null)
        } finally {
            g2d.dispose()
        }

        val format = if (hasAlpha) "png" else "jpeg"
        val mime = if (hasAlpha) "image/png" else "image/jpeg"
        val out = ByteArrayOutputStream()
        if (!ImageIO.write(resized, format, out)) return@withContext null

        ScaledArtwork(
            bytes = out.toByteArray(),
            mimeType = mime,
            etag = artworkThumbnailEtag(contentHash, maxSide),
        )
    } catch (_: IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}
