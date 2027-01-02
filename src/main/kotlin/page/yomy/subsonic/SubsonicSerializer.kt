package page.yomy.subsonic

import page.yomy.auth.MIUSK_SERVER_VERSION
import page.yomy.auth.SUBSONIC_API_VERSION
import page.yomy.auth.subsonicParams
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.response.respondText
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

internal fun ApplicationCall.subsonicFormat(): String =
    if (subsonicParams()["f"]?.trim()?.equals("json", ignoreCase = true) == true) "json" else "xml"

internal suspend fun ApplicationCall.respondSubsonicError(code: Int, message: String) {
    if (subsonicFormat() == "json") {
        val payload = buildJsonEnvelope(status = "failed") {
            putJsonObject("error") {
                put("code", code)
                put("message", message)
            }
        }
        respondText(payload.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope(status = "failed") {
            appendEmptyElement("error", "code" to code.toString(), "message" to message)
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicPing() {
    if (subsonicFormat() == "json") {
        respondText(buildJsonEnvelope().toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        respondText(buildXmlEnvelope(), ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicExtensions(extensions: List<SubsonicExtension>) {
    if (subsonicFormat() == "json") {
        val payload = buildJsonEnvelope {
            putJsonArray("openSubsonicExtensions") {
                for (ext in extensions) {
                    add(
                        buildJsonObject {
                            put("name", ext.name)
                            putJsonArray("versions") {
                                ext.versions.forEach { add(JsonPrimitive(it)) }
                            }
                        },
                    )
                }
            }
        }
        respondText(payload.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            for (ext in extensions) {
                element("openSubsonicExtensions", "name" to ext.name) {
                    for (ver in ext.versions) {
                        textElement("versions", ver.toString())
                    }
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicLicense(license: SubsonicLicense) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("license") {
                put("valid", license.valid)
                license.email?.let { put("email", it) }
                put("licenseExpires", license.licenseExpires)
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            appendEmptyElement(
                "license",
                "valid" to license.valid.toString(),
                "email" to license.email,
                "licenseExpires" to license.licenseExpires,
            )
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicUser(user: SubsonicUser) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            put("user", user.toJson())
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            writeUserXml(user)
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicUsers(users: List<SubsonicUser>) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("users") {
                putJsonArray("user") {
                    users.forEach { add(it.toJson()) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("users") {
                users.forEach { writeUserXml(it) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicScanStatus(status: SubsonicScanStatus) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("scanStatus") {
                put("scanning", status.scanning)
                put("count", status.count)
                put("folderCount", status.folderCount)
                status.lastScan?.let { put("lastScan", it) }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            appendEmptyElement(
                "scanStatus",
                "scanning" to status.scanning.toString(),
                "count" to status.count.toString(),
                "folderCount" to status.folderCount.toString(),
                "lastScan" to status.lastScan,
            )
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicNowPlaying(entries: List<SubsonicNowPlayingEntry>) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("nowPlaying") {
                putJsonArray("entry") {
                    for (entry in entries) {
                        add(
                            entry.song.toJsonObject {
                                put("username", entry.username)
                                put("minutesAgo", entry.minutesAgo)
                                put("playerId", entry.playerId)
                                put("playerName", entry.playerName)
                            },
                        )
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("nowPlaying") {
                for (entry in entries) {
                    writeChildXml(
                        "entry",
                        entry.song,
                        "username" to entry.username,
                        "minutesAgo" to entry.minutesAgo.toString(),
                        "playerId" to entry.playerId.toString(),
                        "playerName" to entry.playerName,
                    )
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicArtistInfo2(info: SubsonicArtistInfo2) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("artistInfo2") {
                info.biography?.let { put("biography", it) }
                info.musicBrainzId?.let { put("musicBrainzId", it) }
                info.lastFmUrl?.let { put("lastFmUrl", it) }
                info.smallImageUrl?.let { put("smallImageUrl", it) }
                info.mediumImageUrl?.let { put("mediumImageUrl", it) }
                info.largeImageUrl?.let { put("largeImageUrl", it) }
                putJsonArray("similarArtist") {
                    info.similarArtists.forEach { add(it.toJson(includeAlbums = false)) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("artistInfo2") {
                info.biography?.let { textElement("biography", it) }
                info.musicBrainzId?.let { textElement("musicBrainzId", it) }
                info.lastFmUrl?.let { textElement("lastFmUrl", it) }
                info.smallImageUrl?.let { textElement("smallImageUrl", it) }
                info.mediumImageUrl?.let { textElement("mediumImageUrl", it) }
                info.largeImageUrl?.let { textElement("largeImageUrl", it) }
                info.similarArtists.forEach { writeArtistXml(it, includeAlbums = false, tag = "similarArtist") }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicAlbumInfo(info: SubsonicAlbumInfo) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("albumInfo") {
                info.notes?.let { put("notes", it) }
                info.musicBrainzId?.let { put("musicBrainzId", it) }
                info.lastFmUrl?.let { put("lastFmUrl", it) }
                info.smallImageUrl?.let { put("smallImageUrl", it) }
                info.mediumImageUrl?.let { put("mediumImageUrl", it) }
                info.largeImageUrl?.let { put("largeImageUrl", it) }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("albumInfo") {
                info.notes?.let { textElement("notes", it) }
                info.musicBrainzId?.let { textElement("musicBrainzId", it) }
                info.lastFmUrl?.let { textElement("lastFmUrl", it) }
                info.smallImageUrl?.let { textElement("smallImageUrl", it) }
                info.mediumImageUrl?.let { textElement("mediumImageUrl", it) }
                info.largeImageUrl?.let { textElement("largeImageUrl", it) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicPlainLyrics(lyrics: SubsonicPlainLyrics) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("lyrics") {
                lyrics.artist?.let { put("artist", it) }
                lyrics.title?.let { put("title", it) }
                lyrics.value?.let { put("value", it) }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            if (lyrics.value != null) {
                textElement(
                    "lyrics",
                    lyrics.value,
                    "artist" to lyrics.artist,
                    "title" to lyrics.title,
                )
            } else {
                appendEmptyElement(
                    "lyrics",
                    "artist" to lyrics.artist,
                    "title" to lyrics.title,
                )
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicIndexes(payload: SubsonicIndexesPayload) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("indexes") {
                put("lastModified", payload.lastModified)
                put("ignoredArticles", payload.ignoredArticles)
                putJsonArray("index") {
                    for (index in payload.indices) {
                        add(
                            buildJsonObject {
                                put("name", index.name)
                                putJsonArray("artist") {
                                    index.artists.forEach { add(it.toJson(includeAlbums = false)) }
                                }
                            },
                        )
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element(
                "indexes",
                "lastModified" to payload.lastModified.toString(),
                "ignoredArticles" to payload.ignoredArticles,
            ) {
                for (index in payload.indices) {
                    element("index", "name" to index.name) {
                        index.artists.forEach { writeArtistXml(it, includeAlbums = false) }
                    }
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicDirectory(directory: SubsonicDirectory) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("directory") {
                put("id", directory.id)
                directory.parent?.let { put("parent", it) }
                put("name", directory.name)
                putJsonArray("child") {
                    directory.children.forEach { add(it.toJson()) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element(
                "directory",
                "id" to directory.id,
                "parent" to directory.parent,
                "name" to directory.name,
            ) {
                directory.children.forEach { writeChildXml("child", it) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicInternetRadioStations() {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("internetRadioStations") {
                putJsonArray("internetRadioStation") {}
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            appendEmptyElement("internetRadioStations")
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicMusicFolders(folders: List<SubsonicMusicFolder>) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("musicFolders") {
                putJsonArray("musicFolder") {
                    for (folder in folders) {
                        add(
                            buildJsonObject {
                                put("id", folder.id)
                                put("name", folder.name)
                            },
                        )
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("musicFolders") {
                for (folder in folders) {
                    appendEmptyElement("musicFolder", "id" to folder.id, "name" to folder.name)
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicArtists(payload: SubsonicArtistsPayload) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("artists") {
                put("ignoredArticles", payload.ignoredArticles)
                putJsonArray("index") {
                    for (index in payload.indices) {
                        add(
                            buildJsonObject {
                                put("name", index.name)
                                putJsonArray("artist") {
                                    index.artists.forEach { add(it.toJson(includeAlbums = false)) }
                                }
                            },
                        )
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("artists", "ignoredArticles" to payload.ignoredArticles) {
                for (index in payload.indices) {
                    element("index", "name" to index.name) {
                        index.artists.forEach { writeArtistXml(it, includeAlbums = false) }
                    }
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicArtist(artist: SubsonicArtistId3) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            put("artist", artist.toJson(includeAlbums = true))
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            writeArtistXml(artist, includeAlbums = true)
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicAlbumList2(albums: List<SubsonicAlbumId3>) {
    respondSubsonicAlbumListContainer("albumList2", albums, legacyAlbums = false)
}

internal suspend fun ApplicationCall.respondSubsonicAlbumList(albums: List<SubsonicAlbumId3>) {
    respondSubsonicAlbumListContainer("albumList", albums, legacyAlbums = true)
}

private suspend fun ApplicationCall.respondSubsonicAlbumListContainer(
    containerName: String,
    albums: List<SubsonicAlbumId3>,
    legacyAlbums: Boolean,
) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject(containerName) {
                putJsonArray("album") {
                    albums.forEach {
                        add(if (legacyAlbums) it.toDirectoryChild().toJson() else it.toJson(includeSongs = false))
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element(containerName) {
                albums.forEach {
                    if (legacyAlbums) writeChildXml("album", it.toDirectoryChild()) else writeAlbumXml(it, includeSongs = false)
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicAlbum(album: SubsonicAlbumId3) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            put("album", album.toJson(includeSongs = true))
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            writeAlbumXml(album, includeSongs = true)
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicSong(song: SubsonicChild) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            put("song", song.toJson())
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            writeChildXml("song", song)
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicGenres(genres: List<SubsonicGenre>) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("genres") {
                putJsonArray("genre") {
                    for (genre in genres) {
                        add(
                            buildJsonObject {
                                put("songCount", genre.songCount)
                                put("albumCount", genre.albumCount)
                                put("value", genre.value)
                            },
                        )
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("genres") {
                for (genre in genres) {
                    textElement(
                        "genre",
                        genre.value,
                        "songCount" to genre.songCount.toString(),
                        "albumCount" to genre.albumCount.toString(),
                    )
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicRandomSongs(songs: List<SubsonicChild>) {
    respondSubsonicSongContainer("randomSongs", songs)
}

internal suspend fun ApplicationCall.respondSubsonicSongsByGenre(songs: List<SubsonicChild>) {
    respondSubsonicSongContainer("songsByGenre", songs)
}

internal suspend fun ApplicationCall.respondSubsonicTopSongs(songs: List<SubsonicChild>) {
    respondSubsonicSongContainer("topSongs", songs)
}

private suspend fun ApplicationCall.respondSubsonicSongContainer(
    containerName: String,
    songs: List<SubsonicChild>,
) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject(containerName) {
                putJsonArray("song") {
                    songs.forEach { add(it.toJson()) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element(containerName) {
                songs.forEach { writeChildXml("song", it) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicLyricsList(lyrics: List<SubsonicStructuredLyrics>) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("lyricsList") {
                putJsonArray("structuredLyrics") {
                    for (item in lyrics) {
                        add(
                            buildJsonObject {
                                item.displayArtist?.let { put("displayArtist", it) }
                                item.displayTitle?.let { put("displayTitle", it) }
                                put("lang", item.lang)
                                put("synced", item.synced)
                                putJsonArray("line") {
                                    for (line in item.lines) {
                                        add(
                                            buildJsonObject {
                                                line.start?.let { put("start", it) }
                                                put("value", line.value)
                                            },
                                        )
                                    }
                                }
                            },
                        )
                    }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("lyricsList") {
                for (item in lyrics) {
                    element(
                        "structuredLyrics",
                        "displayArtist" to item.displayArtist,
                        "displayTitle" to item.displayTitle,
                        "lang" to item.lang,
                        "synced" to item.synced.toString(),
                    ) {
                        for (line in item.lines) {
                            textElement("line", line.value, "start" to line.start?.toString())
                        }
                    }
                }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicSearchResult3(result: SubsonicSearchResult3) {
    respondSubsonicSearchResultContainer("searchResult3", result, legacyAlbums = false)
}

internal suspend fun ApplicationCall.respondSubsonicSearchResult2(result: SubsonicSearchResult3) {
    respondSubsonicSearchResultContainer("searchResult2", result, legacyAlbums = true)
}

private suspend fun ApplicationCall.respondSubsonicSearchResultContainer(
    containerName: String,
    result: SubsonicSearchResult3,
    legacyAlbums: Boolean,
) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject(containerName) {
                putJsonArray("artist") {
                    result.artists.forEach { add(it.toJson(includeAlbums = false)) }
                }
                putJsonArray("album") {
                    result.albums.forEach {
                        add(if (legacyAlbums) it.toDirectoryChild().toJson() else it.toJson(includeSongs = false))
                    }
                }
                putJsonArray("song") {
                    result.songs.forEach { add(it.toJson()) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element(containerName) {
                result.artists.forEach { writeArtistXml(it, includeAlbums = false) }
                result.albums.forEach {
                    if (legacyAlbums) writeChildXml("album", it.toDirectoryChild()) else writeAlbumXml(it, includeSongs = false)
                }
                result.songs.forEach { writeChildXml("song", it) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicStarred2(starred: SubsonicStarred2) {
    respondSubsonicStarredContainer("starred2", starred, legacyAlbums = false)
}

internal suspend fun ApplicationCall.respondSubsonicStarred(starred: SubsonicStarred2) {
    respondSubsonicStarredContainer("starred", starred, legacyAlbums = true)
}

private suspend fun ApplicationCall.respondSubsonicStarredContainer(
    containerName: String,
    starred: SubsonicStarred2,
    legacyAlbums: Boolean,
) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject(containerName) {
                putJsonArray("artist") {
                    starred.artists.forEach { add(it.toJson(includeAlbums = false)) }
                }
                putJsonArray("album") {
                    starred.albums.forEach {
                        add(if (legacyAlbums) it.toDirectoryChild().toJson() else it.toJson(includeSongs = false))
                    }
                }
                putJsonArray("song") {
                    starred.songs.forEach { add(it.toJson()) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element(containerName) {
                starred.artists.forEach { writeArtistXml(it, includeAlbums = false) }
                starred.albums.forEach {
                    if (legacyAlbums) writeChildXml("album", it.toDirectoryChild()) else writeAlbumXml(it, includeSongs = false)
                }
                starred.songs.forEach { writeChildXml("song", it) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicPlaylists(playlists: List<SubsonicPlaylist>) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            putJsonObject("playlists") {
                putJsonArray("playlist") {
                    playlists.forEach { add(it.toJson(includeEntries = false)) }
                }
            }
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            element("playlists") {
                playlists.forEach { writePlaylistXml(it, includeEntries = false) }
            }
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

internal suspend fun ApplicationCall.respondSubsonicPlaylist(playlist: SubsonicPlaylist) {
    if (subsonicFormat() == "json") {
        val json = buildJsonEnvelope {
            put("playlist", playlist.toJson(includeEntries = true))
        }
        respondText(json.toString(), ContentType.Application.Json, HttpStatusCode.OK)
    } else {
        val xml = buildXmlEnvelope {
            writePlaylistXml(playlist, includeEntries = true)
        }
        respondText(xml, ContentType.Application.Xml, HttpStatusCode.OK)
    }
}

private fun buildJsonEnvelope(
    status: String = "ok",
    extra: JsonObjectBuilder.() -> Unit = {},
): JsonObject = buildJsonObject {
    putJsonObject("subsonic-response") {
        put("status", status)
        put("version", SUBSONIC_API_VERSION)
        put("type", "miusk")
        put("serverVersion", MIUSK_SERVER_VERSION)
        put("openSubsonic", true)
        extra()
    }
}

private fun SubsonicUser.toJson(): JsonObject = buildJsonObject {
    put("username", username)
    email?.let { put("email", it) }
    put("scrobblingEnabled", scrobblingEnabled)
    put("adminRole", adminRole)
    put("settingsRole", settingsRole)
    put("downloadRole", downloadRole)
    put("uploadRole", uploadRole)
    put("playlistRole", playlistRole)
    put("coverArtRole", coverArtRole)
    put("commentRole", commentRole)
    put("podcastRole", podcastRole)
    put("streamRole", streamRole)
    put("jukeboxRole", jukeboxRole)
    put("shareRole", shareRole)
    put("videoConversionRole", videoConversionRole)
}

private fun SubsonicArtistId3.toJson(includeAlbums: Boolean): JsonObject = buildJsonObject {
    put("id", id)
    put("name", name)
    coverArt?.let { put("coverArt", it) }
    put("albumCount", albumCount)
    starred?.let { put("starred", it) }
    musicBrainzId?.let { put("musicBrainzId", it) }
    sortName?.let { put("sortName", it) }
    if (includeAlbums) {
        putJsonArray("album") {
            albums.orEmpty().forEach { add(it.toJson(includeSongs = false)) }
        }
    }
}

private fun SubsonicAlbumId3.toJson(includeSongs: Boolean): JsonObject = buildJsonObject {
    put("id", id)
    put("name", name)
    artist?.let { put("artist", it) }
    artistId?.let { put("artistId", it) }
    coverArt?.let { put("coverArt", it) }
    put("songCount", songCount)
    put("duration", duration)
    put("created", created)
    starred?.let { put("starred", it) }
    playCount?.let { put("playCount", it) }
    played?.let { put("played", it) }
    year?.let { put("year", it) }
    genre?.let { put("genre", it) }
    put("isCompilation", isCompilation)
    sortName?.let { put("sortName", it) }
    displayArtist?.let { put("displayArtist", it) }
    musicBrainzId?.let { put("musicBrainzId", it) }
    put("genres", genres.toGenreJsonArray())
    put("artists", artists.toArtistRefJsonArray())
    if (includeSongs) {
        putJsonArray("song") {
            songs.orEmpty().forEach { add(it.toJson()) }
        }
    }
}

private fun SubsonicChild.toJson(): JsonObject = toJsonObject()

private fun SubsonicChild.toJsonObject(extra: JsonObjectBuilder.() -> Unit = {}): JsonObject = buildJsonObject {
    put("id", id)
    parent?.let { put("parent", it) }
    put("isDir", isDir)
    put("title", title)
    album?.let { put("album", it) }
    artist?.let { put("artist", it) }
    track?.let { put("track", it) }
    year?.let { put("year", it) }
    genre?.let { put("genre", it) }
    coverArt?.let { put("coverArt", it) }
    put("size", size)
    put("contentType", contentType)
    put("suffix", suffix)
    put("duration", duration)
    bitRate?.let { put("bitRate", it) }
    put("path", path)
    discNumber?.let { put("discNumber", it) }
    put("created", created)
    starred?.let { put("starred", it) }
    playCount?.let { put("playCount", it) }
    played?.let { put("played", it) }
    albumId?.let { put("albumId", it) }
    artistId?.let { put("artistId", it) }
    put("type", type)
    put("mediaType", mediaType)
    put("isVideo", isVideo)
    bpm?.let { put("bpm", it) }
    comment?.let { put("comment", it) }
    sortName?.let { put("sortName", it) }
    musicBrainzId?.let { put("musicBrainzId", it) }
    channelCount?.let { put("channelCount", it) }
    samplingRate?.let { put("samplingRate", it) }
    bitDepth?.let { put("bitDepth", it) }
    displayArtist?.let { put("displayArtist", it) }
    displayAlbumArtist?.let { put("displayAlbumArtist", it) }
    put("artists", artists.toArtistRefJsonArray())
    put("albumArtists", albumArtists.toArtistRefJsonArray())
    put("genres", genres.toGenreJsonArray())
    replayGain?.takeIf { it.hasAny() }?.let { rg ->
        putJsonObject("replayGain") {
            rg.trackGain?.let { put("trackGain", it) }
            rg.trackPeak?.let { put("trackPeak", it) }
            rg.albumGain?.let { put("albumGain", it) }
            rg.albumPeak?.let { put("albumPeak", it) }
        }
    }
    extra()
}

private fun SubsonicPlaylist.toJson(includeEntries: Boolean): JsonObject = buildJsonObject {
    put("id", id)
    put("name", name)
    comment?.let { put("comment", it) }
    put("owner", owner)
    put("public", public)
    put("songCount", songCount)
    put("duration", duration)
    put("created", created)
    put("changed", changed)
    coverArt?.let { put("coverArt", it) }
    if (includeEntries) {
        putJsonArray("entry") {
            entries.orEmpty().forEach { add(it.toJson()) }
        }
    }
}

private fun List<String>.toGenreJsonArray(): JsonArray = buildJsonArray {
    forEach { name ->
        add(buildJsonObject { put("name", name) })
    }
}

private fun List<SubsonicArtistRef>.toArtistRefJsonArray(): JsonArray = buildJsonArray {
    forEach { ref ->
        add(
            buildJsonObject {
                put("id", ref.id)
                put("name", ref.name)
            },
        )
    }
}

private fun buildXmlEnvelope(
    status: String = "ok",
    body: XmlBuilder.() -> Unit = {},
): String {
    val builder = XmlBuilder()
    builder.appendDeclaration()
    builder.element(
        "subsonic-response",
        "xmlns" to "http://subsonic.org/restapi",
        "status" to status,
        "version" to SUBSONIC_API_VERSION,
        "type" to "miusk",
        "serverVersion" to MIUSK_SERVER_VERSION,
        "openSubsonic" to "true",
        body = body,
    )
    return builder.toString()
}

private fun XmlBuilder.writeUserXml(user: SubsonicUser) {
    appendEmptyElement(
        "user",
        "username" to user.username,
        "email" to user.email,
        "scrobblingEnabled" to user.scrobblingEnabled.toString(),
        "adminRole" to user.adminRole.toString(),
        "settingsRole" to user.settingsRole.toString(),
        "downloadRole" to user.downloadRole.toString(),
        "uploadRole" to user.uploadRole.toString(),
        "playlistRole" to user.playlistRole.toString(),
        "coverArtRole" to user.coverArtRole.toString(),
        "commentRole" to user.commentRole.toString(),
        "podcastRole" to user.podcastRole.toString(),
        "streamRole" to user.streamRole.toString(),
        "jukeboxRole" to user.jukeboxRole.toString(),
        "shareRole" to user.shareRole.toString(),
        "videoConversionRole" to user.videoConversionRole.toString(),
    )
}

private fun XmlBuilder.writeArtistXml(
    artist: SubsonicArtistId3,
    includeAlbums: Boolean,
    tag: String = "artist",
) {
    val attrs = arrayOf(
        "id" to artist.id,
        "name" to artist.name,
        "coverArt" to artist.coverArt,
        "albumCount" to artist.albumCount.toString(),
        "starred" to artist.starred,
        "musicBrainzId" to artist.musicBrainzId,
        "sortName" to artist.sortName,
    )
    if (!includeAlbums || artist.albums.isNullOrEmpty()) {
        appendEmptyElement(tag, *attrs)
        return
    }
    element(tag, *attrs) {
        artist.albums.forEach { writeAlbumXml(it, includeSongs = false) }
    }
}

private fun XmlBuilder.writeAlbumXml(album: SubsonicAlbumId3, includeSongs: Boolean) {
    val attrs = arrayOf(
        "id" to album.id,
        "name" to album.name,
        "artist" to album.artist,
        "artistId" to album.artistId,
        "coverArt" to album.coverArt,
        "songCount" to album.songCount.toString(),
        "duration" to album.duration.toString(),
        "created" to album.created,
        "starred" to album.starred,
        "playCount" to album.playCount?.toString(),
        "played" to album.played,
        "year" to album.year?.toString(),
        "genre" to album.genre,
        "isCompilation" to album.isCompilation.toString(),
        "sortName" to album.sortName,
        "displayArtist" to album.displayArtist,
        "musicBrainzId" to album.musicBrainzId,
    )
    val hasChildren = album.genres.isNotEmpty() || album.artists.isNotEmpty() || (includeSongs && !album.songs.isNullOrEmpty())
    if (!hasChildren) {
        appendEmptyElement("album", *attrs)
        return
    }
    element("album", *attrs) {
        album.genres.forEach { g -> appendEmptyElement("genres", "name" to g) }
        album.artists.forEach { ref -> appendEmptyElement("artists", "id" to ref.id, "name" to ref.name) }
        if (includeSongs) {
            album.songs.orEmpty().forEach { writeChildXml("song", it) }
        }
    }
}

private fun XmlBuilder.writeChildXml(
    tag: String,
    child: SubsonicChild,
    vararg extraAttrs: Pair<String, String?>,
) {
    val rg = child.replayGain?.takeIf { it.hasAny() }
    val attrs = arrayOf(
        "id" to child.id,
        "parent" to child.parent,
        "isDir" to child.isDir.toString(),
        "title" to child.title,
        "album" to child.album,
        "artist" to child.artist,
        "track" to child.track?.toString(),
        "year" to child.year?.toString(),
        "genre" to child.genre,
        "coverArt" to child.coverArt,
        "size" to child.size.toString(),
        "contentType" to child.contentType,
        "suffix" to child.suffix,
        "duration" to child.duration.toString(),
        "bitRate" to child.bitRate?.toString(),
        "path" to child.path,
        "discNumber" to child.discNumber?.toString(),
        "created" to child.created,
        "starred" to child.starred,
        "playCount" to child.playCount?.toString(),
        "played" to child.played,
        "albumId" to child.albumId,
        "artistId" to child.artistId,
        "type" to child.type,
        "mediaType" to child.mediaType,
        "isVideo" to child.isVideo.toString(),
        "bpm" to child.bpm?.toString(),
        "comment" to child.comment,
        "sortName" to child.sortName,
        "musicBrainzId" to child.musicBrainzId,
        "channelCount" to child.channelCount?.toString(),
        "samplingRate" to child.samplingRate?.toString(),
        "bitDepth" to child.bitDepth?.toString(),
        "displayArtist" to child.displayArtist,
        "displayAlbumArtist" to child.displayAlbumArtist,
        *extraAttrs,
    )
    val hasChildren = child.genres.isNotEmpty() || child.artists.isNotEmpty() || child.albumArtists.isNotEmpty() || rg != null
    if (!hasChildren) {
        appendEmptyElement(tag, *attrs)
        return
    }
    element(tag, *attrs) {
        child.artists.forEach { ref -> appendEmptyElement("artists", "id" to ref.id, "name" to ref.name) }
        child.albumArtists.forEach { ref -> appendEmptyElement("albumArtists", "id" to ref.id, "name" to ref.name) }
        child.genres.forEach { g -> appendEmptyElement("genres", "name" to g) }
        rg?.let {
            appendEmptyElement(
                "replayGain",
                "trackGain" to it.trackGain?.toString(),
                "trackPeak" to it.trackPeak?.toString(),
                "albumGain" to it.albumGain?.toString(),
                "albumPeak" to it.albumPeak?.toString(),
            )
        }
    }
}

private fun XmlBuilder.writePlaylistXml(playlist: SubsonicPlaylist, includeEntries: Boolean) {
    val attrs = arrayOf(
        "id" to playlist.id,
        "name" to playlist.name,
        "comment" to playlist.comment,
        "owner" to playlist.owner,
        "public" to playlist.public.toString(),
        "songCount" to playlist.songCount.toString(),
        "duration" to playlist.duration.toString(),
        "created" to playlist.created,
        "changed" to playlist.changed,
        "coverArt" to playlist.coverArt,
    )
    if (!includeEntries || playlist.entries.isNullOrEmpty()) {
        appendEmptyElement("playlist", *attrs)
        return
    }
    element("playlist", *attrs) {
        playlist.entries.forEach { writeChildXml("entry", it) }
    }
}

private class XmlBuilder {
    private val sb = StringBuilder(256)

    fun appendDeclaration() {
        sb.append("""<?xml version="1.0" encoding="UTF-8"?>""")
    }

    fun appendEmptyElement(name: String, vararg attrs: Pair<String, String?>) {
        sb.append('<').append(name)
        appendAttrs(attrs)
        sb.append("/>")
    }

    fun element(name: String, vararg attrs: Pair<String, String?>, body: XmlBuilder.() -> Unit) {
        val childBuilder = XmlBuilder()
        childBuilder.body()
        sb.append('<').append(name)
        appendAttrs(attrs)
        if (childBuilder.sb.isEmpty()) {
            sb.append("/>")
        } else {
            sb.append('>').append(childBuilder.sb).append("</").append(name).append('>')
        }
    }

    fun textElement(name: String, text: String, vararg attrs: Pair<String, String?>) {
        sb.append('<').append(name)
        appendAttrs(attrs)
        sb.append('>')
        appendEscaped(text)
        sb.append("</").append(name).append('>')
    }

    private fun appendAttrs(attrs: Array<out Pair<String, String?>>) {
        for ((key, value) in attrs) {
            if (value == null) continue
            sb.append(' ').append(key).append("=\"")
            appendEscaped(value)
            sb.append('"')
        }
    }

    private fun appendEscaped(raw: String) {
        for (ch in raw) {
            when (ch) {
                '&' -> sb.append("&amp;")
                '<' -> sb.append("&lt;")
                '>' -> sb.append("&gt;")
                '"' -> sb.append("&quot;")
                '\'' -> sb.append("&apos;")
                '\t', '\n', '\r' -> sb.append(ch)
                else -> if (ch.code >= 0x20 && ch.code != 0xFFFE && ch.code != 0xFFFF) {
                    sb.append(ch)
                }
            }
        }
    }

    override fun toString(): String = sb.toString()
}
