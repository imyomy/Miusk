package com.youmy

import com.youmy.auth.AdminUpdateUserRequest
import com.youmy.auth.AuthResponse
import com.youmy.auth.RegisterRequest
import com.youmy.common.ApiErrorResponse
import com.youmy.library.LibraryListResponse
import com.youmy.library.PlaybackTicketResponse
import com.youmy.library.PlaybackTicketStore
import com.youmy.library.ScanJobDetailResponse
import com.youmy.library.ScanJobResponse
import com.youmy.library.TrackPageResponse
import com.youmy.plugins.redactSensitivePath
import io.ktor.client.call.body
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.get
import io.ktor.client.request.head
import io.ktor.client.request.header
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import kotlinx.coroutines.delay
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PlaybackTicketTest {
    @Test
    fun `ticket store enforces ttl and bounded eviction`() {
        var now = 1_000L
        val store = PlaybackTicketStore(ttlMs = 500L, maxEntries = 2, now = { now })
        val first = store.issue("track-1", "user-1", "session-1")
        assertTrue(first.ticket.matches(Regex("[A-Za-z0-9_-]+")))
        assertEquals(1_500L, first.expiresAt)
        assertEquals("track-1", store.resolve(first.ticket)?.trackId)
        assertNotEquals(first.ticket, store.issue("track-1", "user-1", "session-1").ticket)

        now = 1_499L
        assertNotNull(store.resolve(first.ticket))
        now = 1_500L
        assertNull(store.resolve(first.ticket))
        assertNull(store.resolve(""))
        assertNull(store.resolve("missing"))

        // At most two unexpired tickets remain; the oldest is evicted.
        val a = store.issue("a", "u", "s")
        val b = store.issue("b", "u", "s")
        val c = store.issue("c", "u", "s")
        assertNull(store.resolve(a.ticket))
        assertNotNull(store.resolve(b.ticket))
        assertNotNull(store.resolve(c.ticket))
        assertEquals(2, listOf(a, b, c).count { store.resolve(it.ticket) != null })
    }

    @Test
    fun `playback ticket logging path is redacted`() {
        assertEquals("/api/v1/playback/<redacted>", redactSensitivePath("/api/v1/playback/secret-ticket"))
        assertEquals("/api/v1/tracks/1/stream", redactSensitivePath("/api/v1/tracks/1/stream"))
        assertFalse(redactSensitivePath("/api/v1/playback/abc").contains("abc"))
    }

    @Test
    fun `playback tickets serve original ranges and follow logout and account state`() = withTempDataDir { tempDir ->
        val musicDir = Files.createDirectories(tempDir.resolve("music"))
        val wavBytes = buildTestWav("Ticket Song", "Ticket Artist", "Ticket Album", "2024", "Pop")
        Files.write(musicDir.resolve("ticket.wav"), wavBytes)
        Files.write(musicDir.resolve("cover.png"), buildTestPng(128, 128))

        testMiuskApplication(
            dataDir = tempDir.resolve("data"),
            overrides = mapOf(
                "miusk.paths.musicDir" to musicDir.toAbsolutePath().toString(),
                "miusk.paths.cacheDir" to tempDir.resolve("cache").toAbsolutePath().toString(),
                "miusk.transcode.ffmpegPath" to tempDir.resolve("no-ffmpeg").toString(),
            ),
        ) {
            val client = jsonClient()
            val admin = client.post("/api/v1/auth/register") {
                contentType(ContentType.Application.Json)
                setBody(RegisterRequest("admin", "StrongPass123!"))
            }.body<AuthResponse>()
            val listener = client.post("/api/v1/auth/register") {
                contentType(ContentType.Application.Json)
                setBody(RegisterRequest("listener", "StrongPass123!"))
            }.body<AuthResponse>()

            val libraries = client.get("/api/v1/libraries") {
                bearerAuth(admin.accessToken)
            }.body<LibraryListResponse>()
            val libId = libraries.libraries.single().id
            val job = client.post("/api/v1/libraries/$libId/scan") {
                bearerAuth(admin.accessToken)
                contentType(ContentType.Application.Json)
                setBody(com.youmy.library.TriggerScanRequest())
            }.body<ScanJobResponse>()
            var detail = client.get("/api/v1/libraries/scans/${job.id}") {
                bearerAuth(admin.accessToken)
            }.body<ScanJobDetailResponse>()
            repeat(100) {
                if (detail.job.finishedAt == null) {
                    delay(20)
                    detail = client.get("/api/v1/libraries/scans/${job.id}") {
                        bearerAuth(admin.accessToken)
                    }.body<ScanJobDetailResponse>()
                }
            }
            assertEquals("COMPLETED", detail.job.status.name)

            val track = client.get("/api/v1/tracks") {
                bearerAuth(listener.accessToken)
            }.body<TrackPageResponse>().items.single()
            assertNotNull(track.artworkId)

            // Ordinary authenticated audio keeps its existing cache policy.
            val normalGet = client.get("/api/v1/tracks/${track.id}/stream") {
                bearerAuth(admin.accessToken)
            }
            assertEquals(HttpStatusCode.OK, normalGet.status)
            assertEquals(listOf("private, max-age=3600"), normalGet.headers.getAll(HttpHeaders.CacheControl))
            assertEquals(wavBytes.size, normalGet.readRawBytes().size)
            val normalHead = client.head("/api/v1/tracks/${track.id}/stream") {
                bearerAuth(admin.accessToken)
            }
            assertEquals(HttpStatusCode.OK, normalHead.status)
            assertEquals(listOf("private, max-age=3600"), normalHead.headers.getAll(HttpHeaders.CacheControl))

            // Issuing requires authentication and LIBRARY_READ.
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.post("/api/v1/tracks/${track.id}/playback-ticket").status,
            )
            val issuedRes = client.post("/api/v1/tracks/${track.id}/playback-ticket") {
                bearerAuth(listener.accessToken)
            }
            assertEquals(HttpStatusCode.Created, issuedRes.status)
            assertEquals(listOf("private, no-store"), issuedRes.headers.getAll(HttpHeaders.CacheControl))
            val issued = issuedRes.body<PlaybackTicketResponse>()
            assertTrue(issued.ticket.matches(Regex("[A-Za-z0-9_-]+")))
            assertTrue(issued.expiresAt > System.currentTimeMillis())
            val rawIssued = issuedRes.bodyAsText()
            assertFalse(rawIssued.contains(listener.accessToken))

            val playbackUrl = "/api/v1/playback/${issued.ticket}"
            val full = client.get(playbackUrl)
            assertEquals(HttpStatusCode.OK, full.status)
            assertEquals(listOf("private, no-store"), full.headers.getAll(HttpHeaders.CacheControl))
            assertEquals(wavBytes.size, full.readRawBytes().size)
            // Query parameters cannot opt into transcoding or verification.
            val partial = client.get("$playbackUrl?format=mp3&maxBitRate=8&timeOffset=1&verify=sha256") {
                header(HttpHeaders.Range, "bytes=0-15")
            }
            assertEquals(HttpStatusCode.PartialContent, partial.status)
            assertEquals(listOf("private, no-store"), partial.headers.getAll(HttpHeaders.CacheControl))
            assertEquals("original", partial.headers["X-Miusk-Delivery"])
            assertEquals("bytes 0-15/${wavBytes.size}", partial.headers[HttpHeaders.ContentRange])
            assertNull(partial.headers["X-Miusk-Source-SHA256"])
            assertEquals("RIFF", String(partial.readRawBytes(), 0, 4, Charsets.US_ASCII))

            val head = client.head("$playbackUrl?format=mp3")
            assertEquals(HttpStatusCode.OK, head.status)
            assertEquals(listOf("private, no-store"), head.headers.getAll(HttpHeaders.CacheControl))
            assertEquals("original", head.headers["X-Miusk-Delivery"])
            assertEquals("bytes", head.headers[HttpHeaders.AcceptRanges])
            assertEquals(wavBytes.size.toString(), head.headers[HttpHeaders.ContentLength])

            val unsatisfiable = client.get(playbackUrl) {
                header(HttpHeaders.Range, "bytes=999999-")
            }
            assertEquals(HttpStatusCode.RequestedRangeNotSatisfiable, unsatisfiable.status)
            assertEquals(listOf("private, no-store"), unsatisfiable.headers.getAll(HttpHeaders.CacheControl))

            // A ticket is not a bearer token and cannot authorize other endpoints.
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.get("/api/v1/auth/me") { bearerAuth(issued.ticket) }.status,
            )
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.get("/api/v1/library/stats") { bearerAuth(issued.ticket) }.status,
            )
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.get("/api/v1/playback/not-a-real-ticket").status,
            )

            // Logout revokes the bound session; every later range/HEAD request fails.
            assertEquals(
                HttpStatusCode.OK,
                client.post("/api/v1/auth/logout") { bearerAuth(listener.accessToken) }.status,
            )
            val afterLogout = client.get(playbackUrl) {
                header(HttpHeaders.Range, "bytes=0-3")
            }
            assertEquals(HttpStatusCode.Unauthorized, afterLogout.status)
            assertEquals("PLAYBACK_TICKET_INVALID", afterLogout.body<ApiErrorResponse>().code)
            assertEquals(HttpStatusCode.Unauthorized, client.head(playbackUrl).status)

            // A disabled account also invalidates its tickets.
            val second = client.post("/api/v1/auth/register") {
                contentType(ContentType.Application.Json)
                setBody(RegisterRequest("listener2", "StrongPass123!"))
            }.body<AuthResponse>()
            val secondTicket = client.post("/api/v1/tracks/${track.id}/playback-ticket") {
                bearerAuth(second.accessToken)
            }.body<PlaybackTicketResponse>()
            val disable = client.patch("/api/v1/admin/users/${second.user.id}") {
                bearerAuth(admin.accessToken)
                contentType(ContentType.Application.Json)
                setBody(AdminUpdateUserRequest(isActive = false))
            }
            assertEquals(HttpStatusCode.OK, disable.status)
            val disabledRes = client.get("/api/v1/playback/${secondTicket.ticket}")
            assertEquals(HttpStatusCode.Unauthorized, disabledRes.status)
            assertEquals("PLAYBACK_TICKET_INVALID", disabledRes.body<ApiErrorResponse>().code)

            // Artwork still supports authenticated GET/HEAD with ETag and 304.
            val artworkRes = client.get("/api/v1/artworks/${track.artworkId}?size=128") {
                bearerAuth(admin.accessToken)
            }
            assertEquals(HttpStatusCode.OK, artworkRes.status)
            val etag = assertNotNull(artworkRes.headers[HttpHeaders.ETag])
            assertTrue(artworkRes.readRawBytes().isNotEmpty())
            val notModified = client.head("/api/v1/artworks/${track.artworkId}?size=128") {
                bearerAuth(admin.accessToken)
                header(HttpHeaders.IfNoneMatch, etag)
            }
            assertEquals(HttpStatusCode.NotModified, notModified.status)
            assertEquals(etag, notModified.headers[HttpHeaders.ETag])

            // Unauthenticated direct media endpoints remain protected.
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.get("/api/v1/tracks/${track.id}/stream").status,
            )
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.head("/api/v1/artworks/${track.artworkId}").status,
            )
            assertEquals(
                HttpStatusCode.Unauthorized,
                client.get("/api/v1/libraries/scans/events").status,
            )
        }
    }

    private fun buildTestPng(width: Int, height: Int): ByteArray {
        val img = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        val g = img.createGraphics()
        try {
            g.color = Color(42, 118, 210)
            g.fillRect(0, 0, width, height)
        } finally {
            g.dispose()
        }
        return ByteArrayOutputStream().also { out -> ImageIO.write(img, "png", out) }.toByteArray()
    }
}
