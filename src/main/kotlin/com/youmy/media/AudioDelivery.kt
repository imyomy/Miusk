package com.youmy.media

import com.youmy.common.ApiException
import com.youmy.common.ValidationException
import com.youmy.library.AudioHeadContent
import com.youmy.library.LockedFileAudioContent
import com.youmy.library.ResolvedAudioStream
import com.youmy.library.scanner.AudioFileLockManager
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.nio.file.Files
import java.security.MessageDigest
import org.slf4j.LoggerFactory

private val log = LoggerFactory.getLogger("com.youmy.media.AudioDelivery")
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

private suspend fun ResolvedAudioStream.sha256(locks: AudioFileLockManager): String = withContext(Dispatchers.IO) {
    locks.withReadLock(path) {
        val digest = MessageDigest.getInstance("SHA-256")
        Files.newInputStream(path).use { input ->
            val bytes = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(bytes)
                if (count < 0) break
                digest.update(bytes, 0, count)
            }
        }
        digest.digest().toHexString()
    }
}

internal suspend fun ApplicationCall.deliverAudio(
    source: ResolvedAudioStream,
    locks: AudioFileLockManager,
    transcoder: FfmpegTranscoder,
    params: Parameters,
    download: Boolean = false,
) {
    val head = request.httpMethod == HttpMethod.Head
    val plan = if (download) null else params.transcodeRequest(source, transcoder.formats)
    when (params["verify"]) {
        null -> Unit
        "sha256" -> response.header(SOURCE_HASH, source.sha256(locks))
        else -> throw ValidationException("Only verify=sha256 is supported")
    }
    if (plan == null) {
        response.header(DELIVERY, "original")
        val type = runCatching { ContentType.parse(source.mimeType) }.getOrDefault(ContentType.Application.OctetStream)
        if (head) {
            respond(AudioHeadContent(type, source.fileSize, source.etag, source.lastModifiedMs, source.fileName, download))
        } else {
            respond(
                LockedFileAudioContent(
                    path = source.path,
                    contentType = type,
                    contentLength = source.fileSize,
                    lockManager = locks,
                    coroutineScope = this,
                    etag = source.etag,
                    lastModifiedMs = source.lastModifiedMs,
                    fileName = source.fileName,
                    attachment = download,
                ),
            )
        }
        return
    }

    val type = ContentType.parse(plan.format.mime)
    fun transcodeHeaders() {
        response.header(DELIVERY, "transcoded")
        response.header(OUTPUT_RATE, plan.kbps.toString())
        response.header(HttpHeaders.AcceptRanges, "none")
        response.header(HttpHeaders.CacheControl, "private, no-store")
    }
    if (head) {
        transcodeHeaders()
        respond(object : OutgoingContent.NoContent() {
            override val status = HttpStatusCode.OK
            override val contentType = type
        })
        return
    }
    try {
        transcoder.stream(source.path, plan) { input ->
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
