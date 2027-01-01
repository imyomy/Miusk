package page.yomy

import page.yomy.auth.CreateApiKeyRequest
import page.yomy.auth.CreatedApiKeyResponse
import page.yomy.library.TrackPageResponse
import io.ktor.client.call.body
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.head
import io.ktor.client.request.post
import io.ktor.client.request.prepareGet
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsChannel
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.utils.io.readUTF8Line
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.util.Random
import java.util.zip.GZIPInputStream
import javax.imageio.ImageIO
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CompressionTest {
    private val gzip = "gzip"

    @Test
    fun `openapi is gzipped only when accepted and carries a single Vary header`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            val plain = client.get("/openapi")
            assertEquals(HttpStatusCode.OK, plain.status)
            assertNull(plain.headers[HttpHeaders.ContentEncoding])
            assertEquals(listOf("Accept-Encoding"), vary(plain))
            val plainText = plain.bodyAsText()
            assertTrue(plainText.length > 1024, "openapi spec should exceed the compression threshold")

            val compressed = client.get("/openapi") { header(HttpHeaders.AcceptEncoding, gzip) }
            assertEquals(HttpStatusCode.OK, compressed.status)
            assertEquals(gzip, compressed.headers[HttpHeaders.ContentEncoding])
            assertEquals(listOf("Accept-Encoding"), vary(compressed))
            assertEquals(ContentType.Application.Json, compressed.contentType()?.withoutParameters())

            val raw = compressed.readRawBytes()
            val text = gunzip(raw)
            assertEquals(plainText, text)
            val doc = Json.parseToJsonElement(text).jsonObject
            assertTrue("openapi" in doc)
            assertTrue("paths" in doc)
        }
    }

    @Test
    fun `small responses are never compressed`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            for (path in listOf("/health", "/api/info")) {
                val plain = client.get(path)
                val compressed = client.get(path) { header(HttpHeaders.AcceptEncoding, gzip) }
                assertEquals(HttpStatusCode.OK, compressed.status, path)
                assertNull(compressed.headers[HttpHeaders.ContentEncoding], path)
                assertTrue(plain.readRawBytes().size < 1024, "$path should stay below the compression threshold")
                assertContentEquals(plain.readRawBytes(), compressed.readRawBytes(), path)
            }
        }
    }

    @Test
    fun `native api json over 1kb is gzipped and decompresses identically`() = withLibrary {
        addTracks(5)
        scan()
        val plain = client.get("/api/v1/tracks") { header(HttpHeaders.Authorization, "Bearer $token") }
        assertNull(plain.headers[HttpHeaders.ContentEncoding])
        val plainText = plain.bodyAsText()
        assertTrue(plainText.length > 1024, "tracks page should exceed the compression threshold")

        val compressed = client.get("/api/v1/tracks") {
            header(HttpHeaders.Authorization, "Bearer $token")
            header(HttpHeaders.AcceptEncoding, gzip)
        }
        assertEquals(gzip, compressed.headers[HttpHeaders.ContentEncoding])
        assertEquals(listOf("Accept-Encoding"), vary(compressed))
        val text = gunzip(compressed.readRawBytes())
        assertEquals(plainText, text)
        assertEquals(6L, Json.decodeFromString<TrackPageResponse>(text).total)
    }

    @Test
    fun `subsonic xml and json over 1kb are gzipped and decompress identically`() = withLibrary {
        addTracks(5)
        scan()
        val apiKey = client.post("/api/v1/auth/api-keys") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(CreateApiKeyRequest(name = "compression-client"))
        }.body<CreatedApiKeyResponse>().rawKey
        val query = "apiKey=$apiKey&type=alphabeticalByName&size=20"

        for ((suffix, contentType) in listOf("" to ContentType.Application.Xml, "&f=json" to ContentType.Application.Json)) {
            val plain = client.get("/rest/getAlbumList2?$query$suffix")
            assertNull(plain.headers[HttpHeaders.ContentEncoding])
            val plainText = plain.bodyAsText()
            assertTrue(plainText.length > 1024, "subsonic response should exceed the compression threshold")

            val compressed = client.get("/rest/getAlbumList2?$query$suffix") { header(HttpHeaders.AcceptEncoding, gzip) }
            assertEquals(HttpStatusCode.OK, compressed.status)
            assertEquals(contentType, compressed.contentType()?.withoutParameters())
            assertEquals(gzip, compressed.headers[HttpHeaders.ContentEncoding])
            val text = gunzip(compressed.readRawBytes())
            assertEquals(plainText, text)
            assertTrue(text.startsWith(if (suffix.isEmpty()) "<?xml" else "{"))
        }
    }

    @Test
    fun `sse scan events stay uncompressed and deliver the snapshot immediately`() = withLibrary {
        withTimeout(5000) {
            client.prepareGet("/api/v1/libraries/scans/events") {
                header(HttpHeaders.Authorization, "Bearer $token")
                header(HttpHeaders.AcceptEncoding, gzip)
            }.execute { response ->
                assertEquals(HttpStatusCode.OK, response.status)
                assertNull(response.headers[HttpHeaders.ContentEncoding])
                assertEquals(ContentType.Text.EventStream, response.contentType()?.withoutParameters())
                assertEquals(emptyList(), vary(response))
                val channel = response.bodyAsChannel()
                var event: String? = null
                while (true) {
                    val line = channel.readUTF8Line() ?: break
                    when {
                        line.startsWith("event: ") -> event = line.removePrefix("event: ")
                        line.startsWith("data: ") && event == "snapshot" -> {
                            Json.parseToJsonElement(line.removePrefix("data: "))
                            return@execute
                        }
                    }
                }
                error("snapshot event was not received")
            }
        }
    }

    @Test
    fun `audio streams and range requests keep their original bytes`() = withLibrary {
        scan()
        val wav = Files.readAllBytes(music.resolve("one.wav"))
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "/api/v1/tracks/${track.id}/stream"

        val full = client.get(path) {
            header(HttpHeaders.Authorization, "Bearer $token")
            header(HttpHeaders.AcceptEncoding, gzip)
        }
        assertEquals(HttpStatusCode.OK, full.status)
        assertNull(full.headers[HttpHeaders.ContentEncoding])
        assertEquals("bytes", full.headers[HttpHeaders.AcceptRanges])
        assertEquals(emptyList(), vary(full))
        assertContentEquals(wav, full.readRawBytes())

        val range = client.get(path) {
            header(HttpHeaders.Authorization, "Bearer $token")
            header(HttpHeaders.AcceptEncoding, gzip)
            header(HttpHeaders.Range, "bytes=0-63")
        }
        assertEquals(HttpStatusCode.PartialContent, range.status)
        assertNull(range.headers[HttpHeaders.ContentEncoding])
        assertEquals("bytes 0-63/${wav.size}", range.headers[HttpHeaders.ContentRange])
        assertEquals(emptyList(), vary(range))
        assertContentEquals(wav.copyOfRange(0, 64), range.readRawBytes())
    }

    @Test
    fun `artwork images stay uncompressed for native and subsonic endpoints`() = withLibrary {
        val png = buildPng(64, 64)
        assertTrue(png.size > 1024, "cover should exceed the compression threshold")
        Files.write(music.resolve("cover.png"), png)
        scan()
        val artworkId = assertNotNull(get<TrackPageResponse>("tracks").items.single().artworkId)
        val apiKey = client.post("/api/v1/auth/api-keys") {
            bearerAuth(token)
            contentType(ContentType.Application.Json)
            setBody(CreateApiKeyRequest(name = "cover-client"))
        }.body<CreatedApiKeyResponse>().rawKey

        val native = client.get("/api/v1/artworks/$artworkId") {
            header(HttpHeaders.Authorization, "Bearer $token")
            header(HttpHeaders.AcceptEncoding, gzip)
        }
        val subsonic = client.get("/rest/getCoverArt?apiKey=$apiKey&id=$artworkId") { header(HttpHeaders.AcceptEncoding, gzip) }
        for ((endpoint, response) in listOf("native" to native, "subsonic" to subsonic)) {
            assertEquals(HttpStatusCode.OK, response.status, endpoint)
            assertNull(response.headers[HttpHeaders.ContentEncoding], endpoint)
            assertEquals("image/png", response.headers[HttpHeaders.ContentType], endpoint)
            assertEquals(emptyList(), vary(response), endpoint)
            assertContentEquals(png, response.readRawBytes(), endpoint)
        }
    }

    @Test
    fun `static assets only use precompressed sidecars and never fall back to dynamic gzip`() =
        withTempDataDir { tempDir ->
            val webRoot = Files.createDirectories(tempDir.resolve("web"))
            // 原始文件与侧车都必须超过 minimumSize(1024)，否则未被动态压缩也无法证明压缩已被抑制。
            val bigJs = ("export const value = \"" + "x".repeat(4096) + "\";\n").toByteArray()
            val gzBytes = ByteArray(2048) { (it % 251).toByte() }
            val brBytes = ByteArray(2048) { ((it * 7) % 251).toByte() }
            val png = ByteArray(4096) { ((it * 13) % 251).toByte() }
            webRoot.resolve("index.html").toFile().writeText("<!doctype html><div id=\"root\"></div>")
            webRoot.resolve("assets").toFile().mkdirs()
            webRoot.resolve("assets/app.js").toFile().writeBytes(bigJs)
            webRoot.resolve("assets/app.js.gz").toFile().writeBytes(gzBytes)
            webRoot.resolve("assets/app.js.br").toFile().writeBytes(brBytes)
            webRoot.resolve("assets/big.js").toFile().writeBytes(bigJs)
            webRoot.resolve("assets/logo.png").toFile().writeBytes(png)

            testMiuskApplication(
                tempDir.resolve("data"),
                overrides = mapOf("miusk.paths.webDir" to webRoot.toString()),
            ) {
                // 有侧车：按 Accept-Encoding 协商；identity 优先或与 identity 同权重时返回原始文件，且不被动态压缩。
                for ((accept, encoding, bytes) in listOf(
                    Triple("gzip", "gzip", gzBytes),
                    Triple("br, gzip", "br", brBytes),
                    Triple("gzip;q=0.5, identity", null, bigJs),
                    Triple("gzip, identity", null, bigJs),
                )) {
                    val response = client.get("/assets/app.js") { header(HttpHeaders.AcceptEncoding, accept) }
                    assertEquals(HttpStatusCode.OK, response.status, accept)
                    assertEquals(encoding, response.headers[HttpHeaders.ContentEncoding], accept)
                    assertEquals(listOf("Accept-Encoding"), vary(response), accept)
                    assertContentEquals(bytes, response.readRawBytes(), accept)

                    val notModified = client.get("/assets/app.js") {
                        header(HttpHeaders.AcceptEncoding, accept)
                        header(HttpHeaders.IfNoneMatch, response.headers[HttpHeaders.ETag])
                    }
                    assertEquals(HttpStatusCode.NotModified, notModified.status, accept)
                    assertEquals(listOf("Accept-Encoding"), vary(notModified), accept)

                    val head = client.head("/assets/app.js") { header(HttpHeaders.AcceptEncoding, accept) }
                    assertEquals(HttpStatusCode.OK, head.status, accept)
                    assertEquals(encoding, head.headers[HttpHeaders.ContentEncoding], accept)
                    assertEquals(bytes.size.toString(), head.headers[HttpHeaders.ContentLength], accept)
                    assertEquals(listOf("Accept-Encoding"), vary(head), accept)
                }

                // 无侧车：无论是否接受 gzip 都原样返回，可压缩类型仍带 Vary。
                for (accept in listOf(null, gzip, "br")) {
                    val response = client.get("/assets/big.js") {
                        accept?.let { header(HttpHeaders.AcceptEncoding, it) }
                    }
                    assertEquals(HttpStatusCode.OK, response.status)
                    assertNull(response.headers[HttpHeaders.ContentEncoding], accept)
                    assertContentEquals(bigJs, response.readRawBytes(), accept)
                    assertEquals(listOf("Accept-Encoding"), vary(response), accept)
                }

                val range = client.get("/assets/big.js") {
                    header(HttpHeaders.AcceptEncoding, gzip)
                    header(HttpHeaders.Range, "bytes=0-15")
                }
                assertEquals(HttpStatusCode.PartialContent, range.status)
                assertNull(range.headers[HttpHeaders.ContentEncoding])
                assertContentEquals(bigJs.copyOfRange(0, 16), range.readRawBytes())

                val head = client.head("/assets/big.js") { header(HttpHeaders.AcceptEncoding, gzip) }
                assertEquals(HttpStatusCode.OK, head.status)
                assertNull(head.headers[HttpHeaders.ContentEncoding])
                assertEquals(bigJs.size.toString(), head.headers[HttpHeaders.ContentLength])
                assertEquals(listOf("Accept-Encoding"), vary(head))

                val notModified = client.get("/assets/big.js") {
                    header(HttpHeaders.AcceptEncoding, gzip)
                    header(HttpHeaders.IfNoneMatch, head.headers[HttpHeaders.ETag])
                }
                assertEquals(HttpStatusCode.NotModified, notModified.status)
                assertEquals(listOf("Accept-Encoding"), vary(notModified))

                // 不可压缩类型既不压缩也不带 Vary。
                val image = client.get("/assets/logo.png") { header(HttpHeaders.AcceptEncoding, gzip) }
                assertEquals(HttpStatusCode.OK, image.status)
                assertNull(image.headers[HttpHeaders.ContentEncoding])
                assertEquals(emptyList(), vary(image))
                assertContentEquals(png, image.readRawBytes())
                val notModifiedImage = client.get("/assets/logo.png") {
                    header(HttpHeaders.IfNoneMatch, image.headers[HttpHeaders.ETag])
                }
                assertEquals(HttpStatusCode.NotModified, notModifiedImage.status)
                assertEquals(emptyList(), vary(notModifiedImage))
            }
        }

    private fun vary(response: HttpResponse): List<String> =
        response.headers.entries()
            .filter { it.key.equals(HttpHeaders.Vary, ignoreCase = true) }
            .flatMap { it.value }
            .flatMap { it.split(',') }
            .map { it.trim() }
            .filter(String::isNotEmpty)

    private fun gunzip(bytes: ByteArray): String =
        GZIPInputStream(ByteArrayInputStream(bytes)).bufferedReader().use { it.readText() }

    private fun LibraryFixture.addTracks(count: Int) {
        repeat(count) { index ->
            Files.write(
                music.resolve("extra-$index.wav"),
                buildTestWav("Extra song $index", "Artist $index", "Album $index", "2021", "Pop"),
            )
        }
    }

    private fun buildPng(width: Int, height: Int): ByteArray {
        val random = Random(42)
        val image = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        for (x in 0 until width) {
            for (y in 0 until height) {
                image.setRGB(x, y, random.nextInt(0x1000000))
            }
        }
        return ByteArrayOutputStream().also { assertTrue(ImageIO.write(image, "png", it)) }.toByteArray()
    }
}
