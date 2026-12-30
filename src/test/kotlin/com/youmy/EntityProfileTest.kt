package com.youmy

import com.youmy.collection.*
import com.youmy.library.*
import com.youmy.library.metadata.*
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.http.*
import java.nio.ByteBuffer
import java.nio.file.Files
import kotlin.test.*

class EntityProfileTest {
    private fun tags(disc: Int, release: String, artist: String, compilation: Boolean = true): ByteArray {
        fun frame(key: String, text: String): ByteArray {
            val data = byteArrayOf(3) + text.toByteArray()
            return key.toByteArray() + ByteBuffer.allocate(6).putInt(data.size).array() + data
        }
        val body = frame("TCMP", if (compilation) "1" else "0") + frame("TPOS", "$disc/2") + frame("TPE2", "Various Artists") +
            frame("TXXX", "MusicBrainz Album Id\u0000$release") + frame("TXXX", "MusicBrainz Artist Id\u0000$artist")
        return "ID3".toByteArray() + byteArrayOf(3, 0, 0, 0, 0, (body.size shr 7).toByte(), (body.size and 127).toByte()) + body
    }

    private suspend inline fun <reified T> LibraryFixture.send(path: String, data: T, verb: HttpMethod = HttpMethod.Post) =
        client.request("/api/v1/$path") {
            method = verb
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(data)
        }

    @Test fun dearJubileeUsesLocalTagsAcrossDirectoriesAndLegacySplit() = withLibrary {
        Files.delete(music.resolve("one.wav"))
        val album = "Dear Jubilee -RADWIMPS TRIBUTE-"
        val release = "b2e8015f-250a-4a0e-aa0d-15dd0bad341f"
        val single = "88f7deea-505a-4a3c-ac9f-7b9d1d175d68"
        val sharedArtistId = "cccccccc-1111-4111-8111-111111111111"
        val first = Files.createDirectories(music.resolve("Compilations")).resolve("05.wav")
        val second = Files.createDirectories(music.resolve("ヨルシカ")).resolve("10.wav")
        val one = buildTestWav("有心論", "ずっと真夜中でいいのに。", album, "2025", "Pop", tags(1, release, sharedArtistId))
        val two = buildTestWav("DARMA GRAND PRIX", "ヨルシカ", album, "2025", "Pop", tags(1, single, sharedArtistId, false))
        Files.write(first, one)
        Files.write(second, two)
        scan()
        val tracks = get<TrackPageResponse>("tracks").items
        val original = assertNotNull(tracks.map { it.albumId }.distinct().single())
        assertTrue(get<AlbumDetailResponse>("albums/$original").album.isCompilation)
        assertNull(get<AlbumDetailResponse>("albums/$original").album.musicbrainzReleaseId)
        val credits = tracks.map { get<TrackDetailResponse>("tracks/${it.id}").credits.single().artistId }
        assertEquals(2, credits.distinct().size)
        val legacy = java.util.UUID.randomUUID().toString()
        execute("UPDATE albums SET group_key='old-release' WHERE id='$original'")
        execute("""INSERT INTO albums(id,title,sort_title,group_key,display_artist,year,created_at,updated_at)
            SELECT '$legacy',title,sort_title,'old-single',display_artist,year,created_at,updated_at FROM albums WHERE id='$original'""")
        execute("UPDATE tracks SET album_id='$legacy' WHERE title='DARMA GRAND PRIX'")
        assertEquals(HttpStatusCode.OK, send("favorites/album/$legacy", "{}").status)
        repeat(2) {
            scan(TriggerScanRequest(ScanType.FULL))
            assertEquals(original, get<AlbumPageResponse>("albums").items.single().id)
            assertEquals(original, get<FavoritesResponse>("favorites").albums.single().id)
            assertEquals(2, get<AlbumDetailResponse>("albums/$original").tracks.size)
            assertNull(get<AlbumDetailResponse>("albums/$original").album.musicbrainzReleaseId)
        }
        assertContentEquals(one, Files.readAllBytes(first))
        assertContentEquals(two, Files.readAllBytes(second))
    }

