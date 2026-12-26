package com.youmy

import com.youmy.library.*
import com.youmy.library.metadata.*
import io.ktor.client.call.body
import io.ktor.client.request.*
import io.ktor.http.*
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.util.Base64
import javax.imageio.ImageIO
import kotlin.test.*

class TrackMediaTest {
    private suspend inline fun <reified T> LibraryFixture.save(path: String, value: T) =
        client.put("/api/v1/tracks/$path") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(value)
        }

    @Test
    fun albumCovers() = withLibrary {
        Files.copy(music.resolve("one.wav"), music.resolve("two.wav"))
        scan()
        val track = get<TrackPageResponse>("tracks").items.first()
        val path = "${track.id}/cover"
        fun png(size: Int) = ByteArrayOutputStream().also {
            ImageIO.write(BufferedImage(size, size, BufferedImage.TYPE_INT_RGB), "png", it)
        }.let { Base64.getEncoder().encodeToString(it.toByteArray()) }
        val initial = get<TrackMedia>("tracks/${track.id}/media")
        assertEquals(2, initial.albumRevisions.size)
        assertEquals(HttpStatusCode.BadRequest, save(path, CoverEdit(0, image = "bad")).status)
        val first = save(path, CoverEdit(0, image = png(1))).body<TrackMedia>()
        val reused = save(path, CoverEdit(first.revision, first.albumRevisions, useCurrent = true)).body<TrackMedia>()
        assertTrue(get<AlbumDetailResponse>("albums/${track.albumId}").tracks.all { it.artworkId == first.artworkId })
        val update = CoverEdit(reused.revision, reused.albumRevisions, png(2))
        val result = save(path, update).body<TrackMedia>()
        assertNotNull(result.artworkId)
        assertNotEquals(first.artworkId, result.artworkId)
        assertEquals(HttpStatusCode.Conflict, save(path, update).status)
        scan(TriggerScanRequest(ScanType.FULL))
        val album = get<AlbumDetailResponse>("albums/${track.albumId}")
        assertEquals(result.artworkId, album.album.artworkId)
        assertTrue(album.tracks.all { it.artworkId == result.artworkId })
        val state = get<TrackMedia>("tracks/${track.id}/media")
        assertEquals(HttpStatusCode.OK, save(path, CoverEdit(state.revision, state.albumRevisions, remove = true)).status)
        assertNull(get<AlbumDetailResponse>("albums/${track.albumId}").album.artworkId)
        val single = save(path, CoverEdit(state.revision + 1, image = png(3))).body<TrackMedia>()
        val file = music.resolve(track.relativePath)
        suspend fun embed(media: TrackMedia) {
            assertEquals(setOf("artworkId"), media.pendingTags)
            val response = client.post("/api/v1/tracks/${track.id}/writeback") {
                header(HttpHeaders.Authorization, "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(WritebackRequest(media.revision, media.pendingTags))
            }
            assertEquals(HttpStatusCode.OK, response.status)
        }
        embed(single)
        assertEquals(3, com.youmy.tagger.MiuskTagger.read(file).tags.pictures.single().width)
        embed(save(path, CoverEdit(single.revision + 1, remove = true)).body())
        assertTrue(com.youmy.tagger.MiuskTagger.read(file).tags.pictures.isEmpty())
    }

    @Test
    fun primaryLyricsSurviveRescan() = withLibrary {
        Files.writeString(music.resolve("one.lrc"), "[00:01.00]Original")
        scan()
        val id = get<TrackPageResponse>("tracks").items.single().id
        val path = "$id/lyrics"
        val text = "[offset:500]\n[00:01.00]<00:01.00>New"
        assertEquals(HttpStatusCode.BadRequest, save(path, LyricsEdit(0, " ")).status)
        assertEquals(HttpStatusCode.OK, save(path, LyricsEdit(0, "Draft")).status)
        assertEquals(HttpStatusCode.Conflict, save(path, LyricsEdit(0, text)).status)
        assertEquals(HttpStatusCode.OK, save(path, LyricsEdit(1, text)).status)
        scan(TriggerScanRequest(ScanType.FULL))
        val variants = get<LyricsListResponse>("tracks/$path").lyrics
        assertEquals(2, variants.size)
        assertEquals(text, variants.single { it.isPrimary }.content)
        assertTrue(variants.first().isSynced)
        assertEquals(text, get<TrackMedia>("tracks/$id/media").lyrics)
    }
}
