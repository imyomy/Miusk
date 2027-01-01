package page.yomy

import page.yomy.auth.AuthResponse
import page.yomy.auth.RegisterRequest
import page.yomy.collection.CreatePlaylistRequest
import page.yomy.collection.FavoritesResponse
import page.yomy.collection.PlayedTrackPageResponse
import page.yomy.collection.PlaylistDetailResponse
import page.yomy.collection.ScrobbleRequest
import page.yomy.config.AppConfig
import page.yomy.db.DatabaseFactory
import page.yomy.library.AlbumDetailResponse
import page.yomy.library.AllLibraryTables
import page.yomy.library.GenreListResponse
import page.yomy.library.MetadataSource
import page.yomy.library.ScanType
import page.yomy.library.SearchResponse
import page.yomy.library.TrackDetailResponse
import page.yomy.library.TrackPageResponse
import page.yomy.library.TriggerScanRequest
import page.yomy.library.WritebackStatus
import page.yomy.library.metadata.MetadataService
import page.yomy.library.metadata.ScrapingMode
import page.yomy.library.metadata.ScrapingPolicy
import page.yomy.library.metadata.TrackMetadata
import io.ktor.client.call.body
import io.ktor.client.request.header
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.config.MapApplicationConfig
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.*

class MetadataRoutesTest {
    private suspend fun LibraryFixture.edit(path: String, json: String, bearer: String = token) =
        client.patch("/api/v1/$path") {
            header(HttpHeaders.Authorization, "Bearer $bearer")
            contentType(ContentType.Application.Json)
            setBody(json)
        }

    @Test
    fun `clearing a recording also removes its link and survives a rescan until restored`() = withLibrary {
        val recording = "3575eb1a-c51d-41d0-9efe-f48a6e39df8d"
        val payload = "http://musicbrainz.org\u0000$recording".toByteArray()
        val frame = "UFID".toByteArray() + byteArrayOf(0, 0, 0, payload.size.toByte(), 0, 0) + payload
        val id3 = "ID3".toByteArray() + byteArrayOf(3, 0, 0, 0, 0, 0, frame.size.toByte()) + frame
        val file = music.resolve("one.wav")
        val original = buildTestWav("Song", "Artist", "Album", "2020", "Pop", id3)
        Files.write(file, original)
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        assertEquals(recording, track.musicbrainzRecordingId)
        val path = "tracks/" + track.id + "/metadata"
        fun link() = java.sql.DriverManager.getConnection("jdbc:sqlite:${music.parent.resolve("data/miusk.db")}").use { db ->
            db.createStatement().use { stmt ->
                val row = stmt.executeQuery("SELECT external_id FROM external_metadata_links WHERE entity_id = '${track.id}' AND provider_id = 'musicbrainz'")
                if (row.next()) row.getString(1) else null
            }
        }
        assertEquals(recording, link())
        val key = "musicbrainzRecordingId"
        val state = edit(path, """{"revision":0,"clear":["$key"]}""").body<TrackMetadata>()
        assertTrue(key in state.lockedFields)
        assertEquals(null, link())
        scan(TriggerScanRequest(ScanType.FULL))
        val after = get<TrackMetadata>(path)
        assertEquals(JsonNull, after.values[key])
        assertEquals(JsonPrimitive(recording), after.fileValues[key])
        assertEquals(null, link())
        val cleared = get<TrackPageResponse>("tracks").items.single()
        assertEquals(null, cleared.musicbrainzRecordingId)
        assertEquals(WritebackStatus.LIBRARY_ONLY, cleared.writebackStatus)
        val restored = edit(path, """{"revision":${after.revision},"restore":["$key"]}""").body<TrackMetadata>()
        assertEquals(JsonPrimitive(recording), restored.values[key])
        assertTrue(key !in restored.lockedFields)
        assertEquals(recording, link())
        assertTrue(original.contentEquals(Files.readAllBytes(file)))
    }

