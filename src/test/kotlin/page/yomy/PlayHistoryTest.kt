package page.yomy

import page.yomy.auth.AuthResponse
import page.yomy.auth.RegisterRequest
import page.yomy.collection.*
import page.yomy.library.TrackPageResponse
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.http.*
import java.sql.DriverManager
import kotlin.test.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

class PlayHistoryTest {
    @Test
    fun `legacy history gains a stable cursor without invented metadata`() = withTempDataDir { dir ->
        DriverManager.getConnection("jdbc:sqlite:${dir.resolve("miusk.db")}").use { connection ->
            connection.createStatement().use {
                it.execute("CREATE TABLE play_history(id VARCHAR(36) PRIMARY KEY, user_id VARCHAR(36) NOT NULL, track_id VARCHAR(36) NOT NULL, played_at BIGINT NOT NULL)")
                it.execute("INSERT INTO play_history VALUES ('other','someone','track',1000)")
                it.execute("INSERT INTO play_history VALUES ('old','user','track',1234)")
                it.execute("INSERT INTO play_history VALUES ('other2','someone','track',1500)")
                it.execute("INSERT INTO play_history VALUES ('later','user','track',2000)")
            }
        }
        repeat(2) { pass ->
            testMiuskApplication(dir) {
                startApplication()
                DriverManager.getConnection("jdbc:sqlite:${dir.resolve("miusk.db")}").use { connection ->
                    connection.createStatement().use {
                        val row = it.executeQuery("SELECT * FROM play_history WHERE id='old'")
                        assertTrue(row.next())
                        assertEquals(1L, row.getLong("sequence"))
                        assertEquals(1234L, row.getLong("played_at"))
                        for (field in listOf("event_id", "time_zone", "local_date", "source", "listened_ms", "device_id")) {
                            assertNull(row.getObject(field))
                        }
                        row.close()
                        val index = it.executeQuery("PRAGMA index_info(idx_play_history_user_local_date)")
                        assertEquals(listOf("user_id", "local_date"), buildList { while (index.next()) add(index.getString("name")) })
                        val cursors = it.executeQuery("SELECT sequence FROM play_history WHERE user_id='user' ORDER BY sequence")
                        val actual = buildList { while (cursors.next()) add(cursors.getLong(1)) }
                        assertEquals(if (pass == 0) listOf(1L, 2L) else listOf(1L, 5L, 6L), actual)
                        if (pass == 0) {
                            // An older server wrote another row after an existing cursor was issued.
                            it.execute("UPDATE play_history SET sequence=5 WHERE id='later'")
                            it.execute("INSERT INTO play_history(id,user_id,track_id,played_at) VALUES ('late','user','track',3000)")
                        }
                    }
                }
            }
        }
    }

    @Test
    fun `native pages reject invalid parameters consistently`() = withLibrary {
        for (path in listOf("tracks?limit=0", "artists?offset=-1", "albums?limit=abc",
            "plays/history?after=-1", "plays/history?limit=bad", "plays/recent/tracks?offset=-2")) {
            val response = client.get("/api/v1/$path") { bearerAuth(token) }
            assertEquals(HttpStatusCode.BadRequest, response.status, path)
            assertEquals("VALIDATION_ERROR", response.body<page.yomy.common.ApiErrorResponse>().code)
        }
    }

    private suspend fun LibraryFixture.send(batch: PlayBatchRequest, auth: String = token) =
        client.post("/api/v1/plays/history") {
            bearerAuth(auth)
            contentType(ContentType.Application.Json)
            setBody(batch)
        }

