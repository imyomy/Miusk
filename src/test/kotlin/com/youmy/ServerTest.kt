package com.youmy

import com.youmy.common.ApiErrorResponse
import com.youmy.common.HealthResponse
import com.youmy.plugins.isClientDisconnect
import io.ktor.client.call.body
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.util.cio.ChannelWriteException
import io.ktor.utils.io.ClosedByteChannelException
import io.ktor.utils.io.ConnectionClosedException
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.*
import java.io.EOFException
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class ServerTest {

    @Test
    fun `root endpoint returns OK with default headers and request id`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            val response = client.get("/")

            assertEquals(HttpStatusCode.OK, response.status)
            assertEquals("nosniff", response.headers["X-Content-Type-Options"])
            assertNotNull(response.headers[HttpHeaders.XRequestId])
            assertFalse(response.headers[HttpHeaders.XRequestId].isNullOrBlank())
        }
    }

    @Test
    fun `root endpoint echoes custom X-Request-Id header`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            val customId = "custom-trace-001"
            val response = client.get("/") {
                header(HttpHeaders.XRequestId, customId)
            }

            assertEquals(HttpStatusCode.OK, response.status)
            assertEquals(customId, response.headers[HttpHeaders.XRequestId])
        }
    }

    @Test
    fun `health endpoint returns UP JSON response`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            val response = jsonClient().get("/health")
            assertEquals(HttpStatusCode.OK, response.status)

            val body = response.body<HealthResponse>()
            assertEquals("UP", body.status)
            assertEquals("miusk", body.service)
        }
    }

    @Test
    fun `server info endpoint exposes stable public service identity and native api versions`() =
        withTempDataDir { dataDir ->
            testMiuskApplication(
                dataDir = dataDir,
                overrides = mapOf("miusk.openApi.version" to "9.9.9"),
            ) {
                val response = jsonClient().get("/api/info")
                assertEquals(HttpStatusCode.OK, response.status)

                val raw = response.bodyAsText()
                assertFalse(raw.contains("9.9.9"))
                val body = Json.parseToJsonElement(raw).jsonObject
                assertEquals(setOf("service", "nativeApi"), body.keys)
                assertEquals("miusk", body.getValue("service").jsonPrimitive.content)
                val nativeApi = body.getValue("nativeApi").jsonObject
                assertEquals(setOf("supportedMajorVersions"), nativeApi.keys)
                assertEquals(
                    listOf(1),
                    nativeApi.getValue("supportedMajorVersions").jsonArray.map { it.jsonPrimitive.int },
                )
                assertFalse(raw.contains("accessToken"))
                assertFalse(raw.contains("jwt"))
            }
        }

    @Test
    fun `non-existent endpoint returns structured 404 JSON error`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            val response = jsonClient().get("/non-existent")
            assertEquals(HttpStatusCode.NotFound, response.status)

            val body = response.body<ApiErrorResponse>()
            assertEquals("NOT_FOUND", body.code)
            assertNotNull(body.requestId)
        }
    }

    @Test
    fun `client disconnect exception chains are distinguished from real streaming errors`() {
        val reset = IOException("Connection reset")
        assertTrue(ClosedByteChannelException(ChannelWriteException(exception = reset)).isClientDisconnect())
        assertTrue(ChannelWriteException(exception = reset).isClientDisconnect())
        assertTrue(CancellationException("cancelled", ConnectionClosedException()).isClientDisconnect())
        assertTrue(ClosedByteChannelException().isClientDisconnect())
        assertFalse(EOFException("Unexpected EOF while streaming").isClientDisconnect())
        assertFalse(ClosedByteChannelException(EOFException("Unexpected EOF")).isClientDisconnect())
        assertFalse(IllegalStateException("boom").isClientDisconnect())
    }

    @Test
    fun `openapi and swagger endpoints are enabled by default and include auth routes`() = withTempDataDir { dataDir ->
        testMiuskApplication(dataDir) {
            val openApiResponse = client.get("/openapi")
            assertEquals(HttpStatusCode.OK, openApiResponse.status)
            assertTrue(openApiResponse.contentType()?.match(ContentType.Application.Json) == true)
            val openApiBody = openApiResponse.bodyAsText()
            assertTrue(openApiBody.contains("\"Miusk API\""))
            assertTrue(openApiBody.contains("\"/health\""))
            assertTrue(openApiBody.contains("\"/api/info\""))
            assertTrue(openApiBody.contains("\"/api/v1/auth/status\""))
            assertTrue(openApiBody.contains("\"/api/v1/auth/register\""))
            assertTrue(openApiBody.contains("\"/api/v1/auth/login\""))
            assertTrue(openApiBody.contains("\"/api/v1/auth/me\""))
            assertTrue(openApiBody.contains("\"/api/v1/plays/history\""))
            val paths = Json.parseToJsonElement(openApiBody).jsonObject.getValue("paths").jsonObject
            val history = paths.getValue("/api/v1/plays/history").jsonObject.getValue("get").jsonObject
            val historyParams = history.getValue("parameters").jsonArray.map { it.jsonObject.getValue("name").jsonPrimitive.content }
            assertTrue(historyParams.containsAll(listOf("after", "limit")))
            val stream = paths.getValue("/api/v1/tracks/{id}/stream").jsonObject
            for (method in listOf("get", "head")) {
                val operation = stream.getValue(method).jsonObject
                val params = operation.getValue("parameters").jsonArray.map { it.jsonObject.getValue("name").jsonPrimitive.content }
                assertTrue(params.containsAll(listOf("format", "maxBitRate", "timeOffset", "verify")), params.toString())
                assertTrue("200" in operation.getValue("responses").jsonObject)
            }
            assertTrue(openApiBody.contains("\"/api/v1/admin/users\""))
            assertTrue(openApiBody.contains("securitySchemes"))

            assertEquals(HttpStatusCode.OK, client.get("/swagger").status)
        }
    }

    @Test
    fun `openapi and swagger endpoints return 404 when disabled`() = withTempDataDir { dataDir ->
        testMiuskApplication(
            dataDir = dataDir,
            overrides = mapOf("miusk.openApi.enabled" to "false"),
        ) {
            assertEquals(HttpStatusCode.NotFound, client.get("/openapi").status)
            assertEquals(HttpStatusCode.NotFound, client.get("/swagger").status)
        }
    }
}