    @Test
    fun `two identical new files cannot inherit one missing favorite by scan order`() = withLibrary {
        scan()
        val original = get<TrackPageResponse>("tracks").items.single()
        val star = client.post("/api/v1/favorites/track/${original.id}") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, star.status)
        Files.copy(music.resolve("one.wav"), music.resolve("a.wav"))
        Files.move(music.resolve("one.wav"), music.resolve("b.wav"))
        scan()
        val copies = get<TrackPageResponse>("tracks").items
        assertEquals(setOf("a.wav", "b.wav"), copies.map { it.relativePath }.toSet())
        assertTrue(copies.none { it.id == original.id })
        assertTrue(get<FavoritesResponse>("favorites").tracks.all { it.id == original.id })

        Files.move(music.resolve("b.wav"), music.resolve("one.wav"))
        scan()
        assertEquals(original.id, get<FavoritesResponse>("favorites").tracks.single().id)
    }

    @Test
    fun `favorites playlist and plays retain identity after edits rename and full scan`() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val artistId = get<TrackDetailResponse>("tracks/${track.id}").credits.first().artistId
        for (target in listOf("track/${track.id}", "album/${track.albumId}", "artist/$artistId")) {
            val response = client.post("/api/v1/favorites/$target") {
                header(HttpHeaders.Authorization, "Bearer $token")
            }
            assertEquals(HttpStatusCode.OK, response.status)
        }
        val playlist = client.post("/api/v1/playlists") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(CreatePlaylistRequest("Mix", trackIds = listOf(track.id, track.id)))
        }.body<PlaylistDetailResponse>().playlist
        val play = client.post("/api/v1/scrobble") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(ScrobbleRequest(track.id, playedAtMs = 12345))
        }
        assertEquals(HttpStatusCode.OK, play.status)

        val edited = edit("tracks/${track.id}/metadata", """{"revision":0,"changes":{"title":"Edited"}}""")
        assertEquals(HttpStatusCode.OK, edited.status)
        Files.move(music.resolve("one.wav"), music.resolve("renamed.wav"))
        scan(TriggerScanRequest(ScanType.FULL))

        val favorites = get<FavoritesResponse>("favorites")
        assertEquals(artistId, favorites.artists.single().id)
        assertEquals(track.albumId, favorites.albums.single().id)
        val entries = get<PlaylistDetailResponse>("playlists/${playlist.id}").tracks
        assertEquals(2, entries.size)
        val recent = get<PlayedTrackPageResponse>("plays/recent/tracks").items.single()
        assertEquals(1, recent.playCount)
        assertEquals(12345L, recent.lastPlayedAt)
        for (item in entries + favorites.tracks.single() + recent.track) {
            assertEquals(track.id, item.id)
            assertEquals("Edited", item.title)
            assertEquals("Album One", item.albumTitle)
            assertEquals("renamed.wav", item.relativePath)
        }
    }

    @Test
    fun `metadata edits protect fields through rescans and moves and restore latest tags`() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "tracks/" + track.id + "/metadata"
        val original = get<TrackMetadata>(path)
        val bytes = Files.readAllBytes(music.resolve("one.wav"))
        val patch = """{"revision":0,"changes":{"title":"Updated","genres":["Jazz","jazz"],"discTotal":3,
            "custom.MOOD":["Relaxed","Quiet"]},"lock":["year"],"clear":["comment"]}"""
        val response = edit(path, patch)
        assertEquals(HttpStatusCode.OK, response.status)
        val saved = response.body<TrackMetadata>()
        assertTrue("custom.MOOD" in saved.lockedFields && "comment" in saved.lockedFields)
        assertEquals(original.values["title"], saved.fileValues["title"])
        assertEquals(HttpStatusCode.Conflict, edit(path, patch).status)
        assertTrue(bytes.contentEquals(Files.readAllBytes(music.resolve("one.wav"))))
        assertEquals(track.id, get<SearchResponse>("search?q=Updated").tracks.single().id)
        assertEquals(listOf("Jazz"), get<SearchResponse>("search?q=genre:").suggestions)
        assertTrue("WAV" in get<SearchResponse>("search?q=格式：").suggestions)
        assertEquals(track.id, get<SearchResponse>("search?q=year:2019-2021+Updated").tracks.single().id)
        val result = get<SearchResponse>("search?q=genre:Jazz+MOOD:Quiet+format:WAV")
        assertEquals(track.id, result.tracks.single().id)
        assertEquals("Album One", track.albumTitle)
        assertEquals(track.albumTitle, result.tracks.single().albumTitle)
        assertEquals("Album One", result.trackMetadata.getValue(track.id).albumTitle)
        assertEquals(listOf("genre", "custom.MOOD"), result.trackMetadata.getValue(track.id).matches.map { it.field })
        assertEquals(track.id, get<SearchResponse>("search?q=Relaxed").tracks.single().id)
        assertEquals(track.id, get<SearchResponse>("search?q=Al+Jazz").tracks.single().id)
        assertTrue(get<SearchResponse>("search?q=year:2020-bad").tracks.isEmpty())
        assertTrue(get<SearchResponse>("search?q=First").tracks.isEmpty())
        val album = get<AlbumDetailResponse>("albums/" + track.albumId)
        assertEquals(3, album.album.discTotal)
        assertEquals("Jazz", album.genres.single().name)
        assertEquals(1, album.genres.single().albumCount)
        Files.write(music.resolve("one.wav"), buildTestWav("External title", "Artist One", "Album One", "2024", "Rock"))
        scan(TriggerScanRequest(ScanType.FULL))
        Files.move(music.resolve("one.wav"), music.resolve("renamed.wav"))
        assertEquals(1, scan().updatedCount)
        val after = get<TrackMetadata>(path)
        assertEquals(JsonPrimitive("Updated"), after.values["title"])
        assertEquals(JsonPrimitive("External title"), after.fileValues["title"])
        assertEquals(JsonPrimitive(2020), after.values["year"])
        assertEquals(JsonPrimitive("2020"), after.values["releaseDate"])
        assertEquals(JsonPrimitive("2024"), after.fileValues["releaseDate"])
        assertEquals(JsonPrimitive(2024), after.fileValues["year"])
        assertEquals(saved.values["custom.MOOD"], after.values["custom.MOOD"])
        assertEquals("Jazz", get<GenreListResponse>("genres").genres.single().name)
        val unlocked = edit(path, """{"revision":${after.revision},"unlock":["title"]}""").body<TrackMetadata>()
        assertEquals(after.values["title"], unlocked.values["title"])
        assertEquals(after.fileValues["year"], unlocked.fileValues["year"])
        val restored = edit(path, """{"revision":${unlocked.revision},"restore":["title","year","genres","custom.MOOD"]}""")
            .body<TrackMetadata>()
        assertEquals(JsonPrimitive("External title"), restored.values["title"])
        assertEquals(JsonPrimitive("External title"), restored.values["sortTitle"])
        assertEquals(JsonPrimitive(2024), restored.values["year"])
        assertTrue("custom.MOOD" !in restored.values)
        assertEquals("Rock", get<GenreListResponse>("genres").genres.single().name)
    }

    @Test
    fun `metadata validates patch operations protects writes and rolls back on index failure`() = withLibrary {
        scan()
        val path = "tracks/" + get<TrackPageResponse>("tracks").items.single().id + "/metadata"
        val user = client.post("/api/v1/auth/register") {
            contentType(ContentType.Application.Json)
            setBody(RegisterRequest("listener", "StrongPass123!"))
        }.body<AuthResponse>()
        val patch = """{"revision":0,"changes":{"title":"Forbidden"}}"""
        assertEquals(HttpStatusCode.Forbidden, edit(path, patch, user.accessToken).status)
        val policy = client.put("/api/v1/libraries/settings/scraping-policy") {
            header(HttpHeaders.Authorization, "Bearer ${user.accessToken}")
            contentType(ContentType.Application.Json)
            setBody(ScrapingPolicy(ScrapingMode.PREFER_ONLINE))
        }
        assertEquals(HttpStatusCode.Forbidden, policy.status)
        for (body in listOf(
            """"lock":["title"],"unlock":["title"]""", """"changes":{"fileSize":1}""",
            """"clear":["title"]""", """"changes":{"releaseDate":"2023-02-29"}""",
            """"changes":{"discNumber":4,"discTotal":2}""", """"changes":{"custom.NAME":"bad"}""",
            """"clear":["bpm"],"typo":true""",
        )) assertEquals(HttpStatusCode.BadRequest, edit(path, """{"revision":0,$body}""").status, body)
        val before = get<TrackMetadata>(path)
        execute("DROP TABLE library_search_fts")
        assertEquals(HttpStatusCode.InternalServerError, edit(path, patch).status)
        assertEquals(before, get<TrackMetadata>(path))
    }

    @Test
    fun `global scraping policy supports field overrides but cannot bypass locks`() = withLibrary {
        scan()
        val path = "libraries/settings/scraping-policy"
        assertEquals(ScrapingMode.DISABLED, get<ScrapingPolicy>(path).mode)
        val policy = ScrapingPolicy(ScrapingMode.PREFER_ONLINE, mapOf(
            "custom.MOOD" to ScrapingMode.DISABLED, "year" to ScrapingMode.FILL_MISSING,
        ))
        assertEquals(HttpStatusCode.OK, client.put("/api/v1/$path") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(policy)
        }.status)
        assertEquals(policy, get<ScrapingPolicy>(path))
        val track = "tracks/" + get<TrackPageResponse>("tracks").items.single().id + "/metadata"
        val locked = edit(track, """{"revision":0,"lock":["title"]}""").body<TrackMetadata>()
        assertTrue(!policy.allows("title", locked))
        assertTrue(!policy.allows("custom.MOOD", locked))
        assertTrue(!policy.allows("year", locked))
        assertTrue(policy.allows("comment", locked))
    }

    @Test
    fun `scraping candidates honor persisted policy locks and file precedence`() = withLibrary {
        scan()
        val trackId = get<TrackPageResponse>("tracks").items.single().id
        val path = "tracks/$trackId/metadata"
        val cfg = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to music.parent.resolve("data").toString()))
        val candidates = buildJsonObject {
            put("title", "Scraped")
            put("bpm", 128)
            put("comment", "Note")
            put("custom.MOOD", JsonArray(listOf(JsonPrimitive("Calm"))))
        }
        val saved = edit(path, """{"revision":0,"clear":["comment"],"lock":["custom.MOOD"]}""").body<TrackMetadata>()
        suspend fun scrape() = DatabaseFactory.init(cfg, *AllLibraryTables).use { db ->
            MetadataService(db).applyScrape(trackId, candidates)
        }
        suspend fun policy(mode: ScrapingMode) {
            val response = client.put("/api/v1/libraries/settings/scraping-policy") {
                header(HttpHeaders.Authorization, "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(ScrapingPolicy(mode, mapOf("sortTitle" to ScrapingMode.DISABLED)))
            }
            assertEquals(HttpStatusCode.OK, response.status)
        }
        assertEquals(saved, scrape())
        policy(ScrapingMode.FILL_MISSING)
        val filled = scrape()
        assertEquals(saved.values["title"], filled.values["title"])
        assertEquals(JsonPrimitive(128), filled.values["bpm"])
        assertEquals(MetadataSource.PLUGIN_SCRAPE, filled.sources["bpm"])
        policy(ScrapingMode.PREFER_ONLINE)
        val online = scrape()
        assertEquals(JsonPrimitive("Scraped"), online.values["title"])
        assertEquals(saved.values["sortTitle"], online.values["sortTitle"])
        assertEquals(JsonNull, online.values["comment"])
        assertTrue("custom.MOOD" !in online.values)
        scan(TriggerScanRequest(ScanType.FULL))
        assertEquals(online.values, get<TrackMetadata>(path).values)
        policy(ScrapingMode.PREFER_FILE)
        scan(TriggerScanRequest(ScanType.FULL))
        val local = get<TrackMetadata>(path)
        assertEquals(saved.values["title"], local.values["title"])
        assertEquals(JsonPrimitive(128), local.values["bpm"])
        assertEquals(saved.lockedFields, local.lockedFields)
    }

    @Test
    fun `readonly metadata supports repeated edits derived values and concurrent writers`() = withLibrary {
        execute("UPDATE music_libraries SET is_readonly=1")
        scan()
        val trackId = get<TrackPageResponse>("tracks").items.single().id
        val path = "tracks/$trackId/metadata"
        val responses = coroutineScope {
            listOf("Alpha", "Beta").map { title ->
                async { edit(path, """{"revision":0,"changes":{"title":"$title"}}""").status }
            }.map { it.await() }
        }
        assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), responses.toSet())
        val edited = edit(path, """{"revision":1,"changes":{"title":"The Example","year":2022}}""").body<TrackMetadata>()
        assertEquals(JsonPrimitive("Example"), edited.values["sortTitle"])
        assertEquals(JsonPrimitive("2022"), edited.values["releaseDate"])
        val detail = get<TrackDetailResponse>("tracks/$trackId")
        assertEquals(WritebackStatus.READ_ONLY, detail.track.writebackStatus)
        assertEquals(2020, detail.album?.year)
        Files.write(music.resolve("one.wav"), buildTestWav("An external change", "Artist One", "Album One", "2025", "Blues"))
        assertEquals(1, scan().updatedCount)
        val after = get<TrackMetadata>(path)
        assertEquals(JsonPrimitive(2022), after.values["year"])
        assertEquals(JsonPrimitive("2025"), after.fileValues["releaseDate"])
        assertEquals(JsonPrimitive("Example"), after.values["sortTitle"])
        assertEquals(JsonArray(listOf(JsonPrimitive("Blues"))), after.values["genres"])
    }

    @Test
    fun `legacy metadata columns migrate without rescan and locks survive reopening`() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "tracks/${track.id}/metadata"
        val cfg = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to music.parent.resolve("data").toString()))
        // Recreate the pre-metadata schema with existing artist, album and track rows.
        for (table in listOf("tracks", "artists", "albums")) {
            for (column in listOf("locked_fields", "custom_fields", "metadata_revision")) {
                execute("ALTER TABLE $table DROP COLUMN $column")
            }
        }
        execute("ALTER TABLE tracks DROP COLUMN metadata_overrides")
        execute("ALTER TABLE artists DROP COLUMN aliases")
        execute("ALTER TABLE artists DROP COLUMN profile_originals")
        execute("ALTER TABLE albums DROP COLUMN profile_originals")
        DatabaseFactory.init(cfg, *AllLibraryTables).use { db ->
            val migrated = MetadataService(db).get(track.id)
            assertEquals(0L, migrated.revision)
            assertTrue(migrated.lockedFields.isEmpty())
            assertEquals(JsonPrimitive(track.title), migrated.values["title"])
        }
        val saved = edit(path, """{"revision":0,"changes":{"title":"Migrated","custom.情绪":["安静"]}}""")
            .body<TrackMetadata>()
        DatabaseFactory.init(cfg, *AllLibraryTables).use { db ->
            assertEquals(saved, MetadataService(db).get(track.id))
        }
        assertEquals(WritebackStatus.PENDING_WRITE, get<TrackDetailResponse>("tracks/${track.id}").track.writebackStatus)
    }
}
