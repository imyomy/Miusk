package page.yomy

import page.yomy.auth.RegisterRequest
import page.yomy.auth.AuthResponse
import page.yomy.library.*
import page.yomy.library.metadata.*
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.*
import kotlinx.serialization.json.*
import java.nio.file.Files
import kotlin.test.*

class TrackSelectionAndAggregatesTest {
    @Test
    fun `filtered selection snapshot keeps pinned revisions and exclusions across pages`() = withLibrary {
        Files.write(music.resolve("two.wav"), buildTestWav("Second song", "Artist Two", "Album Two", "2021", "Rock"))
        Files.write(music.resolve("three.wav"), buildTestWav("Third song", "Artist Three", "Album Three", "2022", "Jazz"))
        Files.write(music.resolve("four.wav"), buildTestWav("Fourth song", "Artist Four", "Album Four", "2023", "Blues"))
        Files.write(music.resolve("five.wav"), buildTestWav("Fifth song", "Artist Five", "Album Five", "2024", "Folk"))
        scan()
        val all = get<TrackPageResponse>("tracks?limit=50")
        assertEquals(5, all.total)
        val sorted = all.items.map { it.id }.sorted()
        val excluded = sorted.take(2)
        val selected = sorted.drop(2)

        val created = client.post("/api/v1/tracks/selection") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(TrackSelectionRequest(q = "song", excludeIds = excluded))
        }
        assertEquals(HttpStatusCode.OK, created.status)
        val snapshot = created.body<TrackSelectionResponse>()
        assertEquals(3, snapshot.total)

