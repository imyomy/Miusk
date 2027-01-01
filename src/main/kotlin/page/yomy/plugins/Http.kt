package page.yomy.plugins

import page.yomy.config.AppConfig
import page.yomy.media.DELIVERY
import page.yomy.media.OUTPUT_RATE
import page.yomy.media.SOURCE_HASH
import io.ktor.http.HttpHeaders
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.server.application.Application
import io.ktor.server.application.createApplicationPlugin
import io.ktor.server.application.hooks.ResponseBodyReadyForSend
import io.ktor.server.application.install
import io.ktor.server.plugins.compression.Compression
import io.ktor.server.plugins.compression.CompressionConfig
import io.ktor.server.plugins.compression.gzip
import io.ktor.server.plugins.compression.matchContentType
import io.ktor.server.plugins.compression.minimumSize
import io.ktor.server.plugins.cors.routing.CORS
import io.ktor.server.plugins.defaultheaders.DefaultHeaders
import io.ktor.server.plugins.partialcontent.PartialContent
import io.ktor.server.response.header
import io.ktor.server.sse.SSE

// 严格白名单而非 Text.Any：text/event-stream、音频、图片等绝不进入压缩。
private val COMPRESSIBLE_CONTENT_TYPES = listOf(
    ContentType.Application.Json,
    ContentType.Application.Xml,
    ContentType.Text.Html,
    ContentType.Text.CSS,
    ContentType.Text.JavaScript,
    ContentType.Application.JavaScript,
    ContentType.Text.Plain,
    ContentType.Text.Xml,
    ContentType.Image.SVG,
    ContentType.parse("application/manifest+json"),
)

internal fun ContentType?.isCompressible(): Boolean =
    this != null && COMPRESSIBLE_CONTENT_TYPES.any { match(it) }

private fun List<String>.acceptsEncodingVary(): Boolean =
    any { value -> value.split(',').any { it.trim().equals(HttpHeaders.AcceptEncoding, ignoreCase = true) } }

fun Application.configureHttp(config: AppConfig) {
    install(CORS) {
        allowMethod(HttpMethod.Options)
        allowMethod(HttpMethod.Get)
        allowMethod(HttpMethod.Post)
        allowMethod(HttpMethod.Put)
        allowMethod(HttpMethod.Delete)
        allowMethod(HttpMethod.Patch)
        allowMethod(HttpMethod.Head)

        allowHeader(HttpHeaders.Authorization)
        allowHeader(HttpHeaders.ContentType)
        allowHeader(HttpHeaders.Accept)
        allowHeader(HttpHeaders.Range)
        allowHeader(HttpHeaders.IfNoneMatch)
        allowHeader(HttpHeaders.IfRange)
        allowHeader(HttpHeaders.XRequestId)

        exposeHeader(HttpHeaders.ContentLength)
        exposeHeader(HttpHeaders.ContentRange)
        exposeHeader(HttpHeaders.AcceptRanges)
        exposeHeader(HttpHeaders.ETag)
        exposeHeader(HttpHeaders.CacheControl)
        exposeHeader(HttpHeaders.XRequestId)
        exposeHeader(DELIVERY)
        exposeHeader(OUTPUT_RATE)
        exposeHeader(SOURCE_HASH)

        val hosts = config.cors.allowedHosts
        if (hosts.isEmpty() || hosts.contains("*")) {
            anyHost()
        } else {
            hosts.forEach { rawHost ->
                when {
                    rawHost.startsWith("http://", ignoreCase = true) -> {
                        allowHost(rawHost.removePrefix("http://"), schemes = listOf("http"))
                    }
                    rawHost.startsWith("https://", ignoreCase = true) -> {
                        allowHost(rawHost.removePrefix("https://"), schemes = listOf("https"))
                    }
                    else -> {
                        allowHost(rawHost, schemes = listOf("http", "https"))
                    }
                }
            }
            allowCredentials = config.cors.allowCredentials
        }
    }

    install(DefaultHeaders) {
        header("X-Engine", "Ktor")
        header("X-Content-Type-Options", "nosniff")
        header("X-Frame-Options", "SAMEORIGIN")
        header("Referrer-Policy", "strict-origin-when-cross-origin")
    }

    install(PartialContent) {
        maxRangeCount = 10
    }

    // 仅压缩响应体（不解压请求体），只对白名单类型做动态 gzip。Range 请求由 PartialContent 在 onCall 阶段
    // suppressCompression；静态文件由 WebStaticContent 统一抑制，只走预压缩侧车，不做动态兜底。
    install(Compression) {
        mode = CompressionConfig.Mode.CompressResponse
        gzip {
            minimumSize(1024)
            matchContentType(*COMPRESSIBLE_CONTENT_TYPES.toTypedArray())
        }
    }

    // Compression 只在真正压缩时附加 Vary: Accept-Encoding；可压缩类型因阈值、Accept-Encoding 或抑制而未压缩时
    // 在此补齐，保证同一资源的压缩与未压缩响应缓存键一致。不可压缩类型不处理，已有 Vary 的响应不重复追加。
    install(createApplicationPlugin("VaryAcceptEncoding") {
        on(ResponseBodyReadyForSend) { call, content ->
            if (!content.contentType.isCompressible()) return@on
            val varied = content.headers.getAll(HttpHeaders.Vary).orEmpty().acceptsEncodingVary() ||
                call.response.headers.allValues().getAll(HttpHeaders.Vary).orEmpty().acceptsEncodingVary()
            if (!varied) call.response.header(HttpHeaders.Vary, HttpHeaders.AcceptEncoding)
        }
    })

    install(SSE)
}