    @Test fun stalePreviewAndNewSourceDate() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "albums/${track.albumId}/profile"
        val preview = get<EntityProfile>(path)
        Files.copy(music.resolve("one.wav"), music.resolve("two.wav"))
        scan()
        val changes = mapOf("releaseDate" to "2021-03", "title" to "Local")
        val patch = ProfileEdit(preview.revision, preview.preview, changes)
        assertEquals(HttpStatusCode.Conflict, send(path, patch, HttpMethod.Patch).status)
        val fresh = get<EntityProfile>(path)
        val updated = send(path, patch.copy(preview = fresh.preview), HttpMethod.Patch).body<EntityProfile>()
        for (name in listOf("one.wav", "two.wav")) {
            Files.write(music.resolve(name), buildTestWav("First song", "Artist One", "Album One", "2025", "Pop"))
        }
        scan(TriggerScanRequest(ScanType.FULL))
        val scanned = get<EntityProfile>(path)
        assertEquals("2025", scanned.originals["releaseDate"])
        assertEquals("2021-03", scanned.values["releaseDate"])
        val restore = ProfileEdit(updated.revision, updated.preview, restore = setOf("releaseDate"))
        assertEquals(HttpStatusCode.Conflict, send(path, restore, HttpMethod.Patch).status)
        val result = send(path, restore.copy(preview = scanned.preview), HttpMethod.Patch).body<EntityProfile>()
        assertEquals(setOf("title"), result.lockedFields)
        assertEquals("2025", result.values["releaseDate"])
        assertEquals(2025, get<AlbumDetailResponse>("albums/${track.albumId}").album.year)
        assertEquals(HttpStatusCode.BadRequest, send(path, ProfileEdit(result.revision, result.preview,
            mapOf("groupKey" to "merge")), HttpMethod.Patch).status)
    }

    @Test fun addingAnExternalIdDoesNotSplitOrReplaceAnEditedArtist() = withLibrary {
        scan()
        val existing = get<ArtistPageResponse>("artists").items.single()
        val path = "artists/${existing.id}/profile"
        val profile = get<EntityProfile>(path)
        val patch = ProfileEdit(profile.revision, profile.preview, mapOf("name" to "Curated"))
        assertEquals(HttpStatusCode.OK, send(path, patch, HttpMethod.Patch).status)
        val singer = "cccccccc-1111-4111-8111-111111111111"
        Files.write(music.resolve("one.wav"), buildTestWav("First", "Artist One", "Collection", "2020", "Pop",
            tags(1, "aaaaaaaa-1111-4111-8111-111111111111", singer)))
        scan(TriggerScanRequest(ScanType.FULL))
        Files.write(music.resolve("unknown.wav"), buildTestWav("Unknown", "Artist One", "New", "2022", "Pop"))
        scan(TriggerScanRequest(ScanType.FULL))
        val artists = get<ArtistPageResponse>("artists").items
        val identified = artists.single { it.name == "Curated" }
        assertEquals(existing.id, identified.id)
        assertEquals("Curated", identified.name)
        assertEquals(2, identified.trackCount)
        assertTrue(artists.none { it.name == "Artist One" })
    }

    @Test fun legacyNamesakesKeepTheirLocalCreditsEvenIfIdsChange() = withLibrary {
        val first = "aaaaaaaa-1111-4111-8111-111111111111"
        val second = "bbbbbbbb-1111-4111-8111-111111111111"
        fun write(title: String, name: String, artistId: String) {
            Files.write(music.resolve("$title.wav"), buildTestWav(title, name, "Album", "2025", "Pop",
                tags(1, first, artistId)))
        }
        write("one", "River", first)
        write("two", "Stream", second)
        scan()
        val artists = get<ArtistPageResponse>("artists").items
        val river = artists.single { it.name == "River" }
        val stream = artists.single { it.name == "Stream" }
        execute("""UPDATE artists SET normalized_name=char(31)||'mbid:'||musicbrainz_id, name='River'
            WHERE id IN ('${river.id}', '${stream.id}')""")
        write("one", "River", second)
        write("two", "River", first)
        repeat(2) {
            scan(TriggerScanRequest(ScanType.FULL))
            assertEquals("one", get<ArtistDetailResponse>("artists/${river.id}").tracks.single().title)
            assertEquals("two", get<ArtistDetailResponse>("artists/${stream.id}").tracks.single().title)
        }
    }

    @Test fun editionsNamesAndCollectionsSurviveProfileEdits() = withLibrary {
        val release = "aaaaaaaa-1111-4111-8111-111111111111"
        val other = "bbbbbbbb-1111-4111-8111-111111111111"
        val singer = "cccccccc-1111-4111-8111-111111111111"
        val twin = "dddddddd-1111-4111-8111-111111111111"
        val files = mapOf(
            "one.wav" to buildTestWav("First", "River", "Collection", "2020", "Pop", tags(1, release, singer)),
            "two.wav" to buildTestWav("Second", "Stream", "Collection", "2020", "Pop", tags(2, release, twin)),
            "three.wav" to buildTestWav("Third", "River", "Collection", "2023", "Pop", tags(1, other, singer)),
            "duet.wav" to buildTestWav("Duet", "North;South", "Duets", "2024", "Pop"),
        )
        files.forEach { (name, bytes) -> Files.write(music.resolve(name), bytes) }
        scan()
        val tracks = get<TrackPageResponse>("tracks").items.associateBy { it.title }
        val first = tracks.getValue("First")
        val second = tracks.getValue("Second")
        val third = tracks.getValue("Third")
        val album = assertNotNull(first.albumId)
        assertEquals(album, second.albumId)
        assertNotEquals(album, third.albumId)
        val artist = get<ArtistPageResponse>("artists").items.single { it.musicbrainzId == singer }.id
        val otherArtist = get<ArtistPageResponse>("artists").items.single { it.musicbrainzId == twin }.id
        assertNotEquals(artist, otherArtist)
        // Local profiles can have the same display name without merging their identities.
        val twinPath = "artists/$otherArtist/profile"
        val originalTwin = get<EntityProfile>(twinPath)
        assertEquals(HttpStatusCode.OK, send(twinPath, ProfileEdit(originalTwin.revision, originalTwin.preview,
            mapOf("name" to "River")), HttpMethod.Patch).status)
        val duet = get<TrackDetailResponse>("tracks/${tracks.getValue("Duet").id}")
        assertEquals(2, duet.credits.size)
        val playlist = send("playlists", CreatePlaylistRequest("Saved", trackIds = listOf(second.id, first.id)))
            .body<PlaylistDetailResponse>().playlist.id
        assertEquals(HttpStatusCode.OK, send("favorites/artist/$artist", "{}").status)
        assertEquals(HttpStatusCode.OK, send("favorites/album/$album", "{}").status)
        assertEquals(HttpStatusCode.OK, send("scrobble", ScrobbleRequest(first.id, playedAtMs = 12345L)).status)

        suspend fun edit(path: String, values: Map<String, String>, ids: Set<String>) {
            val before = get<EntityProfile>(path)
            assertEquals(ids, before.tracks.map { it.id }.toSet())
            val patch = ProfileEdit(before.revision, before.preview, values)
            val after = send(path, patch, HttpMethod.Patch).body<EntityProfile>()
            assertEquals(values.keys, after.lockedFields)
            assertEquals(HttpStatusCode.Conflict, send(path, patch, HttpMethod.Patch).status)
        }
        val albumPath = "albums/$album/profile"
        val artistPath = "artists/$artist/profile"
        edit(albumPath, mapOf("title" to "Anthology", "sortTitle" to "Archive", "releaseDate" to "2021-03-05"), setOf(first.id, second.id))
        edit(artistPath, mapOf("name" to "Brook", "aliases" to "Creek\n小溪", "biography" to "Biography"), setOf(first.id, third.id))
        for (full in listOf(false, true)) {
            if (full) scan(TriggerScanRequest(ScanType.FULL))
            val detail = get<AlbumDetailResponse>("albums/$album")
            assertEquals("Anthology", detail.album.title)
            assertEquals(2021, detail.album.year)
            assertTrue(detail.album.isCompilation)
            assertEquals(listOf(1, 2), detail.tracks.map { it.discNumber })
            assertEquals(release, detail.album.musicbrainzReleaseId)
            assertEquals("Collection", get<AlbumDetailResponse>("albums/${third.albumId}").album.title)
            val profile = get<ArtistDetailResponse>("artists/$artist").artist
            assertEquals("Brook", profile.name)
            assertEquals(listOf("Creek", "小溪"), profile.aliases)
            assertEquals("Biography", profile.biography)
            assertEquals(singer, profile.musicbrainzId)
            assertEquals("River", get<ArtistDetailResponse>("artists/$otherArtist").artist.name)
            val favorites = get<FavoritesResponse>("favorites")
            assertEquals(artist, favorites.artists.single().id)
            assertEquals(album, favorites.albums.single().id)
            assertEquals(listOf(second.id, first.id), get<PlaylistDetailResponse>("playlists/$playlist").tracks.map { it.id })
            assertEquals(first.id, get<PlayedTrackPageResponse>("plays/recent/tracks").items.single().track.id)
            assertEquals(album, get<SearchResponse>("search?q=Anthology").albums.single().id)
            assertEquals(artist, get<SearchResponse>("search?q=小溪").artists.single().id)
            assertEquals(setOf(first.id, third.id), get<SearchResponse>("search?q=Creek").tracks.map { it.id }.toSet())
            assertEquals(first.id, get<SearchResponse>("search?q=artist:Brook+album:Anthology").tracks.single().id)
            val tags = get<TrackMetadata>("tracks/${first.id}/metadata")
            assertEquals("Collection", tags.values.text("albumTitle"))
            assertEquals("""["River"]""", tags.values["artists"].toString())
            assertTrue(get<TrackMedia>("tracks/${first.id}/media").pendingTags.isEmpty())
            files.forEach { (name, bytes) -> assertContentEquals(bytes, Files.readAllBytes(music.resolve(name))) }
        }
        for (path in listOf(albumPath, artistPath)) {
            val state = get<EntityProfile>(path)
            val restored = send(path, ProfileEdit(state.revision, state.preview, restore = state.lockedFields), HttpMethod.Patch).body<EntityProfile>()
            assertTrue(restored.lockedFields.isEmpty())
            assertEquals(state.originals, restored.values)
        }
        assertTrue(get<SearchResponse>("search?q=Creek").tracks.isEmpty())
        java.sql.DriverManager.getConnection("jdbc:sqlite:${music.parent.resolve("data/miusk.db")}").use { conn ->
            conn.createStatement().executeQuery("""SELECT event_type, COUNT(*) FROM auth_audit_logs
                WHERE event_type IN ('ARTIST_PROFILE_UPDATED','ALBUM_PROFILE_UPDATED') AND success GROUP BY event_type""").use { rows ->
                val events = buildMap { while (rows.next()) put(rows.getString(1), rows.getInt(2)) }
                assertEquals(mapOf("ALBUM_PROFILE_UPDATED" to 2, "ARTIST_PROFILE_UPDATED" to 3), events)
            }
        }
    }
}
