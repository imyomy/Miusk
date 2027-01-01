package page.yomy.plugins

import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.defaultForFilePath
import io.ktor.http.parseHeaderValue
import io.ktor.http.toHttpDate
import io.ktor.http.withCharset
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.http.content.LocalFileContent
import io.ktor.server.http.content.suppressCompression
import io.ktor.server.plugins.NotFoundException
import io.ktor.server.request.httpMethod
import io.ktor.server.request.path
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.head
import io.ktor.server.routing.openapi.hide
import io.ktor.server.routing.routing
import io.ktor.util.date.GMTDate
import java.io.IOException
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.Paths
import java.nio.file.attribute.BasicFileAttributes

internal class WebStaticContent(webDir: String) {
    private val root: Path = run {
        val dir = Paths.get(webDir).toAbsolutePath().normalize()
        require(Files.isDirectory(dir)) { "MIUSK_WEB_DIR is not a directory: $webDir" }
        val real = dir.toRealPath()
        val index = real.resolve("index.html")
        require(Files.isRegularFile(index, LinkOption.NOFOLLOW_LINKS)) {
            "MIUSK_WEB_DIR must contain index.html: $webDir"
        }
        real
    }

    suspend fun respond(call: ApplicationCall) {
        val method = call.request.httpMethod
        if (method != HttpMethod.Get && method != HttpMethod.Head) notFound()
        val segments = parsePathSegments(call.request.path()) ?: notFound()
        val normalizedPath = if (segments.isEmpty()) "/" else "/${segments.joinToString("/")}"
        if (isReservedPath(normalizedPath)) notFound()

        val resolution = if (segments.isEmpty()) Resolution.Missing else resolve(segments)
        val file = when (resolution) {
            is Resolution.Found -> resolution.path
            Resolution.Invalid -> notFound()
            Resolution.Missing -> {
                if (isStaticResource(segments)) notFound()
                when (val index = resolve(listOf("index.html"))) {
                    is Resolution.Found -> index.path
                    else -> notFound()
                }
            }
        }
        serveFile(call, file)
    }

    private suspend fun serveFile(call: ApplicationCall, file: Path) {
        // 静态文件只走预压缩侧车，无侧车时原样返回，不做动态 gzip。
        call.suppressCompression()
        val relativePath = root.relativize(file).joinToString("/")
        val contentType = contentTypeFor(relativePath)
        val sourceAttrs = readRegularFileAttributes(file) ?: notFound()
        val rangeHeader = call.request.headers[HttpHeaders.Range]
        var servedFile = file
        var servedAttrs = sourceAttrs
        var encoding: String? = null
        if (rangeHeader == null) {
            for (candidate in preferredEncodings(call.request.headers[HttpHeaders.AcceptEncoding])) {
                val suffix = if (candidate == "br") ".br" else ".gz"
                val sidecar = file.resolveSibling("${file.fileName}$suffix")
                val sidecarAttrs = readRegularFileAttributes(sidecar) ?: continue
                if (sidecarAttrs.lastModifiedTime() < sourceAttrs.lastModifiedTime()) continue
                servedFile = sidecar
                servedAttrs = sidecarAttrs
                encoding = candidate
                break
            }
        }
        val size = servedAttrs.size()
        val lastModifiedMs = servedAttrs.lastModifiedTime().toMillis()
        val etag = "W/\"${size.toString(16)}-${lastModifiedMs.toString(16)}${encoding?.let { "-$it" }.orEmpty()}\""

        call.response.header(HttpHeaders.CacheControl, cacheControlFor(relativePath))
        call.response.header(HttpHeaders.ETag, etag)
        call.response.header(HttpHeaders.LastModified, GMTDate(lastModifiedMs).toHttpDate())
        encoding?.let { call.response.header(HttpHeaders.ContentEncoding, it) }
        // 选中侧车或类型可压缩时，响应随 Accept-Encoding 变化；304 与 HEAD 没有响应体可供 VaryAcceptEncoding 判断，
        // 因此在这里统一设置。图片等不可压缩类型不带 Vary。
        if (encoding != null || contentType.isCompressible()) {
            call.response.header(HttpHeaders.Vary, HttpHeaders.AcceptEncoding)
        }

        if (matchesIfNoneMatch(call.request.headers[HttpHeaders.IfNoneMatch], etag)) {
            call.respond(HttpStatusCode.NotModified)
            return
        }
        if (call.request.httpMethod == HttpMethod.Head) {
            call.respond(HeadContent(contentType, size))
            return
        }
        call.respond(LocalFileContent(servedFile.toFile(), contentType))
    }

    private fun resolve(segments: List<String>): Resolution {
        var current = root
        for ((index, segment) in segments.withIndex()) {
            current = current.resolve(segment)
            if (!current.normalize().startsWith(root)) return Resolution.Invalid
            if (Files.isSymbolicLink(current)) return Resolution.Invalid
            if (index < segments.lastIndex) {
                if (!Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) return Resolution.Missing
            } else if (!Files.isRegularFile(current, LinkOption.NOFOLLOW_LINKS)) {
                return Resolution.Missing
            }
        }
        return Resolution.Found(current)
    }

