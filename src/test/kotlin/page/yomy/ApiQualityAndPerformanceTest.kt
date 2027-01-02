package page.yomy

import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import page.yomy.auth.AuthResponse
import page.yomy.auth.LoginRequest
import page.yomy.collection.*
import page.yomy.common.ApiErrorResponse
import page.yomy.library.*
import page.yomy.library.metadata.MetadataBatch
import page.yomy.library.metadata.MetadataPatch
import page.yomy.library.metadata.TrackBatch
import page.yomy.library.metadata.TrackMetadata
import java.nio.file.Files
import kotlin.test.*

class ApiQualityAndPerformanceTest {
    private suspend fun LibraryFixture.scanTracks(): List<String> {
        Files.write(music.resolve("two.wav"), buildTestWav("Second", "Artist Two", "Album Two", "2023", "Rock"))
        scan()
        return get<TrackPageResponse>("tracks").items.map { it.id }
    }

    private suspend fun LibraryFixture.badQuery(path: String, message: String) {
        val response = client.get("/api/v1/$path") { bearerAuth(token) }
        assertEquals(HttpStatusCode.BadRequest, response.status, path)
        assertEquals(message, response.body<ApiErrorResponse>().message)
    }

    @Test
    fun filtersAndStablePages() = withLibrary {
        scanTracks()
        assertEquals(2L, get<AlbumPageResponse>("albums?libraryId=$id").total)
        assertEquals(0L, get<AlbumPageResponse>("albums?libraryId=absent").total)
        assertEquals(2L, get<ArtistPageResponse>("artists?libraryId=$id").total)
        assertEquals(0L, get<ArtistPageResponse>("artists?libraryId=absent").total)
        for ((query, year) in listOf("fromYear=2021" to 2023, "toYear=2020" to 2020, "fromYear=2023&toYear=2023" to 2023)) {
            assertEquals(year, get<AlbumPageResponse>("albums?libraryId=$id&$query").items.single().year)
            assertEquals(year, get<TrackPageResponse>("tracks?$query").items.single().year)
        }
        for (name in listOf("year", "fromYear", "toYear")) {
            badQuery("albums?$name=invalid", "$name must be an integer")
            if (name != "year") badQuery("tracks?$name=2147483648", "$name must be an integer")
        }
        badQuery("tracks?includeMissing=True", "includeMissing must be a boolean")
        assertEquals(2L, get<TrackPageResponse>("tracks?fromYear=&includeMissing=").total)

        execute("UPDATE albums SET sort_title='same'")
        execute("UPDATE artists SET sort_name='same'")
        val albums = get<AlbumPageResponse>("albums").items.map { it.id }.sorted()
        val artists = get<ArtistPageResponse>("artists").items.map { it.id }.sorted()
        for (order in listOf("asc", "desc")) {
            for (offset in 0..1) {
                val query = "order=$order&limit=1&offset=$offset"
                assertEquals(albums[offset], get<AlbumPageResponse>("albums?$query").items.single().id)
                assertEquals(artists[offset], get<ArtistPageResponse>("artists?$query").items.single().id)
            }
        }
    }

    @Test
    fun scanIssueValidationAndPaging() = withLibrary {
        val job = scan()
        val path = "libraries/scans/${job.id}"
        for (key in listOf("c", "a", "b")) {
            execute("""INSERT INTO scan_issues (id, scan_job_id, library_id, relative_path, severity, code, message, created_at)
                VALUES ('$key', '${job.id}', '$id', '$key.wav', 'WARN', 'TEST', 'test', 1)""")
        }
        badQuery("$path?includeIssues=1", "includeIssues must be a boolean")
        for (value in listOf("0", "-1", "bad")) {
            badQuery("$path?issuesLimit=$value", "issuesLimit must be a positive integer")
        }
        badQuery("$path/issues?offset=-1", "offset must be a non-negative integer")
        assertTrue(get<ScanJobDetailResponse>("$path?includeIssues=false").issues.isEmpty())
        assertEquals("a", get<ScanJobDetailResponse>("$path?issuesLimit=1").issues.single().id)
        assertEquals(listOf("b", "c"), get<ScanIssueListResponse>("$path/issues?limit=2&offset=1").issues.map { it.id })
        assertTrue(get<ScanIssueListResponse>("$path/issues?offset=3").issues.isEmpty())
    }

