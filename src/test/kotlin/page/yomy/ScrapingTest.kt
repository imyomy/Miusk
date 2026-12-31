package page.yomy

import page.yomy.auth.*
import page.yomy.common.*
import page.yomy.config.AppConfig
import page.yomy.db.DatabaseFactory
import page.yomy.library.*
import page.yomy.library.metadata.*
import page.yomy.library.scraping.*
import io.ktor.server.config.MapApplicationConfig
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import javax.imageio.ImageIO
import kotlin.test.*

class ScrapingTest {
    private class FixtureProvider(val name: String) : MetadataProvider {
        override val manifest = Manifest(name, name, 1, "1", setOf("track", "lyrics", "cover"), emptySet())
        override suspend fun search(query: Query) = listOf(Candidate("42", buildJsonObject {
            put("title", name)
            put("albumTitle", "Test album")
            put("releaseDate", "2023-07-02")
            put("trackNumber", 0)
            put("artworkId", "forged")
        }))
        override suspend fun resolve(song: Candidate) = Details(buildJsonObject {
            put("artists", JsonArray(listOf(JsonPrimitive("Taylor"), JsonPrimitive("Taylor"))))
        }, "fixture")
        override suspend fun lyrics(song: Candidate) = "[00:01.00]Test $name"
        override suspend fun cover(url: String) = ByteArrayOutputStream().also {
            ImageIO.write(BufferedImage(5, 5, BufferedImage.TYPE_INT_RGB), "png", it)
        }.toByteArray()
    }