    private fun parsePathSegments(rawPath: String): List<String>? {
        if (rawPath.isEmpty() || rawPath[0] != '/') return null
        if (rawPath.contains('\\') || rawPath.contains('\u0000')) return null
        val trimmed = if (rawPath.length > 1 && rawPath.endsWith('/')) rawPath.dropLast(1) else rawPath
        if (trimmed == "/") return emptyList()
        val rawSegments = trimmed.substring(1).split('/')
        if (rawSegments.any { it.isEmpty() }) return null
        return rawSegments.map { raw ->
            val decoded = try {
                URLDecoder.decode(raw.replace("+", "%2B"), StandardCharsets.UTF_8)
            } catch (_: IllegalArgumentException) {
                return null
            }
            if (
                decoded.isEmpty() ||
                decoded == "." ||
                decoded == ".." ||
                decoded.startsWith('.') ||
                decoded.contains('/') ||
                decoded.contains('\\') ||
                decoded.contains('\u0000') ||
                decoded.any { it.code < 0x20 }
            ) return null
            decoded
        }
    }

    private fun isReservedPath(path: String): Boolean {
        val prefixes = listOf("/api", "/rest", "/health", "/openapi", "/swagger")
        return path == "/healthz" || prefixes.any { path == it || path.startsWith("$it/") }
    }

    private fun isStaticResource(segments: List<String>): Boolean =
        segments.firstOrNull() == "assets" || segments.lastOrNull()?.contains('.') == true

    private fun cacheControlFor(relativePath: String): String = when {
        relativePath == "index.html" ||
            relativePath == "sw.js" ||
            relativePath == "offline.html" ||
            relativePath == "manifest.webmanifest" -> "no-cache"
        relativePath.startsWith("assets/") -> "public, max-age=31536000, immutable"
        else -> "public, max-age=3600"
    }

    private fun contentTypeFor(relativePath: String): ContentType =
        when (relativePath.substringAfterLast('.', "").lowercase()) {
            "js", "mjs" -> ContentType.parse("text/javascript").withCharset(StandardCharsets.UTF_8)
            "webmanifest" -> ContentType.parse("application/manifest+json").withCharset(StandardCharsets.UTF_8)
            else -> {
                val base = ContentType.defaultForFilePath(relativePath)
                if (
                    base.parameter("charset") == null &&
                    (base.contentType == "text" ||
                        base == ContentType.Application.Json ||
                        base == ContentType.Application.Xml ||
                        base == ContentType.Application.JavaScript)
                ) {
                    base.withCharset(StandardCharsets.UTF_8)
                } else {
                    base
                }
            }
        }

    private fun matchesIfNoneMatch(header: String?, etag: String): Boolean {
        if (header.isNullOrBlank()) return false
        val target = etag.removePrefix("W/")
        return header.split(',').any { candidate ->
            val trimmed = candidate.trim()
            trimmed == "*" || trimmed.removePrefix("W/") == target
        }
    }

    private fun readRegularFileAttributes(path: Path): BasicFileAttributes? =
        try {
            val attrs = Files.readAttributes(path, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
            if (attrs.isRegularFile) attrs else null
        } catch (_: IOException) {
            null
        }

    private fun preferredEncodings(header: String?): List<String> {
        if (header.isNullOrBlank()) return emptyList()
        val qualities = parseHeaderValue(header)
            .filter { it.value.isNotBlank() }
            .associate { it.value.lowercase() to it.quality.coerceIn(0.0, 1.0) }
        val minQuality = qualities["identity"] ?: 0.0
        return listOf("br", "gzip")
            .mapIndexedNotNull { order, name ->
                val quality = qualities[name] ?: qualities["*"] ?: 0.0
                if (quality > minQuality) Triple(name, quality, order) else null
            }
            .sortedWith(compareByDescending<Triple<String, Double, Int>> { it.second }.thenBy { it.third })
            .map { it.first }
    }

    private fun notFound(): Nothing = throw NotFoundException("Endpoint not found")

    private class HeadContent(
        override val contentType: ContentType,
        override val contentLength: Long,
    ) : OutgoingContent.NoContent() {
        override val status: HttpStatusCode = HttpStatusCode.OK
    }

    private sealed interface Resolution {
        data class Found(val path: Path) : Resolution
        data object Missing : Resolution
        data object Invalid : Resolution
    }
}

fun Application.configureWebStatic(webDir: String) {
    val content = WebStaticContent(webDir)
    routing {
        /** @ignore */
        get("/") { content.respond(call) }.hide()
        /** @ignore */
        head("/") { content.respond(call) }.hide()
        /** @ignore */
        get("/{path...}") { content.respond(call) }.hide()
        /** @ignore */
        head("/{path...}") { content.respond(call) }.hide()
    }
}
