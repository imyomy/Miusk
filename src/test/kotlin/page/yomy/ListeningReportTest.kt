package page.yomy

import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.http.*
import page.yomy.auth.AuthResponse
import page.yomy.auth.LoginRequest
import page.yomy.auth.RegisterRequest
import page.yomy.collection.*
import page.yomy.common.ApiErrorResponse
import page.yomy.library.TrackPageResponse
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.IsoFields
import kotlin.test.*

class ListeningReportTest {
    private suspend fun LibraryFixture.submit(vararg events: PlayEvent, source: PlaySource? = null, auth: String = token) {
        val response = client.post("/api/v1/plays/history") {
            bearerAuth(auth)
            contentType(ContentType.Application.Json)
            setBody(PlayBatchRequest(events.toList(), source))
        }
        assertEquals(HttpStatusCode.OK, response.status)
    }

    private suspend fun LibraryFixture.report(unit: String, period: String, extra: String = "") =
        get<ListeningReportResponse>("plays/reports?granularity=$unit&period=$period$extra")

    private suspend fun LibraryFixture.history() = buildList {
        var cursor = 0L
        do {
            val page = get<PlayHistoryPage>("plays/history?after=$cursor&limit=2")
            addAll(page.items)
            cursor = page.nextAfter
        } while (page.hasMore)
    }

    private fun LocalDate.period(unit: String) = when (unit) {
        "WEEK" -> "${get(IsoFields.WEEK_BASED_YEAR)}-W${get(IsoFields.WEEK_OF_WEEK_BASED_YEAR).toString().padStart(2, '0')}"
        "MONTH" -> YearMonth.from(this).toString()
        else -> year.toString()
    }

    private fun List<PlayHistoryItem>.known() = count { it.listenedMs != null }.toLong()
    private fun List<PlayHistoryItem>.duration() = mapNotNull { it.listenedMs }.sum()

    private suspend fun LibraryFixture.recompute(unit: String, history: List<PlayHistoryItem>, agents: Map<String, String>) {
        val periods = history.filter { it.localDate != null }.groupBy { LocalDate.parse(it.localDate).period(unit) }
        var accounted = 0L
        for ((key, plays) in periods) {
            val result = report(unit, key)
            assertEquals(unit, result.granularity.name)
            assertEquals(key, result.period)
            assertEquals(periods.keys.sortedDescending(), result.availablePeriods)
            assertEquals(history.count { it.localDate == null }.toLong(), result.unattributedPlayCount)
            accounted += result.summary.playCount
            val tracks = plays.groupBy { it.trackId }
            val albums = plays.filter { it.albumId != null }.groupBy { it.albumId!! }
            val artists = plays.flatMap { play -> play.artistIds.distinct().map { it to play } }.groupBy({ it.first }, { it.second })
            assertEquals(ListeningReportSummary(
                plays.size.toLong(), plays.known(), plays.size - plays.known(), plays.duration(),
                plays.map { it.localDate }.distinct().size, tracks.size, albums.size, artists.size,
            ), result.summary)
            val first = LocalDate.parse(result.startDate)
            val last = LocalDate.parse(result.endDate)
            assertEquals(key, first.period(unit))
            assertEquals(key, last.period(unit))
            assertNotEquals(key, first.minusDays(1).period(unit))
            assertNotEquals(key, last.plusDays(1).period(unit))
            val expected = first.datesUntil(last.plusDays(1)).toList().groupBy {
                if (unit == "YEAR") YearMonth.from(it).toString() else it.toString()
            }.map { (bucket, dates) ->
                val rows = plays.filter { LocalDate.parse(it.localDate) in dates }
                ListeningReportBucket(bucket, dates.first().toString(), dates.last().toString(),
                    rows.size.toLong(), rows.known(), rows.duration())
            }
            assertEquals(expected, result.buckets)
            assertEquals(plays.groupBy { it.source }.map { (source, rows) ->
                ListeningReportSourceEntry(source, rows.size.toLong(), rows.known(), rows.duration())
            }.sortedWith(compareByDescending<ListeningReportSourceEntry> { it.playCount }.thenBy(nullsLast()) { it.source?.name }),
                result.sources)
            assertEquals(plays.groupBy { it.deviceId }.map { (device, rows) ->
                ListeningReportDeviceEntry(device, agents[device], rows.size.toLong(), rows.known(), rows.duration())
            }.sortedWith(compareByDescending<ListeningReportDeviceEntry> { it.playCount }.thenBy(nullsLast()) { it.deviceId }),
                result.devices)
            fun ranking(groups: Map<String, List<PlayHistoryItem>>) = groups.map { (id, rows) ->
                id to listOf(rows.size.toLong(), rows.known(), rows.duration())
            }.sortedWith(compareByDescending<Pair<String, List<Long>>> { it.second[0] }.thenByDescending { it.second[2] }.thenBy { it.first })
            assertEquals(ranking(tracks), result.topTracks.map { it.trackId to listOf(it.playCount, it.knownDurationPlayCount, it.totalListenedMs) })
            assertEquals(ranking(albums), result.topAlbums.map { it.album.id to listOf(it.playCount, it.knownDurationPlayCount, it.totalListenedMs) })
            assertEquals(ranking(artists), result.topArtists.map { it.artist.id to listOf(it.playCount, it.knownDurationPlayCount, it.totalListenedMs) })
        }
        assertEquals(history.size.toLong(), accounted + history.count { it.localDate == null })
    }

