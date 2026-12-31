package page.yomy

import page.yomy.library.*
import page.yomy.library.metadata.*
import page.yomy.tagger.MiuskTagger
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.client.statement.bodyAsText
import io.ktor.http.*
import java.nio.file.Files
import kotlin.test.*

class TagWritebackTest {
    private suspend fun LibraryFixture.edit(): String {
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "tracks/${track.id}"
        val response = client.patch("/api/v1/$path/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":0,"changes":{"title":"新标题","bpm":92,"custom.Note":["local"]}}""")
        }
        assertEquals(HttpStatusCode.OK, response.status)
        return path
    }

    private suspend fun LibraryFixture.write(path: String, media: TrackMedia) =
        client.post("/api/v1/$path/writeback") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(WritebackRequest(media.revision, media.pendingTags))
        }

    @Test fun writeAndRescan() = withLibrary {
        val file = music.resolve("one.wav")
        val original = Files.readAllBytes(file)
        val path = edit()
        val beforeWrite = get<TrackDetailResponse>(path)
        val media = client.put("/api/v1/$path/lyrics") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(LyricsEdit(1, "[00:01.00]词\n"))
        }.body<TrackMedia>()
        assertTrue("title" in media.pendingTags && "lyrics" in media.pendingTags && "custom.Note" !in media.pendingTags)
        val result = write(path, media).body<WritebackResult>()
        assertContentEquals(original, Files.readAllBytes(music.resolve(result.backup)))
        val tags = MiuskTagger.read(file).tags
        assertEquals("新标题", tags.title)
        assertEquals(92, tags.bpm)
        assertEquals("Album One", tags.album)
        assertEquals("[00:01.00]词", tags.lyrics.single().text)
        assertEquals(HttpStatusCode.Conflict, write(path, media).status)
        assertTrue(get<TrackMedia>("$path/media").pendingTags.isEmpty())
        Files.move(file, music.resolve("after-write.wav"))
        scan(TriggerScanRequest(ScanType.FULL))
        val afterMove = get<TrackDetailResponse>(path)
        assertEquals("after-write.wav", afterMove.track.relativePath)
        assertEquals(beforeWrite.track.albumId, afterMove.track.albumId)
        assertEquals(beforeWrite.credits.map { it.artistId }, afterMove.credits.map { it.artistId })
        val state = get<TrackMetadata>("$path/metadata")
        assertEquals(state.values["title"], state.fileValues["title"])
        assertTrue("title" in state.lockedFields && "custom.Note" in state.values)
        assertTrue(get<TrackMedia>("$path/media").pendingTags.isEmpty())
    }

    @Test fun rollbackWhenAuditFails() = withLibrary {
        val path = edit()
        val file = music.resolve("one.wav")
        val original = Files.readAllBytes(file)
        val before = get<TrackMedia>("$path/media")
        execute("CREATE TRIGGER fail_write BEFORE INSERT ON auth_audit_logs BEGIN SELECT RAISE(ABORT, 'fail'); END")
        assertEquals(HttpStatusCode.Conflict, write(path, before).status)
        assertContentEquals(original, Files.readAllBytes(file))
        val backup = Files.list(music).use { paths -> paths.filter { it.toString().endsWith(".bak") }.toList().single() }
        assertContentEquals(original, Files.readAllBytes(backup))
        assertEquals(before, get<TrackMedia>("$path/media"))
    }

    @Test fun readonlyAndExternalEdits() = withLibrary {
        val path = edit()
        val media = get<TrackMedia>("$path/media")
        execute("UPDATE music_libraries SET is_readonly=1")
        assertEquals(HttpStatusCode.Forbidden, write(path, media).status)
        execute("UPDATE music_libraries SET is_readonly=0")
        val file = music.resolve("one.wav")
        Files.writeString(file, "external")
        assertEquals(HttpStatusCode.Conflict, write(path, media).status)
        assertEquals("external", Files.readString(file))
        assertEquals(1L, Files.list(music).use { it.count() })
    }
    private fun id3Frame(version: Int, id: String, payload: ByteArray): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        out.write(id.toByteArray(Charsets.US_ASCII))
        if (version == 4) {
            var size = payload.size
            out.write((size ushr 21) and 0x7f)
            out.write((size ushr 14) and 0x7f)
            out.write((size ushr 7) and 0x7f)
            out.write(size and 0x7f)
        } else {
            out.write(java.nio.ByteBuffer.allocate(4).putInt(payload.size).array())
        }
        out.write(byteArrayOf(0, 0))
        out.write(payload)
        return out.toByteArray()
    }

    private fun id3Tag(version: Int, frames: List<ByteArray>): ByteArray {
        val body = frames.reduceOrNull(ByteArray::plus) ?: ByteArray(0)
        val out = java.io.ByteArrayOutputStream()
        out.write("ID3".toByteArray(Charsets.US_ASCII))
        out.write(version)
        out.write(0)
        out.write(0)
        var size = body.size
        out.write((size ushr 21) and 0x7f)
        out.write((size ushr 14) and 0x7f)
        out.write((size ushr 7) and 0x7f)
        out.write(size and 0x7f)
        out.write(body)
        return out.toByteArray()
    }

    private fun commPayload(language: String, description: String, text: String): ByteArray =
        byteArrayOf(0) + language.toByteArray(Charsets.ISO_8859_1) +
            description.toByteArray(Charsets.ISO_8859_1) + byteArrayOf(0) + text.toByteArray(Charsets.US_ASCII)

    private fun titlePayload(text: String): ByteArray =
        byteArrayOf(3) + text.toByteArray(Charsets.UTF_8)

    @Test fun writebackRejectsMultipleCommFramesInPreviewAndWrite() = withLibrary {
        val file = music.resolve("one.wav")
        val original = buildTestWav(
            "First song", "Artist One", "Album One", "2020", "Pop",
            id3Tag(4, listOf(
                id3Frame(4, "COMM", commPayload("eng", "", "Old")),
                id3Frame(4, "COMM", commPayload("eng", "Extra", "Keep")),
            )),
        )
        Files.write(file, original)
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "tracks/${track.id}"
        val edit = client.patch("/api/v1/$path/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":0,"changes":{"comment":"New"}}""")
        }
        assertEquals(HttpStatusCode.OK, edit.status)
        val media = get<TrackMedia>("$path/media")
        assertEquals("TAG_COMMENT_AMBIGUOUS", media.writebackError?.code)
        val response = write(path, media)
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("TAG_COMMENT_AMBIGUOUS"))
        assertContentEquals(original, Files.readAllBytes(file))
        assertEquals(1L, Files.list(music).use { it.count() })
    }

    @Test fun writebackProtectsSingleDescribedCommFrame() = withLibrary {
        val file = music.resolve("one.wav")
        val original = buildTestWav(
            "First song", "Artist One", "Album One", "2020", "Pop",
            id3Tag(4, listOf(id3Frame(4, "COMM", commPayload("eng", "Extra", "Keep")))),
        )
        Files.write(file, original)
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "tracks/${track.id}"
        client.patch("/api/v1/$path/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":0,"changes":{"comment":"New"}}""")
        }
        val media = get<TrackMedia>("$path/media")
        assertEquals("TAG_COMMENT_PROTECTED", media.writebackError?.code)
        val response = write(path, media)
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertContentEquals(original, Files.readAllBytes(file))
    }

    @Test fun writebackPreviewRejectsId3v23YearMonthWithoutInventingDay() = withLibrary {
        val file = music.resolve("one.wav")
        val original = buildTestWav(
            "First song", "Artist One", "Album One", "2020", "Pop",
            id3Tag(3, listOf(id3Frame(3, "TIT2", titlePayload("First song")))),
        )
        Files.write(file, original)
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val path = "tracks/${track.id}"
        val first = client.patch("/api/v1/$path/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":0,"changes":{"releaseDate":"2005-06"}}""")
        }
        assertEquals(HttpStatusCode.OK, first.status)
        val media = get<TrackMedia>("$path/media")
        assertEquals("TAG_DATE_PRECISION", media.writebackError?.code)
        val response = write(path, media)
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("TAG_DATE_PRECISION"))
        assertContentEquals(original, Files.readAllBytes(file))
        assertEquals(1L, Files.list(music).use { it.count() })

        val second = client.patch("/api/v1/$path/metadata") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"revision":${media.revision},"changes":{"releaseDate":"2005-06-12"}}""")
        }
        assertEquals(HttpStatusCode.OK, second.status)
        val normal = get<TrackMedia>("$path/media")
        assertNull(normal.writebackError)
        assertEquals(HttpStatusCode.OK, write(path, normal).status)
        assertEquals("2005-06-12", MiuskTagger.read(file).tags.releaseDate)
    }

}