    @Test
    fun `untimed scrobbles do not acquire a server date or an invented duration`() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val response = client.post("/api/v1/scrobble") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(ScrobbleRequest(track))
        }
        assertEquals(HttpStatusCode.OK, response.status)
        val play = get<PlayHistoryPage>("plays/history").items.single()
        assertEquals(PlaySource.SCROBBLE, play.source)
        assertNull(play.playedAtMs)
        assertNull(play.timeZone)
        assertNull(play.localDate)
        assertNull(play.listenedMs)
        assertNull(play.deviceId)
        assertEquals(0L, get<PlayedTrackPageResponse>("plays/recent/tracks").total)
        assertEquals(0L, get<PlayedAlbumPageResponse>("plays/recent/albums").total)
        val frequent = get<PlayedTrackPageResponse>("plays/frequent/tracks").items.single()
        assertEquals(1, frequent.playCount)
        assertNull(frequent.lastPlayedAt)
        assertNull(get<PlayedAlbumPageResponse>("plays/frequent/albums").items.single().lastPlayedAt)

        send(PlayBatchRequest(listOf(PlayEvent("timed", track, 1234))))
        val recent = get<PlayedAlbumPageResponse>("plays/recent/albums").items.single()
        assertEquals(2, recent.playCount)
        assertEquals(1234L, recent.lastPlayedAt)
    }

    @Test
    fun `late plays sync by insertion cursor and retain original date across retries`() = withLibrary {
        scan()
        val id = get<TrackPageResponse>("tracks").items.single().id
        val first = PlayEvent("first", id, 1704067200000L, "America/Los_Angeles", 12000)
        val batch = PlayBatchRequest(listOf(first, first), PlaySource.WEB)
        val saved = send(batch).body<PlayBatchResponse>().items
        assertEquals(saved.first(), saved.last())
        assertEquals("2023-12-31", saved.first().localDate)
        assertEquals(12000L, saved.first().listenedMs)
        val retry = first.copy(timeZone = "Asia/Shanghai", listenedMs = null)
        assertEquals(saved.first(), send(PlayBatchRequest(listOf(retry))).body<PlayBatchResponse>().items.single())
        val events = listOf(PlayEvent("late", id, 1000), PlayEvent("third", id, 2000, "UTC", 0))
        coroutineScope {
            List(2) { async { send(PlayBatchRequest(events)).body<PlayBatchResponse>() } }
                .map { it.await() }.let { assertEquals(it.first(), it.last()) }
        }
        val page = get<PlayHistoryPage>("plays/history?limit=1")
        assertTrue(page.hasMore)
        assertEquals(saved.first(), page.items.single())
        val late = get<PlayHistoryPage>("plays/history?after=${page.nextAfter}")
        assertFalse(late.hasMore)
        assertEquals(listOf("late", "third"), late.items.map { it.eventId })
        assertNull(late.items.first().localDate)
        assertNull(late.items.first().timeZone)
        assertNull(late.items.first().listenedMs)
        assertNull(late.items.first().source)
        assertEquals(0L, late.items.last().listenedMs)
        val stats = get<PlayedTrackPageResponse>("plays/recent/tracks").items.single()
        assertEquals(3, stats.playCount)
        assertEquals(first.playedAtMs, stats.lastPlayedAt)
    }

    @Test
    fun `account scoped event conflicts and invalid batches do not partially update counts`() = withLibrary {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single().id
        val event = PlayEvent("same", track, 1234)
        val batch = PlayBatchRequest(listOf(event), PlaySource.NATIVE)
        val device = "83e0123a-3914-4f28-b9b7-583022d1e47f"
        val other = client.post("/api/v1/auth/register") {
            contentType(ContentType.Application.Json)
            setBody(RegisterRequest("other", "StrongPass123!", deviceId = device))
        }.body<AuthResponse>()
        // A second tab replaced the shared cookies after playback started.
        val staleTab = client.post("/api/v1/plays/history") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody("""{"expectedUserId":"${other.user.id}","source":"WEB","events":[{"eventId":"stale","trackId":"$track","playedAtMs":1234}]}""")
        }
        assertEquals(HttpStatusCode.Forbidden, staleTab.status)
        assertEquals(device, send(batch, other.accessToken).body<PlayBatchResponse>().items.single().deviceId)
        assertTrue(get<PlayHistoryPage>("plays/history").items.isEmpty())
        assertEquals(HttpStatusCode.OK, send(batch).status)
        val new = event.copy(eventId = "new")
        suspend fun checkError(status: HttpStatusCode, invalid: PlayEvent) {
            assertEquals(status, send(PlayBatchRequest(listOf(new, invalid))).status)
        }
        checkError(HttpStatusCode.Conflict, event.copy(playedAtMs = 5678))
        checkError(HttpStatusCode.NotFound, event.copy(eventId = "missing", trackId = "missing"))
        checkError(HttpStatusCode.BadRequest, event.copy(timeZone = "Bad/Zone"))
        checkError(HttpStatusCode.BadRequest, event.copy(listenedMs = -1))
        assertEquals(1, get<PlayHistoryPage>("plays/history").items.size)
        assertEquals(1, get<PlayedTrackPageResponse>("plays/recent/tracks").items.single().playCount)
    }
}