    @Test
    fun pagedHistoryReproducesReportsAcrossAccountsDevicesAndTimeZones() = withLibrary {
        Files.write(music.resolve("other.wav"), buildTestWav("Second", "Artist Two", "Album Two", "2020", "Pop"))
        scan()
        val (a, b) = get<TrackPageResponse>("tracks").items.map { it.id }
        val phone = "83e0123a-3914-4f28-b9b7-583022d1e47f"
        val laptop = "83e0123a-3914-4f28-b9b7-583022d1e470"
        suspend fun login(device: String, agent: String) = client.post("/api/v1/auth/login") {
            userAgent(agent)
            contentType(ContentType.Application.Json)
            setBody(LoginRequest("admin", "StrongPass123!", device))
        }.body<AuthResponse>().accessToken
        val instant = Instant.parse("2024-01-01T07:30:00Z").toEpochMilli()
        val west = PlayEvent("west", a, instant, "America/Los_Angeles", 12000)
        val east = PlayEvent("east", b, instant, "Asia/Shanghai", 0)
        val december = PlayEvent("dec", a, Instant.parse("2024-12-30T00:00:00Z").toEpochMilli(), "UTC")
        submit(west, source = PlaySource.NATIVE, auth = login(phone, "old"))
        submit(east, source = PlaySource.WEB, auth = login(laptop, "desktop"))
        submit(december, east.copy(eventId = "unknown", trackId = a, listenedMs = null),
            east.copy(eventId = "tzless", timeZone = null, listenedMs = 9999))
        submit(east.copy(eventId = "positive", listenedMs = 4200), source = PlaySource.NATIVE, auth = login(phone, "new"))
        val other = client.post("/api/v1/auth/register") {
            userAgent("other-account")
            contentType(ContentType.Application.Json)
            setBody(RegisterRequest("other", "StrongPass123!", deviceId = phone))
        }.body<AuthResponse>()
        submit(east, west.copy(eventId = "other", playedAtMs = 1000), december.copy(timeZone = null), auth = other.accessToken)
        val rows = history()
        assertEquals(6, rows.size)
        assertEquals(listOf("2023-12-31", "2024-01-01", "2024-12-30"), rows.take(3).map { it.localDate })
        assertEquals(listOf("2025-W01", "2024-W01", "2023-W52"), report("week", "2025-W01").availablePeriods)
        assertEquals(listOf("2024-12", "2024-01", "2023-12"), report("MONTH", "2024-12").availablePeriods)
        val year = report("YEAR", "2024")
        assertEquals(ListeningReportSummary(4, 2, 2, 4200, 2, 2, 2, 2), year.summary)
        assertEquals(1, year.unattributedPlayCount)
        assertEquals(b, year.topTracks.first().track?.id)
        assertNotNull(year.topTracks.first().albumTitle)
        for (unit in listOf("WEEK", "MONTH", "YEAR")) recompute(unit, rows, mapOf(phone to "new", laptop to "desktop"))
        val limited = report("YEAR", "2024", "&limit=1")
        assertEquals(year.copy(topTracks = year.topTracks.take(1), topAlbums = year.topAlbums.take(1),
            topArtists = year.topArtists.take(1)), limited)
        execute("INSERT INTO track_artists (track_id, artist_id, role) SELECT '$a', artist_id, 'ARTIST' FROM track_artists WHERE track_id='$b' AND role='ARTIST'")
        val collaboration = report("YEAR", "2024")
        assertEquals(year.summary, collaboration.summary)
        assertEquals(listOf(4L, 2L), collaboration.topArtists.map { it.playCount })
    }