    @Test fun batchPreviewProtectsLockedFieldsAndRequiresAnExactVersion() = withLibrary {
        scan()
        val id = get<TrackPageResponse>("tracks").items.single().id
        val config = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to music.parent.resolve("data").toString()))
        DatabaseFactory.init(config, *AllLibraryTables).use { db ->
            val metadata = MetadataService(db)
            val actor = UserPrincipal("1", "admin", UserRole.ADMIN, UserRole.ADMIN.permissions, "session")
            val song = Candidate("1", coverUrl = "fixture", tags = buildJsonObject {
                put("title", "First Song")
                put("artists", JsonArray(listOf(JsonPrimitive("Artist One"))))
                put("albumTitle", "New album")
                put("comment", "Online")
                put("releaseDate", "2025-01-01")
            })
            var songs = listOf(song)
            val source = object : MetadataProvider by FixtureProvider("a") {
                override suspend fun search(query: Query) = songs
                override suspend fun resolve(song: Candidate) = Details(song.tags, "fixture")
            }
            val service = ScrapingService(metadata, ArtworkStore(db, music.parent.resolve("data").toString(), music.parent.resolve("cache").toString()),
                listOf(source), music.parent.resolve("plugins"))
            val state = metadata.update(id, MetadataPatch(metadata.get(id).revision, lock = setOf("title")), actor)
            val owner = Owner(actor.userId, id, state.revision)
            suspend fun preview(vararg rules: Pair<String, BatchRule>) =
                service.batch.preview(owner.user, id, BatchRequest("a", mapOf(*rules)))
            val overwrite = BatchRule.OVERWRITE
            val fill = BatchRule.FILL
            assertEquals(BatchStatus.SKIPPED, preview("title" to overwrite, "albumTitle" to fill).status)
            songs = listOf(song, song.copy(id = "2"))
            assertEquals(BatchStatus.AMBIGUOUS, preview("comment" to fill).status)
            songs = listOf(song.copy(durationMs = 999999))
            assertEquals(BatchStatus.UNMATCHED, preview("comment" to fill).status)
            songs = listOf(song)
            assertFailsWith<ConflictException> {
                service.batch.preview(owner.user, id, BatchRequest("a", mapOf("comment" to fill), revision = state.revision - 1))
            }
            val result = preview("title" to overwrite, "albumTitle" to fill, "comment" to fill, "releaseDate" to fill)
            assertEquals(setOf("comment"), result.changes.keys)
            assertEquals(state, metadata.get(id))
            val key = assertNotNull(result.previewId)
            assertFailsWith<ConflictException> { service.apply(owner.copy(user = "other"), key, actor) }
            val hit = service.search(owner, Search("a", "test", owner.revision)).single()
            assertTrue(hit.cover)
            assertEquals(5, service.image(owner, hit.candidateId).width)
            val image = preview("artworkId" to overwrite)
            assertEquals(5, service.image(owner, assertNotNull(image.previewId)).width)
            assertNotNull(image.coverDigest)
            assertEquals(image.coverDigest, preview("artworkId" to overwrite).coverDigest)
            repeat(540) { preview("comment" to fill) }
            val lyric = preview("lyrics" to overwrite)
            assertTrue(lyric.lyrics!!.contains("Test a"))
            repeat(514) { service.search(owner, Search("a", "test", owner.revision)) }
            assertEquals(5, service.image(owner, image.previewId).width)
            val saved = service.apply(owner, key, actor)
            assertEquals("Online", saved.values.text("comment"))
            assertEquals("First song", saved.values.text("title"))
            assertFailsWith<ConflictException> { service.apply(owner, lyric.previewId!!, actor) }
            val picture = preview("artworkId" to fill)
            val covered = service.apply(owner.copy(revision = saved.revision), picture.previewId!!, actor)
            assertNotNull(covered.values.text("artworkId"))
            assertEquals(BatchStatus.SKIPPED, preview("artworkId" to overwrite).status)
            val next = preview("albumTitle" to overwrite)
            service.registry.configure(ProviderSettings(emptySet()), actor)
            assertFailsWith<ConflictException> { service.apply(owner.copy(revision = covered.revision), next.previewId!!, actor) }
        }
    }

    @Test fun mixedSelection() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val file = music.resolve("one.wav")
        val bytes = Files.readAllBytes(file)
        val config = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to music.parent.resolve("data").toString()))
        DatabaseFactory.init(config, *AllLibraryTables).use { db ->
            val meta = MetadataService(db)
            val service = ScrapingService(meta, ArtworkStore(db, music.parent.resolve("data").toString(), music.parent.resolve("cache").toString()),
                listOf(FixtureProvider("a"), FixtureProvider("b")), music.parent.resolve("plugins"))
            val actor = UserPrincipal("1", "admin", UserRole.ADMIN, UserRole.ADMIN.permissions, "session")
            val owner = Owner(actor.userId, track, meta.get(track).revision)
            suspend fun fetch(source: String, who: Owner = owner): String {
                val match = service.search(who, Search(source, "test", who.revision)).single()
                assertFalse("trackNumber" in match.tags || "artworkId" in match.tags)
                assertFailsWith<ConflictException> { service.resolve(who.copy(user = "2"), match.candidateId) }
                return service.resolve(who, match.candidateId).resultId
            }
            val a = fetch("a")
            val b = fetch("b")
            val picks = Selection(owner.revision, mapOf("title" to a, "albumTitle" to b, "artists" to a,
                "releaseDate" to a, "lyrics" to b, "artworkId" to a))
            val plan = service.preview(owner, picks)
            assertEquals(2023, plan.changes.number("year"))
            assertEquals(owner.revision, meta.get(track).revision)
            val saved = service.apply(owner, plan.previewId, actor)
            assertEquals(owner.revision + 1, saved.revision)
            assertEquals("a", saved.values.text("title"))
            assertEquals("First song", saved.fileValues.text("title"))
            assertEquals(1, saved.values["artists"]!!.jsonArray.size)
            assertTrue(saved.lockedFields.containsAll(listOf("title", "year", "albumTitle", "artworkId")))
            assertTrue(meta.media(track).lyrics.endsWith("Test b"))
            assertTrue("lyrics" in meta.media(track).pendingTags)
            assertFailsWith<ConflictException> { service.apply(owner, plan.previewId, actor) }
            scan(TriggerScanRequest(ScanType.FULL))
            assertEquals(saved.values, meta.get(track).values)
            assertTrue(meta.media(track).lyrics.endsWith("Test b"))
            assertContentEquals(bytes, Files.readAllBytes(file))

            val current = owner.copy(revision = meta.get(track).revision)
            val next = fetch("a", current)
            val onlyLyrics = service.preview(current, Selection(current.revision, mapOf("lyrics" to next)))
            val changed = service.apply(current, onlyLyrics.previewId, actor)
            assertEquals(current.revision + 1, changed.revision)
            assertTrue(meta.media(track).lyrics.endsWith("Test a"))
            val last = current.copy(revision = changed.revision)
            val b2 = fetch("b", last)
            val stale = service.preview(last, Selection(last.revision, mapOf("lyrics" to b2)))
            val before = meta.get(track)
            val failure = service.preview(last, Selection(last.revision, mapOf("title" to b2, "lyrics" to b2)))
            execute("DROP TABLE library_search_fts")
            assertFails { service.apply(last, failure.previewId, actor) }
            assertEquals(before, meta.get(track))
            assertTrue(meta.media(track).lyrics.endsWith("Test a"))
            service.registry.configure(ProviderSettings(setOf("b"), "b"), actor)
            assertFailsWith<ConflictException> { service.apply(last, stale.previewId, actor) }
            assertEquals(last.revision, meta.get(track).revision)
        }
    }

    @Test fun protectedSettingsAndQueries() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val listener = client.post("/api/v1/auth/register") {
            contentType(ContentType.Application.Json)
            setBody(RegisterRequest("listener", "StrongPass123!"))
        }.body<AuthResponse>()
        suspend fun configure(value: ProviderSettings, bearer: String) = client.put("/api/v1/libraries/settings/metadata-providers") {
            header(HttpHeaders.Authorization, "Bearer $bearer")
            contentType(ContentType.Application.Json)
            setBody(value)
        }
        assertTrue(get<Providers>("metadata/providers").sources.isEmpty())
        val path = "/api/v1/libraries/settings/metadata-providers"
        suspend fun catalog(bearer: String) = client.post("$path/catalog") {
            header(HttpHeaders.Authorization, "Bearer $bearer")
            contentType(ContentType.Application.Json)
            setBody(CatalogRequest("local://miusk-plugins"))
        }
        assertEquals(HttpStatusCode.Forbidden, catalog(listener.accessToken).status)
        assertEquals(HttpStatusCode.BadRequest, catalog(token).status)
        val file = Files.createDirectories(music.parent.resolve("plugins")).resolve("catalog.json")
        Files.writeString(file, fixtureCatalog)
        suspend fun install(key: String, ids: Set<String>, bearer: String = token) = client.post("$path/install") {
            header(HttpHeaders.Authorization, "Bearer $bearer")
            contentType(ContentType.Application.Json)
            setBody(InstallRequest(key, ids))
        }
        val preview = catalog(token).body<CatalogPreview>()
        assertEquals(listOf("first", "second"), preview.plugins.map { it.id })
        Files.delete(file)
        val settings = ProviderSettings(setOf("first"), "first")
        assertEquals(HttpStatusCode.Forbidden, install(preview.catalogId, settings.enabledIds, listener.accessToken).status)
        assertEquals(HttpStatusCode.BadRequest, install(preview.catalogId, setOf("unknown")).status)
        val installed = install(preview.catalogId, settings.enabledIds).body<Providers>()
        assertEquals("first", installed.sources.single().id)
        assertEquals(settings.enabledIds, installed.settings.enabledIds)
        assertEquals(HttpStatusCode.Conflict, install(preview.catalogId, settings.enabledIds).status)
        assertEquals(HttpStatusCode.Forbidden, configure(settings, listener.accessToken).status)
        assertEquals(HttpStatusCode.BadRequest, configure(settings.copy(defaultId = "second"), token).status)
        assertEquals(HttpStatusCode.OK, configure(settings, token).status)
        assertEquals("first", get<Providers>("metadata/providers").sources.single().id)
        Files.writeString(file, fixtureCatalog)
        val next = catalog(token).body<CatalogPreview>()
        val updated = install(next.catalogId, setOf("second")).body<Providers>()
        assertEquals("first", updated.settings.defaultId)
        assertEquals(setOf("first", "second"), updated.settings.enabledIds)
        assertEquals(HttpStatusCode.OK, configure(settings, token).status)
        val reinstall = catalog(token).body<CatalogPreview>()
        val kept = install(reinstall.catalogId, setOf("first", "second")).body<Providers>()
        assertEquals(settings, kept.settings)
        assertEquals(2, kept.sources.size)
        suspend fun query(bearer: String) = client.post("/api/v1/tracks/$track/scrape/search") {
            header(HttpHeaders.Authorization, "Bearer $bearer")
            contentType(ContentType.Application.Json)
            setBody(Search("second", "test", 0))
        }
        assertEquals(HttpStatusCode.Forbidden, query(listener.accessToken).status)
        assertEquals(HttpStatusCode.Conflict, query(token).status)
    }

    @Test fun cacheExpiryAndLimits() {
        var time = 0L
        val cache = ScrapeCache { time }
        val owner = Owner("1", "track", 0)
        val key = cache.put(owner, "a", 20_000_000)
        assertFailsWith<ConflictException> { cache.get(owner.copy(track = "other"), key) }
        val key2 = cache.put(owner, "b", 20_000_000)
        assertFailsWith<ConflictException> { cache.get(owner, key) }
        time += 600_000
        assertFailsWith<ConflictException> { cache.get(owner, key2) }
    }
}
