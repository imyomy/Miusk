package com.youmy

import com.youmy.library.*
import com.youmy.library.metadata.*
import com.youmy.tagger.MiuskTagger
import io.ktor.client.call.body
import io.ktor.client.request.*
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
        scan(TriggerScanRequest(ScanType.FULL))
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
}