    @Test
    fun backfillUpdatesOnlyOriginalPeriodsAndRetryKeepsOriginalValues() = withLibrary {
        scan()
        val id = get<TrackPageResponse>("tracks").items.single().id
        val old = PlayEvent("late", id, Instant.parse("2024-01-01T07:30:00Z").toEpochMilli(), "America/Los_Angeles", 500)
        submit(old.copy(eventId = "new", timeZone = "Asia/Shanghai"))
        val keys = listOf(Triple("WEEK", "2023-W52", "2024-W01"), Triple("MONTH", "2023-12", "2024-01"),
            Triple("YEAR", "2023", "2024"))
        val current = keys.map { (unit, _, key) -> report(unit, key) }
        keys.forEach { (unit, key) -> assertEquals(0L, report(unit, key).summary.playCount) }
        submit(old)
        val updated = keys.mapIndexed { index, (unit, key, newer) ->
            val result = report(unit, key)
            assertEquals(1L, result.summary.playCount)
            assertEquals(500L, result.summary.totalListenedMs)
            assertEquals(current[index].copy(availablePeriods = listOf(newer, key)), report(unit, newer))
            result
        }
        submit(old.copy(timeZone = "Asia/Shanghai", listenedMs = 9999), source = PlaySource.NATIVE)
        assertEquals(updated, keys.map { (unit, key) -> report(unit, key) })
        assertEquals(2, history().size)
    }

    @Test
    fun removedTracksRetainTheirPlaysAndCreditsCountOnce() = withLibrary {
        scan()
        val id = get<TrackPageResponse>("tracks").items.single().id
        submit(PlayEvent("one", id, 1000, "UTC", 123))
        execute("INSERT INTO track_artists SELECT * FROM track_artists WHERE track_id='$id'")
        assertEquals(1L, report("YEAR", "1970").topArtists.single().playCount)
        execute("UPDATE track_artists SET role='ALBUM_ARTIST'")
        assertTrue(report("YEAR", "1970").topArtists.isEmpty())
        execute("DELETE FROM tracks WHERE id='$id'")
        val result = report("YEAR", "1970")
        assertEquals(ListeningReportSummary(1, 1, 0, 123, 1, 1, 0, 0), result.summary)
        assertEquals(1, result.buckets.first().playCount)
        assertEquals(listOf("1970"), result.availablePeriods)
        assertEquals(ListeningReportTrackEntry(id, null, null, 1, 1, 123), result.topTracks.single())
        recompute("YEAR", history(), emptyMap())
    }

    @Test
    fun rankingLimitsDoNotTruncateTotalsAndTiesUseTrackId() = withLibrary {
        scan()
        val id = get<TrackPageResponse>("tracks").items.single().id
        submit(*Array(51) { PlayEvent("event$it", id, 1000, "UTC", 0) })
        // Simulate 51 tracks that have already been purged from the catalog.
        execute("UPDATE play_history SET track_id = event_id")
        val default = report("YEAR", "1970")
        val capped = report("YEAR", "1970", "&limit=100")
        val ids = (0..50).map { "event$it" }.sorted()
        assertEquals(ids.take(10), default.topTracks.map { it.trackId })
        assertEquals(ids.take(50), capped.topTracks.map { it.trackId })
        assertEquals(51, capped.summary.uniqueTrackCount)
        assertEquals(51L, capped.summary.playCount)
        assertEquals(default.summary, capped.summary)
    }

    @Test
    fun validatesCalendarKeysAndEmitsEmptyPeriods() = withLibrary {
        for (params in listOf("", "period=2024", "granularity=YEAR", "granularity=DAY&period=2024",
            "granularity=YEAR&period=0000", "granularity=YEAR&period=024", "granularity=YEAR&period=10000",
            "granularity=MONTH&period=2024-00", "granularity=MONTH&period=2024-13", "granularity=MONTH&period=2024-1",
            "granularity=WEEK&period=2025-W53", "granularity=WEEK&period=2026-W00", "granularity=WEEK&period=2026-W54",
            "granularity=WEEK&period=2026-W1", "granularity=WEEK&period=2026-w01",
            "granularity=YEAR&period=2024&limit=0", "granularity=YEAR&period=2024&limit=abc")) {
            val response = client.get("/api/v1/plays/reports?$params") { bearerAuth(token) }
            assertEquals(HttpStatusCode.BadRequest, response.status, params)
            assertEquals("VALIDATION_ERROR", response.body<ApiErrorResponse>().code)
        }
        val week = report("wEeK", "2026-W53", "&limit=51")
        assertEquals("2026-12-28", week.startDate)
        assertEquals("2027-01-03", week.endDate)
        assertEquals(7, week.buckets.size)
        assertTrue(week.buckets.all { it.playCount == 0L && it.totalListenedMs == 0L && it.knownDurationPlayCount == 0L })
        assertTrue(week.availablePeriods.isEmpty())
        assertEquals(29, report("MONTH", "2024-02").buckets.size)
        assertEquals(28, report("MONTH", "2023-02").buckets.size)
        assertEquals("0001-01-01", report("YEAR", "0001").startDate)
        assertEquals("9999-12-31", report("YEAR", "9999").endDate)
    }
}
