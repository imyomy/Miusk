package page.yomy.media

import page.yomy.common.ApiException
import page.yomy.common.ConflictException
import page.yomy.common.ValidationException
import page.yomy.library.AudioHeadContent
import page.yomy.library.LockedFileAudioContent
import page.yomy.library.ResolvedAudioStream
import page.yomy.library.scanner.AudioFileLockManager
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.Parameters
import io.ktor.http.content.OutgoingContent
import io.ktor.server.application.ApplicationCall
import io.ktor.server.request.httpMethod
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytesWriter
import io.ktor.utils.io.writeFully
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
import org.slf4j.LoggerFactory

private val log = LoggerFactory.getLogger("page.yomy.media.AudioDelivery")
internal const val DELIVERY = "X-Miusk-Delivery"
internal const val OUTPUT_RATE = "X-Miusk-Bitrate-Kbps"
internal const val SOURCE_HASH = "X-Miusk-Source-SHA256"

private fun unsupported(message: String): Nothing =
    throw ApiException(HttpStatusCode.NotAcceptable, "AUDIO_QUALITY_UNAVAILABLE", message)

internal fun Parameters.transcodeRequest(
    source: ResolvedAudioStream,
    available: Set<AudioFormat>,
): TranscodeRequest? {
    fun nonNegative(name: String): Int {
        val raw = this[name]?.trim()?.takeIf { it.isNotEmpty() } ?: return 0
        return raw.toIntOrNull()?.takeIf { it >= 0 } ?: throw ValidationException("Invalid '$name'")
    }

    val format = this["format"]?.trim()?.lowercase().orEmpty()
    if (format == "raw") return null
    val limit = nonNegative("maxBitRate")
    val offset = nonNegative("timeOffset")
    if (offset > 0 && source.durationMs > 0 && offset * 1000L >= source.durationMs) {
        throw ValidationException("Offset exceeds song duration")
    }
    val reduce = limit > 0 && (source.bitrateKbps <= 0 || source.bitrateKbps > limit)
    val target = when (format) {
        "mp3" -> AudioFormat.MP3
        "opus" -> AudioFormat.OPUS
        "" -> {
            if (!reduce && offset == 0) return null
            if (AudioFormat.MP3 in available) AudioFormat.MP3 else AudioFormat.OPUS
        }
        else -> unsupported("Unsupported audio format")
    }
    if (!reduce && offset == 0 && source.mimeType == target.mime) return null
    if (target !in available) unsupported("Requested audio encoder unavailable")
    val rate = if (limit == 0) 192 else limit.coerceAtMost(320)
    if (rate < 8) throw ValidationException("Minimum audio bitrate is 8 kbps")
    // MP3 has discrete CBR rates. Never round a client's upper bound upwards.
    val kbps = if (target == AudioFormat.MP3) {
        listOf(8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320).last { it <= rate }
    } else rate
    return TranscodeRequest(target, kbps, offset)
}

private fun ResolvedAudioStream.contentType() =
    runCatching { ContentType.parse(mimeType) }.getOrDefault(ContentType.Application.OctetStream)

internal fun ResolvedAudioStream.checkVersion() {
    val attrs = try {
        Files.readAttributes(path, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
    } catch (_: IOException) {
        null
    }
    if (attrs == null || !attrs.isRegularFile || attrs.fileKey() != fileKey ||
        attrs.size() != fileSize || attrs.lastModifiedTime().toMillis() != lastModifiedMs
    ) throw ConflictException("Audio source changed, retry the request", "AUDIO_SOURCE_CHANGED")
}

private suspend fun FileChannel.sha256(): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteBuffer.allocate(64 * 1024)
    while (true) {
        currentCoroutineContext().ensureActive()
        buffer.clear()
        val count = read(buffer)
        if (count < 0) break
        digest.update(buffer.array(), 0, count)
    }
    return digest.digest().toHexString()
}

