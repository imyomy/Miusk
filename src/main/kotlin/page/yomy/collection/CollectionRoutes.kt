package page.yomy.collection

import page.yomy.auth.MessageResponse
import page.yomy.auth.Permission
import page.yomy.auth.currentUser
import page.yomy.auth.requirePermissions
import page.yomy.common.ValidationException
import page.yomy.common.pageLimit
import page.yomy.common.pageOffset
import io.ktor.http.HttpStatusCode
import io.ktor.http.Parameters
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.patch
import io.ktor.server.routing.post
import io.ktor.server.routing.route

fun Route.configureCollectionRoutes(collectionService: CollectionService) {
    route("/api/v1") {
        requirePermissions(Permission.LIBRARY_READ) {
            /**
             * Returns all favorited artists, albums, and tracks for the current user.
             */
            get("/favorites") {
                val principal = call.currentUser()
                call.respond(HttpStatusCode.OK, collectionService.getFavorites(principal.userId))
            }

            /**
             * Marks a track, album, or artist as favorite for the current user.
             */
            post("/favorites/{entityType}/{entityId}") {
                val principal = call.currentUser()
                val entityType = parseFavoriteEntityType(call.parameters["entityType"])
                val entityId = call.parameters["entityId"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("entityId is required")
                collectionService.star(principal.userId, entityType, entityId)
                call.respond(HttpStatusCode.OK, MessageResponse("Added to favorites"))
            }

            /**
             * Removes a track, album, or artist from the current user's favorites.
             */
            delete("/favorites/{entityType}/{entityId}") {
                val principal = call.currentUser()
                val entityType = parseFavoriteEntityType(call.parameters["entityType"])
                val entityId = call.parameters["entityId"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("entityId is required")
                collectionService.unstar(principal.userId, entityType, entityId)
                call.respond(HttpStatusCode.OK, MessageResponse("Removed from favorites"))
            }

            /**
             * Reports playback of a track (records play count and history when submission=true).
             */
            post("/scrobble") {
                val principal = call.currentUser()
                val request = call.receive<ScrobbleRequest>()
                collectionService.scrobble(principal.userId, listOf(request), principal.deviceId)
                call.respond(HttpStatusCode.OK, MessageResponse("Scrobble recorded"))
            }

            /** Submit up to 200 plays atomically. Event IDs are scoped to the current account. */
            post("/plays/history") {
                val request = call.receive<PlayBatchRequest>()
                call.respond(collectionService.submitPlays(call.currentUser(), request))
            }

            /**
             * Read history in insertion order, including late offline submissions.
             * Query: after Last processed sequence for this account, default 0
             * Query: limit Page size, default 100 and maximum 200
             */
            get("/plays/history") {
                val params = call.request.queryParameters
                val after = params.pageOffset("after")
                val limit = params.pageLimit(100)
                call.respond(collectionService.history(call.currentUser().userId, after, limit))
            }

            /**
             * Listening statistics for the signed-in account.
             * Query: granularity WEEK, MONTH or YEAR
             * Query: period ISO week (YYYY-Www), month (YYYY-MM) or year (YYYY)
             * Query: limit Entries per ranking, default 10 and maximum 50
             */
            get("/plays/reports") {
                val params = call.request.queryParameters
                call.respond(collectionService.listeningReport(
                    call.currentUser().userId, params["granularity"], params["period"], params.pageLimit(10),
                ))
            }

            /**
             * Returns deduplicated recently played tracks for the current user, ordered by last played time descending.
             */
            get("/plays/recent/tracks") {
                val principal = call.currentUser()
                val query = parsePlayStatsQuery(call.request.queryParameters)
                call.respond(
                    HttpStatusCode.OK,
                    collectionService.listRecentTracks(
                        userId = principal.userId,
                        libraryId = query.libraryId,
                        limit = query.limit,
                        offset = query.offset,
                    ),
                )
            }

            /**
             * Returns recently played albums for the current user, ordered by most recent play time descending.
             */
            get("/plays/recent/albums") {
                val principal = call.currentUser()
                val query = parsePlayStatsQuery(call.request.queryParameters)
                call.respond(
                    HttpStatusCode.OK,
                    collectionService.listRecentAlbums(
                        userId = principal.userId,
                        libraryId = query.libraryId,
                        limit = query.limit,
                        offset = query.offset,
                    ),
                )
            }

            /**
             * Returns most frequently played tracks for the current user, ordered by play count descending.
             */
            get("/plays/frequent/tracks") {
                val principal = call.currentUser()
                val query = parsePlayStatsQuery(call.request.queryParameters)
                call.respond(
                    HttpStatusCode.OK,
                    collectionService.listFrequentTracks(
                        userId = principal.userId,
                        libraryId = query.libraryId,
                        limit = query.limit,
                        offset = query.offset,
                    ),
                )
            }

            /**
             * Returns most frequently played albums for the current user, ordered by total play count descending.
             */
            get("/plays/frequent/albums") {
                val principal = call.currentUser()
                val query = parsePlayStatsQuery(call.request.queryParameters)
                call.respond(
                    HttpStatusCode.OK,
                    collectionService.listFrequentAlbums(
                        userId = principal.userId,
                        libraryId = query.libraryId,
                        limit = query.limit,
                        offset = query.offset,
                    ),
                )
            }

            /**
             * Lists playlists owned by the current user plus public playlists from other users.
             */
            get("/playlists") {
                val principal = call.currentUser()
                call.respond(HttpStatusCode.OK, collectionService.listPlaylists(principal))
            }

            /**
             * Creates a new playlist for the current user.
             */
            post("/playlists") {
                val principal = call.currentUser()
                val request = call.receive<CreatePlaylistRequest>()
                call.respond(HttpStatusCode.Created, collectionService.createPlaylist(principal, request))
            }

            /**
             * Returns a playlist summary and its ordered tracks.
             */
            get("/playlists/{id}") {
                val principal = call.currentUser()
                val playlistId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Playlist id is required")
                call.respond(HttpStatusCode.OK, collectionService.getPlaylistDetail(principal, playlistId))
            }

            /**
             * Updates playlist metadata and optionally appends or removes tracks.
             */
            patch("/playlists/{id}") {
                val principal = call.currentUser()
                val playlistId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Playlist id is required")
                val request = call.receive<UpdatePlaylistRequest>()
                call.respond(HttpStatusCode.OK, collectionService.updatePlaylist(principal, playlistId, request))
            }

            /**
             * Deletes a playlist owned by the current user.
             */
            delete("/playlists/{id}") {
                val principal = call.currentUser()
                val playlistId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Playlist id is required")
                collectionService.deletePlaylist(principal, playlistId)
                call.respond(HttpStatusCode.OK, MessageResponse("Playlist deleted"))
            }
        }
    }
}

private data class PlayStatsQuery(
    val libraryId: String?,
    val limit: Int,
    val offset: Long,
)

private fun parsePlayStatsQuery(params: Parameters): PlayStatsQuery {
    val limit = params.pageLimit(CollectionService.DEFAULT_PLAY_STATS_LIMIT)
    val offset = params.pageOffset()
    val libraryId = params["libraryId"]?.trim()?.takeIf { it.isNotEmpty() }
    return PlayStatsQuery(libraryId = libraryId, limit = limit, offset = offset)
}

private fun parseFavoriteEntityType(raw: String?): FavoriteEntityType {
    val normalized = raw?.trim()?.uppercase()
        ?: throw ValidationException("entityType is required")
    return runCatching { FavoriteEntityType.valueOf(normalized) }
        .getOrElse { throw ValidationException("Invalid entityType: $raw") }
}