    @Test
    fun metadataMatchesSingleReadsAndRejectsStaleBatch() = withLibrary {
        val ids = scanTracks().reversed()
        val path = "/api/v1/tracks/metadata/batch"
        suspend fun read(keys: List<String>) = client.post(path) {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(TrackBatch(keys))
        }
        suspend fun singles() = ids.associateWith { get<TrackMetadata>("tracks/$it/metadata") }
        val before = singles()
        val batch = read(ids + ids.first()).body<Map<String, TrackMetadata>>()
        assertEquals(ids, batch.keys.toList())
        assertEquals(before, batch)
        val missing = read(ids + "missing")
        assertEquals(HttpStatusCode.NotFound, missing.status)
        assertEquals("TRACK_NOT_FOUND", missing.body<ApiErrorResponse>().code)

        suspend fun edit(stale: Boolean) = client.patch(path) {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(MetadataBatch(ids.associateWith { key ->
                val revision = before.getValue(key).revision
                MetadataPatch(if (stale && key == ids.last()) revision + 1 else revision,
                    buildJsonObject { put("comment", "updated") })
            }))
        }
        assertEquals(HttpStatusCode.Conflict, edit(true).status)
        assertEquals(before, singles())
        val updated = edit(false).body<Map<String, TrackMetadata>>()
        assertEquals(singles(), updated)
        assertNotEquals(before, updated)
    }

    @Test
    fun repeatFavoriteKeepsOneEntryPerTrack() = withLibrary {
        val ids = scanTracks()
        for (key in ids + ids.first()) {
            val response = client.post("/api/v1/favorites/track/$key") { bearerAuth(token) }
            assertEquals(HttpStatusCode.OK, response.status)
        }
        assertEquals(ids.sorted(), get<FavoritesResponse>("favorites").tracks.map { it.id }.sorted())
    }

    @Test
    fun mixedBatchIncrementsExistingTracksAndInsertsNewOnesOnce() = withLibrary {
        Files.write(music.resolve("three.wav"), buildTestWav("Third", "Artist Three", "Album Three", "2021", "Jazz"))
        Files.write(music.resolve("four.wav"), buildTestWav("Fourth", "Artist Four", "Album Four", "2022", "Folk"))
        val (a, b, c, d) = scanTracks()
        suspend fun submit(events: List<PlayEvent>) = client.post("/api/v1/plays/history") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(PlayBatchRequest(events))
        }.body<PlayBatchResponse>()

