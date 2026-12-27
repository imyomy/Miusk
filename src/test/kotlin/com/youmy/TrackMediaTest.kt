package com.youmy

import com.youmy.config.AppConfig
import com.youmy.db.DatabaseFactory
import com.youmy.library.*
import io.ktor.server.config.MapApplicationConfig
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

    private suspend inline fun <reified T> LibraryFixture.avatar(artistId: String, value: T) =
        client.put("/api/v1/artists/$artistId/avatar") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(value)
        }

    private fun png(size: Int) = ByteArrayOutputStream().also {
        ImageIO.write(BufferedImage(size, size, BufferedImage.TYPE_INT_RGB), "png", it)
    }.let { Base64.getEncoder().encodeToString(it.toByteArray()) }

    @Test
    fun albumCovers() = withLibrary {
        Files.copy(music.resolve("one.wav"), music.resolve("two.wav"))
        scan()
        val track = get<TrackPageResponse>("tracks").items.first()
        val path = "${track.id}/cover"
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
    fun legacyTrigramLyricsMigrateOnStartupAndManualRebuild() = withLibrary {
        Files.write(music.resolve("one.wav"), buildTestWav("逃亡", "ヨルシカ", "Album", "2020", "Pop"))
        Files.writeString(music.resolve("one.lrc"), "[00:00]逃亡 - ヨルシカ\n[00:12]今天")
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        val cfg = AppConfig.from(MapApplicationConfig("miusk.paths.dataDir" to music.parent.resolve("data").toString()))
        DatabaseFactory.init(cfg, *AllLibraryTables).use { db ->
            val index = SqliteFts5SearchIndex(db)
            for (startup in listOf(true, false)) {
                execute("DROP TABLE library_lyrics_fts")
                execute("CREATE VIRTUAL TABLE library_lyrics_fts USING fts5(body, tokenize='trigram')")
                execute("INSERT INTO library_lyrics_fts(rowid,body) SELECT doc_id,'今天' FROM library_search_docs WHERE entity_id='${track.id}'")
                assertTrue(get<SearchResponse>("search?q=今天").tracks.isEmpty())
                if (startup) index.initSchema() else index.rebuild()
                index.initSchema()
                for (q in listOf("今天", "歌词:今天", "逃亡+今天")) {
                    val result = get<SearchResponse>("search?q=$q")
                    assertEquals(track.id, result.tracks.single().id)
                    assertEquals(12000L, result.trackMetadata.getValue(track.id).lyricsMatch?.startTimeMs)
                }
            }
        }
    }

    @Test
    fun searchLyricsAcrossLinesAndReplaceWithoutRescan() = withLibrary {
        Files.writeString(music.resolve("one.lrc"),
            "[ti:HiddenHeader]\n[offset:500]\n[00:08.10]<00:08.10>下，<00:08.40>雨\n[00:11]天晴\n[00:14]Ｈello world")
        scan()
        val track = get<TrackPageResponse>("tracks").items.single()
        suspend fun search(q: String) = get<SearchResponse>("search?q=$q")
        val result = search("artist:Artist+歌词：下雨天")
        assertEquals(track.id, result.tracks.single().id)
        val match = assertNotNull(result.trackMetadata[track.id]?.lyricsMatch)
        assertEquals(7600L, match.startTimeMs)
        assertEquals("下，雨 / 天", match.highlights.single().let { match.snippet.substring(it.start, it.end) })
        assertTrue(search("HiddenHeader").tracks.isEmpty())
        assertEquals(track.id, search("下雨").tracks.single().id)
        assertTrue(search("雨").tracks.isEmpty())
        assertEquals(track.id, search("lyrics:雨").tracks.single().id)
        assertEquals(track.id, search("lyrics:%22hello+world%22").tracks.single().id)
        assertEquals(HttpStatusCode.OK, save("${track.id}/lyrics", LyricsEdit(0, "Replacement")).status)
        assertTrue(search("下雨").tracks.isEmpty())
        assertNull(search("Replacement").trackMetadata.getValue(track.id).lyricsMatch!!.startTimeMs)
        scan(TriggerScanRequest(ScanType.FULL))
        assertTrue(search("下雨").tracks.isEmpty())
        assertEquals(track.id, search("lyrics:Replacement").tracks.single().id)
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

    @Test
    fun artistAvatarDefaultsToFirstSongCoverAndSupportsUploadSelectionAndReset() = withLibrary {
        Files.delete(music.resolve("one.wav"))
        fun addAlbum(dir: String, title: String, year: String, artist: String, coverSize: Int) {
            val folder = Files.createDirectories(music.resolve(dir))
            Files.write(folder.resolve("01.wav"), buildTestWav(title, artist, title, year, "Pop"))
            Files.write(folder.resolve("cover.png"), Base64.getDecoder().decode(png(coverSize)))
        }
        addAlbum("first", "Song A", "2022", "Artist One", 16)
        addAlbum("second", "Song B", "2020", "Artist One", 32)
        addAlbum("other", "Song C", "2021", "Artist Two", 48)
        scan()

        suspend fun artist(name: String) = get<ArtistPageResponse>("artists?limit=100").items.single { it.name == name }
        suspend fun track(title: String) = get<TrackPageResponse>("tracks?limit=100").items.single { it.title == title }

        val first = track("Song A")
        val second = track("Song B")
        val initial = artist("Artist One")
        assertEquals(assertNotNull(first.artworkId), initial.artworkId)
        assertFalse(initial.customArtwork)
        assertEquals(
            listOf(ArtistAvatarCover(first.artworkId, "Song A"), ArtistAvatarCover(assertNotNull(second.artworkId), "Song B")),
            get<List<ArtistAvatarCover>>("artists/${initial.id}/avatar/covers"),
        )

        val uploaded = avatar(initial.id, ArtistAvatarEdit(image = png(24)))
        assertEquals(HttpStatusCode.OK, uploaded.status)
        val custom = uploaded.body<ArtistResponse>()
        assertNotNull(custom.artworkId)
        assertNotEquals(first.artworkId, custom.artworkId)
        assertTrue(custom.customArtwork)
        scan(TriggerScanRequest(ScanType.FULL))
        assertEquals(custom.artworkId, artist("Artist One").artworkId)
        assertTrue(artist("Artist One").customArtwork)

        val selected = avatar(initial.id, ArtistAvatarEdit(artworkId = second.artworkId)).body<ArtistResponse>()
        assertEquals(second.artworkId, selected.artworkId)
        assertTrue(selected.customArtwork)
        assertEquals(HttpStatusCode.BadRequest, avatar(initial.id, ArtistAvatarEdit(artworkId = track("Song C").artworkId)).status)
        assertEquals(HttpStatusCode.BadRequest, avatar(initial.id, ArtistAvatarEdit(image = "bad")).status)
        assertEquals(HttpStatusCode.BadRequest, avatar(initial.id, ArtistAvatarEdit()).status)

        val reset = avatar(initial.id, ArtistAvatarEdit(reset = true)).body<ArtistResponse>()
        assertEquals(first.artworkId, reset.artworkId)
        assertFalse(reset.customArtwork)

        val media = get<TrackMedia>("tracks/${first.id}/media")
        val replacement = save("${first.id}/cover", CoverEdit(media.revision, image = png(64))).body<TrackMedia>()
        assertEquals(replacement.artworkId, artist("Artist One").artworkId)
    }
}
