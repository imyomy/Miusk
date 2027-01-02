package page.yomy.subsonic

import page.yomy.auth.SUBSONIC_AUTH_NAME
import page.yomy.auth.SubsonicPrincipal
import page.yomy.auth.subsonicParams
import page.yomy.common.NotFoundApiException
import page.yomy.common.ValidationException
import page.yomy.library.ArtworkStore
import page.yomy.media.FfmpegTranscoder
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.install
import io.ktor.server.http.HttpRequestLifecycle
import io.ktor.server.auth.authenticate
import io.ktor.server.auth.principal
import io.ktor.server.http.content.LocalFileContent
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.head
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.nio.file.Files

fun Route.configureSubsonicRoutes(subsonicService: SubsonicService, transcoder: FfmpegTranscoder) {
    route("/rest") {
        authenticate(SUBSONIC_AUTH_NAME) {
            /**
             * OpenSubsonic ping endpoint for client connectivity and credential verification.
             */
            subsonicGetPost("/ping") {
                call.respondSubsonicPing()
            }

            /**
             * Declares supported OpenSubsonic protocol extensions.
             */
            subsonicGetPost("/getOpenSubsonicExtensions") {
                val extensions = subsonicService.supportedExtensions().toMutableList()
                if (transcoder.formats.isNotEmpty()) extensions.add(SubsonicExtension("transcodeOffset", listOf(1)))
                call.respondSubsonicExtensions(extensions)
            }

            /**
             * Returns server license details (always valid for self-hosted Miusk).
             */
            subsonicGetPost("/getLicense") {
                call.respondSubsonicLicense(subsonicService.getLicense())
            }

            /**
             * Returns details about the given user (or the authenticated caller).
             */
            subsonicGetPost("/getUser") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val username = call.subsonicParams()["username"]
                    call.respondSubsonicUser(subsonicService.getUser(principal, username))
                }
            }

            /**
             * Returns details about all users (admin only).
             */
            subsonicGetPost("/getUsers") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    call.respondSubsonicUsers(subsonicService.getUsers(principal))
                }
            }

            /**
             * Returns the current media library scan status.
             */
            subsonicGetPost("/getScanStatus") {
                handleSubsonic(call) {
                    call.respondSubsonicScanStatus(subsonicService.getScanStatus())
                }
            }

            /**
             * Initiates incremental scans for idle enabled libraries (admin only).
             */
            subsonicGetPost("/startScan") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    call.respondSubsonicScanStatus(subsonicService.startScan(principal))
                }
            }

            /**
             * Returns what is currently playing for the authenticated user.
             */
            subsonicGetPost("/getNowPlaying") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    call.respondSubsonicNowPlaying(subsonicService.getNowPlaying(principal.userId))
                }
            }

            /**
             * Returns an indexed artist directory compatible with legacy Subsonic clients.
             */
            subsonicGetPost("/getIndexes") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val musicFolderId = call.subsonicParams()["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() }
                    call.respondSubsonicIndexes(subsonicService.getIndexes(principal.userId, musicFolderId))
                }
            }

            /**
             * Returns a listing of all files (albums or songs) in a music directory.
             */
            subsonicGetPost("/getMusicDirectory") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val id = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicDirectory(subsonicService.getMusicDirectory(principal.userId, id))
                }
            }

            /**
             * Returns artist biography and external identifiers without algorithmic recommendations.
             */
            subsonicGetPost("/getArtistInfo2") {
                handleSubsonic(call) {
                    val artistId = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicArtistInfo2(subsonicService.getArtistInfo2(artistId))
                }
            }

            /**
             * Returns album external identifiers.
             */
            subsonicGetPost("/getAlbumInfo2") {
                handleSubsonic(call) {
                    val albumId = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicAlbumInfo(subsonicService.getAlbumInfo2(albumId))
                }
            }

            /**
             * Returns top songs for an artist ordered by the caller's play statistics.
             */
            subsonicGetPost("/getTopSongs") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val artistName = params["artist"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'artist' is missing")
                    val count = params["count"]?.toIntOrNull() ?: 50
                    call.respondSubsonicTopSongs(subsonicService.getTopSongs(principal.userId, artistName, count))
                }
            }

            /**
             * Returns plain unsynced lyrics matching the requested title and optional artist.
             */
            subsonicGetPost("/getLyrics") {
                handleSubsonic(call) {
                    val params = call.subsonicParams()
                    call.respondSubsonicPlainLyrics(
                        subsonicService.getLyrics(
                            artist = params["artist"],
                            title = params["title"],
                        ),
                    )
                }
            }

            /**
             * Returns an empty list of internet radio stations for client compatibility.
             */
            subsonicGetPost("/getInternetRadioStations") {
                handleSubsonic(call) {
                    call.respondSubsonicInternetRadioStations()
                }
            }

            /**
             * Returns all enabled music folders (libraries).
             */
            subsonicGetPost("/getMusicFolders") {
                handleSubsonic(call) {
                    call.respondSubsonicMusicFolders(subsonicService.getMusicFolders())
                }
            }

            /**
             * Returns all genres with song and album counts.
             */
            subsonicGetPost("/getGenres") {
                handleSubsonic(call) {
                    call.respondSubsonicGenres(subsonicService.getGenres())
                }
            }

            /**
             * Returns all artists grouped alphabetically into Subsonic index buckets.
             */
            subsonicGetPost("/getArtists") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val musicFolderId = call.subsonicParams()["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() }
                    val payload = subsonicService.getArtists(principal.userId, musicFolderId)
                    call.respondSubsonicArtists(payload)
                }
            }

            /**
             * Returns details for a single ID3 artist including associated albums.
             */
            subsonicGetPost("/getArtist") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val artistId = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicArtist(subsonicService.getArtist(principal.userId, artistId))
                }
            }

            /**
             * Returns a filtered, sorted list of ID3 albums.
             */
            subsonicGetPost("/getAlbumList2") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val albums = subsonicService.getAlbumList2(
                        userId = principal.userId,
                        typeRaw = params["type"]?.trim()?.takeIf { it.isNotEmpty() },
                        size = params["size"]?.toIntOrNull() ?: 10,
                        offset = params["offset"]?.toIntOrNull() ?: 0,
                        fromYear = params["fromYear"]?.toIntOrNull(),
                        toYear = params["toYear"]?.toIntOrNull(),
                        genre = params["genre"],
                        musicFolderId = params["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() },
                    )
                    call.respondSubsonicAlbumList2(albums)
                }
            }

            /**
             * Legacy album list endpoint delegating to getAlbumList2.
             */
            subsonicGetPost("/getAlbumList") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val albums = subsonicService.getAlbumList2(
                        userId = principal.userId,
                        typeRaw = params["type"]?.trim()?.takeIf { it.isNotEmpty() },
                        size = params["size"]?.toIntOrNull() ?: 10,
                        offset = params["offset"]?.toIntOrNull() ?: 0,
                        fromYear = params["fromYear"]?.toIntOrNull(),
                        toYear = params["toYear"]?.toIntOrNull(),
                        genre = params["genre"],
                        musicFolderId = params["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() },
                    )
                    call.respondSubsonicAlbumList(albums)
                }
            }

            /**
             * Returns details for a single ID3 album including ordered track listing.
             */
            subsonicGetPost("/getAlbum") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val albumId = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    val album = subsonicService.getAlbum(principal.userId, albumId)
                    call.respondSubsonicAlbum(album)
                }
            }

            /**
             * Returns metadata for a single song.
             */
            subsonicGetPost("/getSong") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val songId = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicSong(subsonicService.getSong(principal.userId, songId))
                }
            }

            /**
             * Returns random songs matching optional genre, year range, and music folder filters.
             */
            subsonicGetPost("/getRandomSongs") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val songs = subsonicService.getRandomSongs(
                        userId = principal.userId,
                        size = params["size"]?.toIntOrNull() ?: 10,
                        genre = params["genre"],
                        fromYear = params["fromYear"]?.toIntOrNull(),
                        toYear = params["toYear"]?.toIntOrNull(),
                        musicFolderId = params["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() },
                    )
                    call.respondSubsonicRandomSongs(songs)
                }
            }

            /**
             * Returns songs matching the requested genre name.
             */
            subsonicGetPost("/getSongsByGenre") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val songs = subsonicService.getSongsByGenre(
                        userId = principal.userId,
                        genre = params["genre"],
                        count = params["count"]?.toIntOrNull() ?: 10,
                        offset = params["offset"]?.toIntOrNull() ?: 0,
                        musicFolderId = params["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() },
                    )
                    call.respondSubsonicSongsByGenre(songs)
                }
            }

            /**
             * Returns structured synced or unsynced lyrics for a song (OpenSubsonic songLyrics v1).
             */
            subsonicGetPost("/getLyricsBySongId") {
                handleSubsonic(call) {
                    val songId = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicLyricsList(subsonicService.getLyricsBySongId(songId))
                }
            }

            /**
             * Searches artists, albums, and songs (empty query returns paginated full catalog).
             */
            subsonicGetPost("/search3") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val result = subsonicService.search3(
                        userId = principal.userId,
                        rawQuery = params["query"],
                        artistCount = params["artistCount"]?.toIntOrNull() ?: 20,
                        artistOffset = params["artistOffset"]?.toIntOrNull() ?: 0,
                        albumCount = params["albumCount"]?.toIntOrNull() ?: 20,
                        albumOffset = params["albumOffset"]?.toIntOrNull() ?: 0,
                        songCount = params["songCount"]?.toIntOrNull() ?: 20,
                        songOffset = params["songOffset"]?.toIntOrNull() ?: 0,
                        musicFolderId = params["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() },
                    )
                    call.respondSubsonicSearchResult3(result)
                }
            }

            /**
             * Legacy search endpoint delegating to search3.
             */
            subsonicGetPost("/search2") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val result = subsonicService.search3(
                        userId = principal.userId,
                        rawQuery = params["query"],
                        artistCount = params["artistCount"]?.toIntOrNull() ?: 20,
                        artistOffset = params["artistOffset"]?.toIntOrNull() ?: 0,
                        albumCount = params["albumCount"]?.toIntOrNull() ?: 20,
                        albumOffset = params["albumOffset"]?.toIntOrNull() ?: 0,
                        songCount = params["songCount"]?.toIntOrNull() ?: 20,
                        songOffset = params["songOffset"]?.toIntOrNull() ?: 0,
                        musicFolderId = params["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() },
                    )
                    call.respondSubsonicSearchResult2(result)
                }
            }

            /**
             * Marks tracks, albums, or artists as starred for the current user.
             */
            subsonicGetPost("/star") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    subsonicService.star(
                        userId = principal.userId,
                        ids = params.getAll("id").orEmpty(),
                        albumIds = params.getAll("albumId").orEmpty(),
                        artistIds = params.getAll("artistId").orEmpty(),
                    )
                    call.respondSubsonicPing()
                }
            }

            /**
             * Removes stars from tracks, albums, or artists for the current user.
             */
            subsonicGetPost("/unstar") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    subsonicService.unstar(
                        userId = principal.userId,
                        ids = params.getAll("id").orEmpty(),
                        albumIds = params.getAll("albumId").orEmpty(),
                        artistIds = params.getAll("artistId").orEmpty(),
                    )
                    call.respondSubsonicPing()
                }
            }

            /**
             * Returns starred artists, albums, and songs for the current user.
             */
            subsonicGetPost("/getStarred2") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val musicFolderId = call.subsonicParams()["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() }
                    call.respondSubsonicStarred2(subsonicService.getStarred2(principal.userId, musicFolderId))
                }
            }

            /**
             * Legacy starred items endpoint delegating to getStarred2.
             */
            subsonicGetPost("/getStarred") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val musicFolderId = call.subsonicParams()["musicFolderId"]?.trim()?.takeIf { it.isNotEmpty() }
                    call.respondSubsonicStarred(subsonicService.getStarred2(principal.userId, musicFolderId))
                }
            }

            /**
             * Reports playback of one or more tracks (records play count when submission=true,
             * updates now-playing state when submission=false).
             */
            subsonicGetPost("/scrobble") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val ids = params.getAll("id").orEmpty()
                    val times = params.getAll("time").orEmpty().map {
                        it.toLongOrNull() ?: throw SubsonicApiException(10, "Invalid time")
                    }
                    val submission = params["submission"]?.toBooleanStrictOrNull() ?: true
                    subsonicService.scrobble(
                        userId = principal.userId,
                        ids = ids,
                        times = times,
                        submission = submission,
                        username = principal.username,
                        playerName = params["c"],
                    )
                    call.respondSubsonicPing()
                }
            }

            /**
             * Returns playlists visible to the current user.
             */
            subsonicGetPost("/getPlaylists") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val username = call.subsonicParams()["username"]
                    call.respondSubsonicPlaylists(subsonicService.getPlaylists(principal, username))
                }
            }

            /**
             * Returns a single playlist with its ordered song entries.
             */
            subsonicGetPost("/getPlaylist") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val id = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    call.respondSubsonicPlaylist(subsonicService.getPlaylist(principal, id))
                }
            }

            /**
             * Creates a new playlist or replaces an existing playlist's songs.
             */
            subsonicGetPost("/createPlaylist") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val playlist = subsonicService.createPlaylist(
                        principal = principal,
                        playlistId = params["playlistId"]?.trim()?.takeIf { it.isNotEmpty() },
                        name = params["name"],
                        songIds = params.getAll("songId").orEmpty(),
                    )
                    call.respondSubsonicPlaylist(playlist)
                }
            }

            /**
             * Updates playlist metadata and adds/removes songs by id or 0-based position.
             */
            subsonicGetPost("/updatePlaylist") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val params = call.subsonicParams()
                    val playlistId = params["playlistId"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'playlistId' is missing")
                    subsonicService.updatePlaylist(
                        principal = principal,
                        playlistId = playlistId,
                        name = params["name"],
                        comment = params["comment"],
                        isPublic = params["public"]?.toBooleanStrictOrNull(),
                        songIdsToAdd = params.getAll("songIdToAdd").orEmpty(),
                        songIndexesToRemove = params.getAll("songIndexToRemove").orEmpty().mapNotNull { it.toIntOrNull() },
                    )
                    call.respondSubsonicPing()
                }
            }

            /**
             * Deletes a playlist owned by the current user.
             */
            subsonicGetPost("/deletePlaylist") {
                handleSubsonic(call) {
                    val principal = call.requireSubsonicPrincipal()
                    val id = call.subsonicParams()["id"]?.trim()?.takeIf { it.isNotEmpty() }
                        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                    subsonicService.deletePlaylist(principal, id)
                    call.respondSubsonicPing()
                }
            }

            /**
             * Serves a user's avatar image (self or admin only).
             */
            subsonicMediaEndpoint(
                path = "/getAvatar",
                getHandler = {
                    handleSubsonic(call) {
                        val username = call.subsonicParams()["username"]?.trim()?.takeIf { it.isNotEmpty() }
                            ?: throw SubsonicApiException(10, "Required parameter 'username' is missing")
                        val resolved = subsonicService.resolveAvatar(call.requireSubsonicPrincipal(), username)
                        applyAvatarSecurityHeaders(call)
                        call.respondBytes(resolved.bytes, ContentType.Image.JPEG, HttpStatusCode.OK)
                    }
                },
                headHandler = {
                    handleSubsonic(call) {
                        val username = call.subsonicParams()["username"]?.trim()?.takeIf { it.isNotEmpty() }
                            ?: throw SubsonicApiException(10, "Required parameter 'username' is missing")
                        val resolved = subsonicService.resolveAvatar(call.requireSubsonicPrincipal(), username)
                        applyAvatarSecurityHeaders(call)
                        call.respond(
                            object : OutgoingContent.NoContent() {
                                override val status: HttpStatusCode = HttpStatusCode.OK
                                override val contentType: ContentType = ContentType.Image.JPEG
                                override val contentLength: Long = resolved.bytes.size.toLong()
                            },
                        )
                    }
                },
            )

            /**
             * Serves cover artwork by artwork, album, track, artist, or playlist id with optional resize.
             */
            subsonicMediaEndpoint(
                path = "/getCoverArt",
                getHandler = {
                    handleSubsonic(call) {
                        val params = call.subsonicParams()
                        val id = params["id"]?.trim()?.takeIf { it.isNotEmpty() }
                            ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                        val size = params["size"]?.toIntOrNull()
                        val resolved = subsonicService.resolveCoverArt(
                            call.requireSubsonicPrincipal(),
                            id,
                            size,
                            call.request.headers[HttpHeaders.IfNoneMatch],
                        )
                        applyCoverArtSecurityHeaders(call, resolved.etag)
                        if (resolved is ResolvedCoverArt.NotModified) {
                            call.respond(HttpStatusCode.NotModified)
                            return@handleSubsonic
                        }
                        val safeMime = ArtworkStore.normalizeSafeMimeOrNull(resolved.mimeType)
                        val contentType = if (safeMime != null) {
                            parseContentTypeSafe(safeMime, ContentType.Application.OctetStream)
                        } else {
                            call.response.header(HttpHeaders.ContentDisposition, "attachment")
                            ContentType.Application.OctetStream
                        }
                        when (resolved) {
                            is ResolvedCoverArt.OriginalFile ->
                                call.respond(LocalFileContent(resolved.path.toFile(), contentType))
                            is ResolvedCoverArt.ScaledBytes ->
                                call.respondBytes(resolved.bytes, contentType, HttpStatusCode.OK)
                            is ResolvedCoverArt.NotModified -> Unit
                        }
                    }
                },
                headHandler = {
                    handleSubsonic(call) {
                        val params = call.subsonicParams()
                        val id = params["id"]?.trim()?.takeIf { it.isNotEmpty() }
                            ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
                        val size = params["size"]?.toIntOrNull()
                        val resolved = subsonicService.resolveCoverArt(
                            call.requireSubsonicPrincipal(),
                            id,
                            size,
                            call.request.headers[HttpHeaders.IfNoneMatch],
                        )
                        applyCoverArtSecurityHeaders(call, resolved.etag)
                        if (resolved is ResolvedCoverArt.NotModified) {
                            call.respond(HttpStatusCode.NotModified)
                            return@handleSubsonic
                        }
                        val safeMime = ArtworkStore.normalizeSafeMimeOrNull(resolved.mimeType)
                        val contentType = if (safeMime != null) {
                            parseContentTypeSafe(safeMime, ContentType.Application.OctetStream)
                        } else {
                            call.response.header(HttpHeaders.ContentDisposition, "attachment")
                            ContentType.Application.OctetStream
                        }
                        val contentLength = when (resolved) {
                            is ResolvedCoverArt.OriginalFile -> withContext(Dispatchers.IO) { Files.size(resolved.path) }
                            is ResolvedCoverArt.ScaledBytes -> resolved.bytes.size.toLong()
                            is ResolvedCoverArt.NotModified -> 0L
                        }
                        call.respond(
                            object : OutgoingContent.NoContent() {
                                override val status: HttpStatusCode = HttpStatusCode.OK
                                override val contentType: ContentType = contentType
                                override val contentLength: Long = contentLength
                            },
                        )
                    }
                },
            )

            fun Route.audioEndpoint(path: String, download: Boolean) {
                route(path) {
                    install(HttpRequestLifecycle) { cancelCallOnClose = true }
                    suspend fun serve(call: ApplicationCall) = handleSubsonic(call) {
                        call.respondAudio(subsonicService, transcoder, download)
                    }
                    get { serve(call) }
                    post { serve(call) }
                    head { serve(call) }
                }
            }
            audioEndpoint("/stream", download = false)
            audioEndpoint("/stream.view", download = false)
            audioEndpoint("/download", download = true)
            audioEndpoint("/download.view", download = true)
        }
    }
}