// The channel stays open until all response range writers finish, including on cancellation.
internal suspend fun <T> ResolvedAudioStream.withSourceFile(
    locks: AudioFileLockManager,
    verify: Boolean,
    block: suspend CoroutineScope.(FileChannel, String?) -> T,
): T = withContext(Dispatchers.IO) {
    val file = try {
        locks.withReadLock(path) {
            FileChannel.open(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)
        }
    } catch (error: IOException) {
        checkVersion()
        throw error
    }
    file.use {
        val hash = if (verify) file.sha256() else null
        checkVersion()
        coroutineScope { block(file, hash) }
    }
}

// Ktor generates references to this response type from both route packages.
internal class TranscodeHeadContent(override val contentType: ContentType) : OutgoingContent.NoContent() {
    override val status = HttpStatusCode.OK
}

internal suspend fun ApplicationCall.deliverAudio(
    source: ResolvedAudioStream,
    locks: AudioFileLockManager,
    transcoder: FfmpegTranscoder,
    params: Parameters,
    download: Boolean = false,
    cacheControl: String? = null,
) {
    val head = request.httpMethod == HttpMethod.Head
    val plan = if (download) null else params.transcodeRequest(source, transcoder.formats)
    val verify = when (params["verify"]) {
        null -> false
        "sha256" -> true
        else -> throw ValidationException("Only verify=sha256 is supported")
    }
    // Apply an explicit policy at the call level so PartialContent errors and 206/HEAD headers agree.
    cacheControl?.let { response.header(HttpHeaders.CacheControl, it) }
    if (plan == null && !head) {
        source.withSourceFile(locks, verify) { file, hash ->
            hash?.let { response.header(SOURCE_HASH, it) }
            response.header(DELIVERY, "original")
            respond(
                LockedFileAudioContent(
                    path = source.path,
                    file = file,
                    contentType = source.contentType(),
                    contentLength = source.fileSize,
                    lockManager = locks,
                    coroutineScope = this,
                    etag = source.etag,
                    lastModifiedMs = source.lastModifiedMs,
                    fileName = source.fileName,
                    attachment = download,
                    verified = verify,
                    includeCacheControl = cacheControl == null,
                ),
            )
        }
        return
    }

    val digest = if (verify) source.withSourceFile(locks, true) { _, hash -> hash } else null
    if (plan == null) {
        digest?.let { response.header(SOURCE_HASH, it) }
        response.header(DELIVERY, "original")
        respond(AudioHeadContent(source.contentType(), source.fileSize, source.etag,
            source.lastModifiedMs, source.fileName, download, verify, cacheControl == null))
        return
    }

    val type = ContentType.parse(plan.format.mime)
    fun transcodeHeaders() {
        digest?.let { response.header(SOURCE_HASH, it) }
        response.header(DELIVERY, "transcoded")
        response.header(OUTPUT_RATE, plan.kbps.toString())
        response.header(HttpHeaders.AcceptRanges, "none")
        if (cacheControl == null) {
            response.header(HttpHeaders.CacheControl, "private, no-store")
        }
    }
    if (head) {
        transcodeHeaders()
        respond(TranscodeHeadContent(type))
        return
    }
    try {
        transcoder.stream(source.path, plan) { input ->
            // FFmpeg has now opened the path and produced its first byte.
            if (verify) source.checkVersion()
            transcodeHeaders()
            log.info("Transcoding source={} format={} kbps={} offsetSeconds={}",
                source.etag, plan.format, plan.kbps, plan.offsetSeconds)
            respondBytesWriter(contentType = type) {
                val buffer = ByteArray(32 * 1024)
                while (true) {
                    val count = withContext(Dispatchers.IO) { input.read(buffer) }
                    if (count < 0) break
                    writeFully(buffer, 0, count)
                    flush()
                }
            }
        }
    } catch (e: TranscodeException) {
        throw ApiException(HttpStatusCode.ServiceUnavailable, "AUDIO_TRANSCODE_FAILED", e.message ?: "Transcoding failed")
    }
}
