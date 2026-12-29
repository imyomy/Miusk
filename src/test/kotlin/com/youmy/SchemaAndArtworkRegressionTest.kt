package com.youmy

import com.youmy.config.AppConfig
import com.youmy.db.DatabaseFactory
import com.youmy.library.AllLibraryTables
import com.youmy.library.ArtworkSourceType
import com.youmy.library.ArtworkStore
import com.youmy.library.ArtworksTable
import io.ktor.server.config.MapApplicationConfig
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.v1.jdbc.insert
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.sql.DriverManager
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SchemaAndArtworkRegressionTest {
    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun indexInfo(dbFile: Path): Pair<Int, List<String>> =
        DriverManager.getConnection("jdbc:sqlite:$dbFile").use { connection ->
            val count = connection.createStatement().use { stmt ->
                stmt.executeQuery("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_tracks_default_list'")
                    .use { rs -> if (rs.next()) rs.getInt(1) else 0 }
            }
            val columns = connection.createStatement().use { stmt ->
                stmt.executeQuery("PRAGMA index_info('idx_tracks_default_list')")
                    .use { rs ->
                        buildList {
                            while (rs.next()) add(rs.getString("name"))
                        }
                    }
            }
            count to columns
        }

    @Test
    fun `default track list composite index is created and upgraded without duplicates`() = withTempDataDir { temp ->
        val cfg = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to temp.toString()))
        DatabaseFactory.init(cfg, *AllLibraryTables).use { }
        val dbFile = temp.resolve("miusk.db")
        val (freshCount, freshColumns) = indexInfo(dbFile)
        assertEquals(1, freshCount)
        assertEquals(listOf("missing_since", "sort_title", "id"), freshColumns)

        DriverManager.getConnection("jdbc:sqlite:$dbFile").use { connection ->
            connection.createStatement().use { it.execute("DROP INDEX idx_tracks_default_list") }
        }
        assertEquals(0, indexInfo(dbFile).first)
        DatabaseFactory.init(cfg, *AllLibraryTables).use { }
        val (upgradedCount, upgradedColumns) = indexInfo(dbFile)
        assertEquals(1, upgradedCount)
        assertEquals(listOf("missing_since", "sort_title", "id"), upgradedColumns)
    }

    @Test
    fun `legacy cached artwork migrates to data dir with verified retry and safe fallback`() = withTempDataDir { temp ->
        val dataDir = Files.createDirectories(temp.resolve("data"))
        val cacheDir = Files.createDirectories(temp.resolve("cache"))
        val cfg = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to dataDir.toString()))
        val image = byteArrayOf(
            0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(),
            0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4,
        )
        val hash = sha256Hex(image)
        val relative = "${hash.take(2)}/${hash.substring(2, 4)}/$hash.png"
        val legacyFile = cacheDir.resolve("artworks").resolve(relative)
        Files.createDirectories(legacyFile.parent)
        Files.write(legacyFile, image)

        DatabaseFactory.init(cfg, *AllLibraryTables).use { db ->
            runBlocking {
                db.dbWrite {
                    ArtworksTable.insert {
                        it[id] = UUID.randomUUID().toString()
                        it[contentHash] = hash
                        it[mimeType] = "image/png"
                        it[fileSize] = image.size.toLong()
                        it[storagePath] = relative
                        it[sourceType] = ArtworkSourceType.MANUAL.name
                        it[createdAt] = 1L
                    }
                }
                val store = ArtworkStore(db, dataDir.toString(), cacheDir.toString())
                assertEquals(legacyFile.toRealPath(), store.resolveExistingFile(relative)?.toRealPath())

                // A damaged legacy image must not be served as a fallback.
                Files.write(legacyFile, byteArrayOf(1, 2, 3))
                assertNull(store.resolveExistingFile(relative))
                assertEquals(0, store.migrateLegacyCache())
                assertTrue(!Files.exists(dataDir.resolve("artworks").resolve(relative)))

                // Repairing the legacy file lets the next startup/migration retry succeed.
                Files.write(legacyFile, image)
                assertEquals(1, store.migrateLegacyCache())
                val migrated = dataDir.resolve("artworks").resolve(relative)
                assertContentEquals(image, Files.readAllBytes(migrated))
                assertTrue(Files.exists(legacyFile), "old cache files must not be deleted")
                assertEquals(migrated.toRealPath(), store.resolveExistingFile(relative)?.toRealPath())
                assertEquals(0, store.migrateLegacyCache())

                // Already migrated files are skipped by size without reading the legacy cache again.
                Files.delete(legacyFile)
                assertEquals(0, store.migrateLegacyCache())
                assertEquals(migrated.toRealPath(), store.resolveExistingFile(relative)?.toRealPath())
            }
        }
    }

    @Test
    fun `artwork writes reject symlinked parent directories`() = withTempDataDir { temp ->
        val dataDir = Files.createDirectories(temp.resolve("data"))
        val cacheDir = Files.createDirectories(temp.resolve("cache"))
        val outside = Files.createDirectories(temp.resolve("outside"))
        val cfg = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to dataDir.toString()))
        val image = byteArrayOf(
            0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(),
            0x0D, 0x0A, 0x1A, 0x0A, 9, 8, 7, 6,
        )
        val prefix = sha256Hex(image).take(2)
        val root = Files.createDirectories(dataDir.resolve("artworks"))
        val linkCreated = runCatching { Files.createSymbolicLink(root.resolve(prefix), outside) }.isSuccess
        if (!linkCreated) return@withTempDataDir
        DatabaseFactory.init(cfg, *AllLibraryTables).use { db ->
            val store = ArtworkStore(db, dataDir.toString(), cacheDir.toString())
            assertFails {
                runBlocking {
                    store.store(image, "image/png", sourceType = ArtworkSourceType.MANUAL)
                }
            }
            assertEquals(0L, Files.list(outside).use { it.count() })
        }
    }
}