private fun ApplicationCall.requireSubsonicPrincipal(): SubsonicPrincipal =
    principal<SubsonicPrincipal>()
        ?: throw SubsonicApiException(40, "Wrong username or password")

private fun Route.subsonicGetPost(
    path: String,
    handler: suspend io.ktor.server.routing.RoutingContext.() -> Unit,
) {
    get(path, handler)
    post(path, handler)
    get("$path.view", handler)
    post("$path.view", handler)
}

private fun Route.subsonicMediaEndpoint(
    path: String,
    getHandler: suspend io.ktor.server.routing.RoutingContext.() -> Unit,
    headHandler: suspend io.ktor.server.routing.RoutingContext.() -> Unit,
) {
    get(path, getHandler)
    post(path, getHandler)
    head(path, headHandler)
    get("$path.view", getHandler)
    post("$path.view", getHandler)
    head("$path.view", headHandler)
}

private suspend fun handleSubsonic(
    call: ApplicationCall,
    block: suspend () -> Unit,
) {
    try {
        block()
    } catch (ex: SubsonicApiException) {
        call.respondSubsonicError(ex.code, ex.message)
    } catch (ex: NotFoundApiException) {
        call.respondSubsonicError(70, ex.message)
    } catch (ex: ValidationException) {
        call.respondSubsonicError(10, ex.message)
    }
}

private fun applyCoverArtSecurityHeaders(call: ApplicationCall, etag: String) {
    call.response.header(HttpHeaders.ETag, etag)
    call.response.header(HttpHeaders.CacheControl, "private, max-age=31536000, immutable")
    call.response.header("X-Content-Type-Options", "nosniff")
    call.response.header("Content-Security-Policy", "default-src 'none'; sandbox")
}

private fun applyAvatarSecurityHeaders(call: ApplicationCall) {
    call.response.header(HttpHeaders.CacheControl, "private, no-cache")
    call.response.header("X-Content-Type-Options", "nosniff")
    call.response.header("Content-Security-Policy", "default-src 'none'; sandbox")
}

private fun parseContentTypeSafe(raw: String, fallback: ContentType): ContentType =
    runCatching { ContentType.parse(raw) }.getOrDefault(fallback)
