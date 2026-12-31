package com.youmy

import com.youmy.common.ApiErrorResponse
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.head
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.client.request.post
import io.ktor.client.request.put
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class WebStaticContentTest {
    private val indexHtml = "<!doctype html><div id=\"root\">SPA_INDEX</div>"
    private val appJs = "console.log('SPA_ASSET')"
    private val brBytes = byteArrayOf(1, 2, 3)
    private val gzipBytes = byteArrayOf(4, 5)

    private fun prepareDist(dataDir: Path): Path {
        val root = dataDir.resolve("web")
        Files.createDirectories(root.resolve("assets"))
        root.resolve("index.html").toFile().writeText(indexHtml)
        root.resolve("assets/app.js").toFile().writeText(appJs)
        root.resolve("assets/app.js.br").toFile().writeBytes(brBytes)
        root.resolve("assets/app.js.gz").toFile().writeBytes(gzipBytes)
        root.resolve("sw.js").toFile().writeText("self.addEventListener('fetch',()=>{})")
        root.resolve("manifest.webmanifest").toFile().writeText("{\"name\":\"Miusk\"}")
        root.resolve("offline.html").toFile().writeText("<!doctype html><p>offline</p>")
        root.resolve("favicon.svg").toFile().writeText("<svg xmlns=\"http://www.w3.org/2000/svg\"/>")
        root.resolve(".env").toFile().writeText("HIDDEN_SECRET")
        Files.createDirectories(root.resolve(".hidden"))
        root.resolve(".hidden/secret.txt").toFile().writeText("HIDDEN_DIR_SECRET")
        val outside = dataDir.resolve("secret.txt")
        outside.toFile().writeText("OUTSIDE_SECRET")
        Files.createSymbolicLink(root.resolve("link.txt"), outside)
        Files.createSymbolicLink(root.resolve("assets-link"), dataDir)
        Files.createSymbolicLink(root.resolve("assets/safe-link.js"), root.resolve("assets/app.js"))
        return root
    }

    private suspend fun assertJsonNotFound(response: HttpResponse) {
        assertEquals(HttpStatusCode.NotFound, response.status)
        assertNotHtml(response)
    }

    private suspend fun assertNotHtml(response: HttpResponse) {
        assertTrue(response.contentType()?.match(ContentType.Text.Html) != true, response.headers.toString())
        val text = response.bodyAsText()
        assertTrue(!text.contains("SPA_INDEX"), "response leaked SPA index HTML")
    }

    @Test
    fun `web hosting stays disabled by default and keeps API-only root`() = withTempDataDir { dataDir ->
        prepareDist(dataDir)
        testMiuskApplication(dataDir) {
            val root = client.get("/")
            assertEquals(HttpStatusCode.OK, root.status)
            assertEquals("Miusk Server", root.bodyAsText())
            assertNotHtml(client.get("/tracks"))
            assertNotHtml(client.get("/assets/app.js"))
            val missing = client.get("/tracks")
            assertEquals(HttpStatusCode.NotFound, missing.status)
        }
    }

    @Test
    fun `web hosting serves static assets and SPA routes safely without HTML fallback on API or missing files`() =
        withTempDataDir { dataDir ->
            val webRoot = prepareDist(dataDir)
            testMiuskApplication(
                dataDir,
                overrides = mapOf("miusk.paths.webDir" to webRoot.toString()),
            ) {
                val root = client.get("/")
                assertEquals(HttpStatusCode.OK, root.status)
                assertEquals(ContentType.Text.Html, root.contentType()?.withoutParameters())
                assertEquals(indexHtml, root.bodyAsText())
                assertEquals("no-cache", root.headers[HttpHeaders.CacheControl])
                val rootEtag = root.headers[HttpHeaders.ETag]
                assertTrue(!rootEtag.isNullOrBlank(), "index.html must include ETag for no-cache revalidation")
                assertTrue(!root.headers[HttpHeaders.LastModified].isNullOrBlank())

                val notModified = client.get("/") {
                    header(HttpHeaders.IfNoneMatch, rootEtag)
                }
                assertEquals(HttpStatusCode.NotModified, notModified.status)
                assertEquals("", notModified.bodyAsText())

                val headRoot = client.head("/")
                assertEquals(HttpStatusCode.OK, headRoot.status)
                assertEquals(ContentType.Text.Html, headRoot.contentType()?.withoutParameters())
                assertEquals(rootEtag, headRoot.headers[HttpHeaders.ETag])
                assertEquals("", headRoot.bodyAsText())

                val headAsset = client.head("/assets/app.js")
                assertEquals(HttpStatusCode.OK, headAsset.status)
                assertEquals(ContentType.parse("text/javascript"), headAsset.contentType()?.withoutParameters())
                assertEquals("", headAsset.bodyAsText())

                val deep = client.get("/albums/deep-link")
                assertEquals(HttpStatusCode.OK, deep.status)
                assertEquals(ContentType.Text.Html, deep.contentType()?.withoutParameters())
                assertEquals(indexHtml, deep.bodyAsText())
                assertEquals("no-cache", deep.headers[HttpHeaders.CacheControl])

                val asset = client.get("/assets/app.js")
                assertEquals(HttpStatusCode.OK, asset.status)
                assertEquals(ContentType.parse("text/javascript"), asset.contentType()?.withoutParameters())
                assertEquals(appJs, asset.bodyAsText())
                assertEquals(
                    "public, max-age=31536000, immutable",
                    asset.headers[HttpHeaders.CacheControl],
                )
                assertTrue(asset.headers[HttpHeaders.Vary]?.contains("Accept-Encoding") == true)

                val br = client.get("/assets/app.js") {
                    header(HttpHeaders.AcceptEncoding, "br, gzip")
                }
                assertEquals("br", br.headers[HttpHeaders.ContentEncoding])
                assertTrue(br.body<ByteArray>().contentEquals(brBytes))

                val gzip = client.get("/assets/app.js") {
                    header(HttpHeaders.AcceptEncoding, "gzip")
                }
                assertEquals("gzip", gzip.headers[HttpHeaders.ContentEncoding])
                assertTrue(gzip.body<ByteArray>().contentEquals(gzipBytes))

                val identity = client.get("/assets/app.js") {
                    header(HttpHeaders.AcceptEncoding, "identity")
                }
                assertEquals(null, identity.headers[HttpHeaders.ContentEncoding])
                assertEquals(appJs, identity.bodyAsText())

                val sw = client.get("/sw.js")
                assertEquals(ContentType.parse("text/javascript"), sw.contentType()?.withoutParameters())
                assertEquals("no-cache", sw.headers[HttpHeaders.CacheControl])

                val manifest = client.get("/manifest.webmanifest")
                assertEquals(
                    ContentType.parse("application/manifest+json"),
                    manifest.contentType()?.withoutParameters(),
                )
                assertEquals("no-cache", manifest.headers[HttpHeaders.CacheControl])

                val offline = client.get("/offline.html")
                assertEquals(ContentType.Text.Html, offline.contentType()?.withoutParameters())
                assertEquals("no-cache", offline.headers[HttpHeaders.CacheControl])

                val icon = client.get("/favicon.svg")
                assertEquals(ContentType.parse("image/svg+xml"), icon.contentType()?.withoutParameters())
                assertEquals("public, max-age=3600", icon.headers[HttpHeaders.CacheControl])

                // Reserved API/protocol/health/OpenAPI paths never fall back to SPA HTML.
                val health = client.get("/health")
                assertEquals(HttpStatusCode.OK, health.status)
                assertNotHtml(health)
                assertEquals(ContentType.Application.Json, health.contentType()?.withoutParameters())
                val info = client.get("/api/info")
                assertEquals(HttpStatusCode.OK, info.status)
                assertEquals("miusk", Json.parseToJsonElement(info.bodyAsText()).jsonObject.getValue("service").jsonPrimitive.content)
                assertJsonNotFound(client.get("/api/unknown"))
                assertJsonNotFound(client.get("/api"))
                assertNotHtml(client.get("/rest/unknown"))
                assertNotHtml(client.get("/health/extra"))
                assertNotHtml(client.get("/healthz"))
                val openApi = client.get("/openapi")
                assertEquals(HttpStatusCode.OK, openApi.status)
                assertEquals(ContentType.Application.Json, openApi.contentType()?.withoutParameters())
                assertJsonNotFound(client.get("/openapi/extra"))
                assertNotHtml(client.get("/swagger/extra"))

                // Missing static resources are 404, never index.html.
                for (path in listOf("/assets/missing.js", "/missing.css", "/favicon-missing.png", "/assets")) {
                    val response = client.get(path)
                    assertJsonNotFound(response)
                    val error = jsonClient().get(path).body<ApiErrorResponse>()
                    assertEquals("NOT_FOUND", error.code)
                }

                // Non-GET/HEAD requests never return SPA HTML.
                for (response in listOf(
                    client.post("/tracks"),
                    client.put("/assets/app.js"),
                )) {
                    assertEquals(HttpStatusCode.NotFound, response.status)
                    assertNotHtml(response)
                }

                // Hidden files, traversal and symlinks never expose files outside the dist.
                for (path in listOf(
                    "/.env",
                    "/.hidden/secret.txt",
                    "/link.txt",
                    "/assets-link/secret.txt",
                    "/assets/safe-link.js",
                )) {
                    val response = client.get(path)
                    assertEquals(HttpStatusCode.NotFound, response.status, path)
                    val text = response.bodyAsText()
                    assertTrue(!text.contains("HIDDEN_SECRET"))
                    assertTrue(!text.contains("HIDDEN_DIR_SECRET"))
                    assertTrue(!text.contains("OUTSIDE_SECRET"))
                    assertTrue(!text.contains("SPA_INDEX"))
                }
                for (path in listOf(
                    "/assets/..%2F..%2Fsecret.txt",
                    "/%2e%2e/secret.txt",
                    "/assets/%2e%2e/%2e%2e/secret.txt",
                )) {
                    val response = client.get(path)
                    assertTrue(
                        response.status == HttpStatusCode.BadRequest ||
                            response.status == HttpStatusCode.NotFound,
                        "$path: ${response.status}",
                    )
                    val text = response.bodyAsText()
                    assertTrue(!text.contains("OUTSIDE_SECRET"))
                    assertTrue(!text.contains("SPA_INDEX"))
                }
            }
        }
}