        suspend fun page(offset: Int, limit: Int, selectionId: String = snapshot.selectionId) =
            client.post("/api/v1/tracks/selection/page") {
                header(HttpHeaders.Authorization, "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(TrackSelectionPageRequest(selectionId, offset, limit))
            }

        val first = page(0, 1).body<TrackSelectionPageResponse>()
        assertEquals(listOf(selected[0]), first.items.map { it.track.id })
        assertEquals(0L, first.items.single().revision)
        assertEquals(1, first.nextOffset)

        // Changing a pending track's filtered fields must not remove or reorder it in the fixed snapshot.
        val edited = client.patch("/api/v1/tracks/${selected[1]}/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":0,"changes":{"title":"Renamed elsewhere"}}""")
        }
        assertEquals(HttpStatusCode.OK, edited.status)

        val collected = mutableListOf<String>()
        var offset: Int? = 0
        while (offset != null) {
            val result = page(offset, 2).body<TrackSelectionPageResponse>()
            collected += result.items.map { it.track.id }
            assertEquals(0L, result.items.first().revision)
            offset = result.nextOffset
        }
        assertEquals(selected, collected)
        assertTrue(collected.none { it in excluded })

        // Mutating/expiring a selection or using another principal cannot leak the snapshot.
        val missing = page(0, 10, "00000000-0000-0000-0000-000000000000")
        assertEquals(HttpStatusCode.Conflict, missing.status)
        val listener = client.post("/api/v1/auth/register") {
            contentType(ContentType.Application.Json)
            setBody(RegisterRequest("listener", "StrongPass123!"))
        }.body<AuthResponse>()
        val denied = client.post("/api/v1/tracks/selection") {
            header(HttpHeaders.Authorization, "Bearer ${listener.accessToken}")
            contentType(ContentType.Application.Json)
            setBody(TrackSelectionRequest(q = "song"))
        }
        assertEquals(HttpStatusCode.Forbidden, denied.status)
    }

    private suspend fun LibraryFixture.createAndScan(name: String, root: java.nio.file.Path) {
        Files.createDirectories(root)
        val library = client.post("/api/v1/libraries") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(CreateLibraryRequest(name = name, rootUri = root.toString()))
        }.body<LibraryResponse>()
        val job = client.post("/api/v1/libraries/${library.id}/scan") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(TriggerScanRequest())
        }.body<ScanJobResponse>()
        val result = awaitScan(client, token, job.id)
        assertEquals(ScanStatus.COMPLETED, result.job.status, result.job.errorMessage)
    }

    private suspend fun LibraryFixture.star(type: String, id: String) {
        val response = client.post("/api/v1/favorites/$type/$id") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, response.status)
    }

    @Test
    fun `relation edits refresh only old and new entities and clean orphans across libraries`() = withLibrary {
        Files.write(music.resolve("two.wav"), buildTestWav("Second song", "Artist Two", "Album Two", "2021", "Rock"))
        Files.write(music.resolve("three.wav"), buildTestWav("Third song", "Artist Three", "Album Three", "2022", "Jazz"))
        val shared = music.parent.resolve("shared-music")
        Files.createDirectories(shared)
        Files.write(shared.resolve("shared.wav"), buildTestWav("Shared song", "Artist One", "Album One", "2020", "Pop"))
        scan()
        createAndScan("Shared", shared)

        val tracks = get<TrackPageResponse>("tracks?limit=50").items
        val local = tracks.single { it.libraryId == id && it.relativePath == "one.wav" }
        val sharedTrack = tracks.single { it.relativePath == "shared.wav" }
        val unrelated = tracks.single { it.relativePath == "three.wav" }
        val oldAlbumId = assertNotNull(local.albumId)
        val detail = get<TrackDetailResponse>("tracks/${local.id}")
        val oldArtistId = detail.credits.first().artistId
        assertEquals(sharedTrack.albumId, oldAlbumId)
        star("ALBUM", oldAlbumId)
        star("ARTIST", oldArtistId)

        // Sentinel corruption proves unrelated aggregates are not recomputed by a full-library sweep.
        execute("UPDATE albums SET track_count=999 WHERE id='${unrelated.albumId}'")
        execute("UPDATE artists SET track_count=999 WHERE name='Artist Three'")
        execute("UPDATE genres SET track_count=999, album_count=999 WHERE name='Jazz'")
        assertEquals(999, get<ArtistPageResponse>("artists?limit=50").items.single { it.name == "Artist Three" }.trackCount)

        val state = get<TrackMetadata>("tracks/${local.id}/metadata")
        val patch = """{"revision":${state.revision},"changes":{"artists":["New Artist"],"albumTitle":"New Album",
            "albumArtists":["New Artist"],"genres":["Electronic"]}}"""
        val response = client.patch("/api/v1/tracks/${local.id}/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(patch)
        }
        assertEquals(HttpStatusCode.OK, response.status)

        // The old album and artist remain because another library still references them.
        val oldAlbum = get<AlbumDetailResponse>("albums/$oldAlbumId")
        assertEquals(1, oldAlbum.album.trackCount)
        assertEquals(sharedTrack.id, oldAlbum.tracks.single().id)
        val oldArtist = get<ArtistDetailResponse>("artists/$oldArtistId")
        assertEquals(1, oldArtist.artist.trackCount)
        assertEquals(1, oldArtist.artist.albumCount)
        assertTrue(get<SearchResponse>("search?q=Album+One").albums.any { it.id == oldAlbumId })
        assertTrue(get<SearchResponse>("search?q=Artist+One").artists.any { it.id == oldArtistId })

        val moved = get<TrackDetailResponse>("tracks/${local.id}")
        val newAlbumId = assertNotNull(moved.album?.id)
        assertNotEquals(oldAlbumId, newAlbumId)
        assertEquals("New Album", moved.album?.title)
        val newAlbum = get<AlbumDetailResponse>("albums/$newAlbumId")
        assertEquals(1, newAlbum.album.trackCount)
        assertEquals("New Artist", newAlbum.album.displayArtist)
        val newArtist = get<ArtistDetailResponse>("artists/${moved.credits.first().artistId}")
        assertEquals(1, newArtist.artist.trackCount)
        assertEquals(1, newArtist.artist.albumCount)
        assertEquals(listOf("Electronic"), newAlbum.genres.map { it.name })
        val genres = get<GenreListResponse>("genres").genres.associateBy { it.name }
        assertEquals(1, genres.getValue("Electronic").trackCount)
        assertEquals(1, genres.getValue("Electronic").albumCount)
        assertEquals(1, genres.getValue("Pop").trackCount)
        assertEquals(1, genres.getValue("Pop").albumCount)
        assertTrue(get<SearchResponse>("search?q=New+Album").albums.any { it.id == newAlbumId })

        // Unrelated entities keep their sentinel counts, while favorites on surviving entities remain.
        val albums = get<AlbumPageResponse>("albums?limit=50").items.associateBy { it.id }
        assertEquals(999, albums.getValue(unrelated.albumId!!).trackCount)
        assertEquals(999, get<ArtistPageResponse>("artists?limit=50").items.single { it.name == "Artist Three" }.trackCount)
        assertEquals(999, get<GenreListResponse>("genres").genres.single { it.name == "Jazz" }.trackCount)
        val favorites = client.get("/api/v1/favorites") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }.body<JsonObject>()
        assertTrue(favorites.getValue("albums").jsonArray.any { it.jsonObject["id"]?.jsonPrimitive?.content == oldAlbumId })
        assertTrue(favorites.getValue("artists").jsonArray.any { it.jsonObject["id"]?.jsonPrimitive?.content == oldArtistId })

        // Moving the last shared track away removes the old orphaned album, artist, genre, favorite and search docs.
        val sharedState = get<TrackMetadata>("tracks/${sharedTrack.id}/metadata")
        val movedShared = client.patch("/api/v1/tracks/${sharedTrack.id}/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":${sharedState.revision},"changes":{"artists":["Another Artist"],"albumTitle":"Another Album",
                "albumArtists":["Another Artist"],"genres":["Ambient"]}}""")
        }
        assertEquals(HttpStatusCode.OK, movedShared.status)
        assertEquals(HttpStatusCode.NotFound, client.get("/api/v1/albums/$oldAlbumId") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }.status)
        assertEquals(HttpStatusCode.NotFound, client.get("/api/v1/artists/$oldArtistId") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }.status)
        assertTrue(get<SearchResponse>("search?q=Album+One").albums.none { it.id == oldAlbumId })
        assertTrue(get<SearchResponse>("search?q=Artist+One").artists.none { it.id == oldArtistId })
        val afterGenres = get<GenreListResponse>("genres").genres
        assertTrue(afterGenres.none { it.name == "Pop" })
        val afterFavorites = client.get("/api/v1/favorites") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }.body<JsonObject>()
        assertTrue(afterFavorites.getValue("albums").jsonArray.none { it.jsonObject["id"]?.jsonPrimitive?.content == oldAlbumId })
        assertTrue(afterFavorites.getValue("artists").jsonArray.none { it.jsonObject["id"]?.jsonPrimitive?.content == oldArtistId })
    }

    @Test
    fun `batch relation edit refreshes merged old and new entities once`() = withLibrary {
        Files.write(music.resolve("two.wav"), buildTestWav("Second song", "Artist One", "Album One", "2020", "Pop"))
        scan()
        val tracks = get<TrackPageResponse>("tracks?limit=50").items
        assertEquals(2, tracks.size)
        val oldAlbumId = tracks.first().albumId!!
        val oldArtistId = get<TrackDetailResponse>("tracks/${tracks.first().id}").credits.first().artistId
        star("ALBUM", oldAlbumId)
        star("ARTIST", oldArtistId)
        val patches = tracks.associate { track ->
            track.id to buildJsonObject {
                put("revision", 0)
                putJsonObject("changes") {
                    putJsonArray("artists") { add("Batch Artist") }
                    put("albumTitle", "Batch Album")
                    putJsonArray("albumArtists") { add("Batch Artist") }
                    putJsonArray("genres") { add("Batch Genre") }
                }
            }
        }
        val response = client.patch("/api/v1/tracks/metadata/batch") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject { putJsonObject("patches") { patches.forEach { (id, patch) -> put(id, patch) } } })
        }
        assertEquals(HttpStatusCode.OK, response.status)
        val albums = get<AlbumPageResponse>("albums?limit=50").items
        assertTrue(albums.none { it.id == oldAlbumId })
        val album = albums.single { it.title == "Batch Album" }
        assertEquals(2, album.trackCount)
        val artists = get<ArtistPageResponse>("artists?limit=50").items
        assertTrue(artists.none { it.id == oldArtistId })
        val artist = artists.single { it.name == "Batch Artist" }
        assertEquals(2, artist.trackCount)
        assertEquals(1, artist.albumCount)
        val genres = get<GenreListResponse>("genres").genres
        assertTrue(genres.none { it.name == "Pop" })
        val genre = genres.single { it.name == "Batch Genre" }
        assertEquals(2, genre.trackCount)
        assertEquals(1, genre.albumCount)
        // The merged batch refresh updates every changed track's search document in one pass.
        val hits = get<SearchResponse>("search?q=Batch+Album&type=TRACK&limit=10").tracks
        assertEquals(tracks.map { it.id }.toSet(), hits.map { it.id }.toSet())
        assertTrue(get<SearchResponse>("search?q=Artist+One&type=TRACK").tracks.isEmpty())
    }

    @Test
    fun `album counts do not double count primary and album credits and multi-genre albums stay exact`() = withLibrary {
        Files.write(music.resolve("two.wav"), buildTestWav("Second song", "Second Artist", "Second Album", "2021", "Pop"))
        scan()
        val tracks = get<TrackPageResponse>("tracks?limit=50").items.associateBy { it.relativePath }
        suspend fun edit(id: String, changes: String) {
            val state = get<TrackMetadata>("tracks/$id/metadata")
            val response = client.patch("/api/v1/tracks/$id/metadata") {
                header(HttpHeaders.Authorization, "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody("""{"revision":${state.revision},"changes":$changes}""")
            }
            assertEquals(HttpStatusCode.OK, response.status)
        }
        edit(tracks.getValue("one.wav").id,
            """{"artists":["Main"],"albumTitle":"Shared","albumArtists":["Main","Feature"],"genres":["Rock","Jazz"]}""")
        edit(tracks.getValue("two.wav").id,
            """{"artists":["Other"],"albumTitle":"Other Album","albumArtists":["Other","Main"],"genres":["Rock"]}""")

        val artists = get<ArtistPageResponse>("artists?limit=50").items.associateBy { it.name }
        // Main is both primary artist and album artist on Shared; it must only count Shared once.
        assertEquals(2, artists.getValue("Main").albumCount)
        assertEquals(1, artists.getValue("Feature").albumCount)
        assertEquals(1, artists.getValue("Other").albumCount)

        val albums = get<AlbumPageResponse>("albums?limit=50").items.associateBy { it.title }
        assertEquals(listOf("Feature", "Main"), albums.getValue("Shared").let { album ->
            get<AlbumDetailResponse>("albums/${album.id}").artists.map { it.name }.sorted()
        })
        val genres = get<GenreListResponse>("genres").genres.associateBy { it.name }
        assertEquals(2, genres.getValue("Rock").trackCount)
        assertEquals(2, genres.getValue("Rock").albumCount)
        assertEquals(1, genres.getValue("Jazz").trackCount)
        assertEquals(1, genres.getValue("Jazz").albumCount)
    }

    @Test
    fun `incremental search index removes missing tracks and keeps existing updates`() = withLibrary {
        Files.write(music.resolve("two.wav"), buildTestWav("Second unique marker", "Artist Two", "Album Two", "2021", "Rock"))
        scan()
        val track = get<TrackPageResponse>("tracks?limit=50").items.single { it.relativePath == "two.wav" }
        val state = get<TrackMetadata>("tracks/${track.id}/metadata")
        val renamed = client.patch("/api/v1/tracks/${track.id}/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":${state.revision},"changes":{"title":"Indexed title marker"}}""")
        }
        assertEquals(HttpStatusCode.OK, renamed.status)
        assertEquals(track.id, get<SearchResponse>("search?q=Indexed+title&type=TRACK").tracks.single().id)
        Files.delete(music.resolve("two.wav"))
        val missing = scan(TriggerScanRequest(ScanType.FULL))
        assertEquals(1, missing.missingCount)
        assertTrue(get<SearchResponse>("search?q=Indexed+title&type=TRACK").tracks.isEmpty())
    }
}