        val original = PlayEvent("original", a, 5000L)
        submit(listOf(original, PlayEvent("old", b, 1000L)))
        val first = PlayEvent("first", c, 3000L)
        val mixed = listOf(
            PlayEvent("late", a, 2000L), first, PlayEvent("newer", b, 6000L),
            PlayEvent("new", d, 4000L), PlayEvent("earlier", c, 1000L),
            PlayEvent("middle", b, 3500L), original, first,
        )
        val saved = submit(mixed)
        assertEquals(saved, submit(mixed))
        assertEquals(8, get<PlayHistoryPage>("plays/history").items.size)
        val stats = get<PlayedTrackPageResponse>("plays/frequent/tracks").items
            .associate { it.track.id to (it.playCount to it.lastPlayedAt) }
        assertEquals(mapOf(a to (2 to 5000L), b to (3 to 6000L), c to (2 to 3000L), d to (1 to 4000L)), stats)
    }

    @Test
    fun batchHistoryIsAtomicAndReportsUseOnlyAcceptedEvents() = withLibrary {
        val (a, b) = scanTracks()
        val phone = "83e0123a-3914-4f28-b9b7-583022d1e47f"
        val desktop = "83e0123a-3914-4f28-b9b7-583022d1e470"
        suspend fun login(device: String) = client.post("/api/v1/auth/login") {
            contentType(ContentType.Application.Json)
            setBody(LoginRequest("admin", "StrongPass123!", device))
        }.body<AuthResponse>().accessToken
        val mobileToken = login(phone)
        val desktopToken = login(desktop)
        suspend fun submit(events: List<PlayEvent>, mobile: Boolean = true) = client.post("/api/v1/plays/history") {
            bearerAuth(if (mobile) mobileToken else desktopToken)
            contentType(ContentType.Application.Json)
            setBody(PlayBatchRequest(events, if (mobile) PlaySource.NATIVE else PlaySource.WEB))
        }
        val events = List(50) { i ->
            PlayEvent("play-$i", if (i % 2 == 0) a else b, 2000L - i, "UTC", if (i % 2 == 0) 0L else null)
        }
        val request = events + events.first().copy(listenedMs = 500L)
        val saved = submit(request).body<PlayBatchResponse>().items
        assertEquals(request.map { it.eventId }, saved.map { it.eventId })
        assertEquals((1L..50L).toList(), saved.take(50).map { it.sequence })
        assertEquals(saved.first(), saved.last())
        assertTrue(saved.all { it.albumId != null && it.artistIds.isNotEmpty() })
        assertEquals(saved, submit(request, false).body<PlayBatchResponse>().items)

        val extra = PlayEvent("extra", a, 1000L, "UTC", 123L)
        val duplicate = submit(listOf(extra, extra.copy(playedAtMs = 1001L)))
        assertEquals(HttpStatusCode.Conflict, duplicate.status)
        assertEquals("PLAY_EVENT_CONFLICT", duplicate.body<ApiErrorResponse>().code)
        val conflict = submit(listOf(extra, events.first().copy(trackId = b)))
        assertEquals(HttpStatusCode.Conflict, conflict.status)
        assertEquals("PLAY_EVENT_CONFLICT", conflict.body<ApiErrorResponse>().code)
        val unknown = submit(listOf(extra, extra.copy(eventId = "bad", trackId = "missing")))
        assertEquals(HttpStatusCode.NotFound, unknown.status)
        assertEquals("TRACK_NOT_FOUND", unknown.body<ApiErrorResponse>().code)
        assertEquals(50, get<PlayHistoryPage>("plays/history").items.size)
        assertEquals(51L, submit(listOf(extra), false).body<PlayBatchResponse>().items.single().sequence)

        suspend fun scrobble(track: String, submission: Boolean) = client.post("/api/v1/scrobble") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(ScrobbleRequest(track, submission = submission))
        }.status
        assertEquals(HttpStatusCode.NotFound, scrobble("missing", false))
        assertEquals(HttpStatusCode.OK, scrobble(a, false))
        repeat(2) { assertEquals(HttpStatusCode.OK, scrobble(b, true)) }
        val history = get<PlayHistoryPage>("plays/history").items
        assertEquals(53, history.size)
        assertTrue(history.takeLast(2).all { it.eventId == null && it.playedAtMs == null })
        val stats = get<PlayedTrackPageResponse>("plays/frequent/tracks").items.associateBy { it.track.id }
        assertEquals(26, stats.getValue(a).playCount)
        assertEquals(2000L, stats.getValue(a).lastPlayedAt)
        assertEquals(27, stats.getValue(b).playCount)
        assertEquals(1999L, stats.getValue(b).lastPlayedAt)

        suspend fun report(year: Int) = get<ListeningReportResponse>("plays/reports?granularity=YEAR&period=$year")
        val result = report(1970)
        assertEquals(ListeningReportSummary(51, 26, 25, 123, 1, 2, 2, 2), result.summary)
        assertEquals(listOf(a, b), result.topTracks.map { it.trackId })
        assertEquals(listOf(26L, 0L), result.topTracks.map { it.knownDurationPlayCount })
        assertEquals(listOf(50L, 1L), result.sources.map { it.playCount })
        assertEquals(listOf(PlaySource.NATIVE, PlaySource.WEB), result.sources.map { it.source })
        assertEquals(listOf(phone, desktop), result.devices.map { it.deviceId })
        assertEquals(listOf(0L, 123L), result.devices.map { it.totalListenedMs })
        assertEquals(2L, result.unattributedPlayCount)
        val empty = report(1971)
        assertEquals(listOf("1970"), empty.availablePeriods)
        assertEquals(2L, empty.unattributedPlayCount)
        assertEquals(0L, empty.summary.playCount)
        assertTrue(empty.buckets.all { it.playCount == 0L })
        assertTrue(empty.topTracks.isEmpty() && empty.topAlbums.isEmpty() && empty.topArtists.isEmpty())

        execute("DELETE FROM albums")
        execute("DELETE FROM artists")
        val dangling = report(1970)
        assertTrue(dangling.topAlbums.isEmpty() && dangling.topArtists.isEmpty())
        assertEquals(51L, dangling.summary.playCount)
    }
}
