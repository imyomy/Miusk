package page.yomy

import page.yomy.common.ConflictException
import page.yomy.library.ResolvedAudioStream
import page.yomy.library.scanner.AudioFileLockManager
import page.yomy.media.checkVersion
import page.yomy.media.withSourceFile
import page.yomy.media.AudioFormat
import page.yomy.media.TranscodeRequest
import page.yomy.common.ValidationException
import page.yomy.media.transcodeRequest
import io.ktor.http.parseQueryString
import kotlinx.coroutines.runBlocking
import java.nio.ByteBuffer
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class TranscodeRequestTest {
    private val source = ResolvedAudioStream(
        path = Path.of("track.mp3"),
        fileSize = 1_600_000,
        bitrateKbps = 128,
        durationMs = 100_000,
        lastModifiedMs = 0,
        mimeType = "audio/mpeg",
        fileName = "track.mp3",
        etag = "test",
    )

    @Test
    fun `verified ranges keep the hashed file when a tag write replaces its path`() = withTempDataDir { dir ->
        val bytes = ByteArray(150000) { it.toByte() }
        val path = Files.write(dir.resolve("track.mp3"), bytes)
        val attrs = Files.readAttributes(path, BasicFileAttributes::class.java)
        val stream = source.copy(path = path, fileSize = attrs.size(), fileKey = attrs.fileKey(),
            lastModifiedMs = attrs.lastModifiedTime().toMillis())
        runBlocking {
            stream.withSourceFile(AudioFileLockManager(), true) { file, hash ->
                assertEquals(MessageDigest.getInstance("SHA-256").digest(bytes).toHexString(), hash)
                val replacement = Files.write(dir.resolve("new.mp3"), ByteArray(bytes.size))
                if (attrs.fileKey() != null) Files.setLastModifiedTime(replacement, attrs.lastModifiedTime())
                else Files.setLastModifiedTime(replacement, java.nio.file.attribute.FileTime.fromMillis(1000))
                Files.move(replacement, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                val buffer = ByteBuffer.allocate(32)
                assertEquals(32, file.read(buffer, 1234L))
                kotlin.test.assertContentEquals(bytes.copyOfRange(1234, 1266), buffer.array())
                assertEquals("AUDIO_SOURCE_CHANGED", assertFailsWith<ConflictException> { stream.checkVersion() }.code)
            }
        }
    }

    private fun plan(query: String) = parseQueryString(query).transcodeRequest(source, AudioFormat.entries.toSet())

    @Test
    fun `direct streams avoid re-encoding and raw wins over bitrate limits`() {
        assertNull(plan(""))
        assertNull(plan("maxBitRate=&timeOffset=&format="))
        assertNull(plan("format=raw&maxBitRate=64"))
        assertNull(plan("format=mp3&maxBitRate=128"))
        assertNull(plan("maxBitRate=0"))
        assertNull(plan("maxBitRate=192"))
    }

    @Test
    fun `bitrate caps round down and offsets force transcoding`() {
        assertEquals(TranscodeRequest(AudioFormat.MP3, 96, 0), plan("maxBitRate=100"))
        assertEquals(TranscodeRequest(AudioFormat.OPUS, 100, 2), plan("format=opus&maxBitRate=100&timeOffset=2"))
        assertEquals(TranscodeRequest(AudioFormat.MP3, 192, 1), plan("timeOffset=1"))
    }

    @Test
    fun `invalid limits and out of bounds offsets fail before encoding`() {
        for (query in listOf("maxBitRate=bad", "maxBitRate=7", "timeOffset=-1", "timeOffset=100")) {
            assertFailsWith<ValidationException> { plan(query) }
        }
    }
}
