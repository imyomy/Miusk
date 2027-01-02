package page.yomy.library

import page.yomy.library.scraping.ScrapingService
import page.yomy.library.scraping.scrapingRoutes
import page.yomy.auth.MessageResponse
import page.yomy.library.metadata.metadataRoutes
import page.yomy.auth.Permission
import page.yomy.auth.SessionRepository
import page.yomy.auth.UserRepository
import page.yomy.auth.currentUser
import page.yomy.auth.requirePermissions
import page.yomy.common.ForbiddenException
import page.yomy.common.UnauthorizedException
import page.yomy.common.ValidationException
import page.yomy.common.optionalBoolean
import page.yomy.common.optionalInt
import page.yomy.common.optionalPositiveInt
import page.yomy.common.pageLimit
import page.yomy.common.pageOffset
import page.yomy.library.scanner.ScanStreamItem
import page.yomy.media.FfmpegTranscoder
import page.yomy.media.deliverAudio
import io.ktor.http.ContentType
import io.ktor.http.content.OutgoingContent
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.Parameters
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.install
import io.ktor.server.http.HttpRequestLifecycle
import io.ktor.server.http.content.LocalFileContent
import io.ktor.server.request.receive
import io.ktor.server.request.receiveText
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.head
import io.ktor.server.routing.patch
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.server.routing.route
import io.ktor.server.sse.heartbeat
import io.ktor.server.sse.sse
import io.ktor.sse.ServerSentEvent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlin.time.Duration.Companion.seconds

private val sseJson = Json {
    encodeDefaults = true
    ignoreUnknownKeys = true
}

fun Route.configureLibraryRoutes(
    libraryService: LibraryService,
    transcoder: FfmpegTranscoder,
    userRepository: UserRepository,
    sessionRepository: SessionRepository,
    ticketStore: PlaybackTicketStore = PlaybackTicketStore(),
) {
    route("/api/v1") {
        /**
         * Serves the original audio file for a short-lived playback ticket.
         * The ticket is the only credential and query parameters are ignored:
         * transcode, verification and download parameters are never applied.
         */
        route("/playback/{ticket}") {
            install(HttpRequestLifecycle) { cancelCallOnClose = true }
            suspend fun serve(call: ApplicationCall) {
                val record = call.requirePlaybackTicket(ticketStore, userRepository, sessionRepository)
                val stream = libraryService.resolveTrackStream(record.trackId)
                call.deliverAudio(
                    stream,
                    libraryService.fileLockManager,
                    transcoder,
                    Parameters.Empty,
                    cacheControl = "private, no-store",
                )
            }

            /** @ignore */
            get { serve(call) }

            /** @ignore */
            head { serve(call) }
        }

        metadataRoutes(libraryService.metadata, libraryService.artworkStore)
        scrapingRoutes(ScrapingService(libraryService.metadata, libraryService.artworkStore, pluginsDir = libraryService.pluginsDir))
        requirePermissions(Permission.LIBRARY_READ) {
            /**
             * Returns aggregate music library statistics and active scan count.
             */
            get("/library/stats") {
                call.respond(HttpStatusCode.OK, libraryService.getStats())
            }

            /**
             * Lists all configured music libraries with track counts and scanning status.
             */
            get("/libraries") {
                call.respond(HttpStatusCode.OK, libraryService.listLibraries())
            }

            /**
             * Queries tracks with optional filtering, sorting, and pagination.
             */
            get("/tracks") {
                val filter = TrackQueryFilter(
                    libraryId = call.request.queryParameters["libraryId"]?.takeIf { it.isNotBlank() },
                    albumId = call.request.queryParameters["albumId"]?.takeIf { it.isNotBlank() },
                    artistId = call.request.queryParameters["artistId"]?.takeIf { it.isNotBlank() },
                    genreId = call.request.queryParameters["genreId"]?.takeIf { it.isNotBlank() },
                    query = call.request.queryParameters["q"]?.takeIf { it.isNotBlank() },
                    fromYear = call.request.queryParameters.optionalInt("fromYear"),
                    toYear = call.request.queryParameters.optionalInt("toYear"),
                    includeMissing = call.request.queryParameters.optionalBoolean("includeMissing", false),
                    sort = call.request.queryParameters["sort"]?.takeIf { it.isNotBlank() } ?: "title",
                    descending = call.request.queryParameters["order"]?.equals("desc", ignoreCase = true) ?: false,
                    limit = call.request.queryParameters.pageLimit(50),
                    offset = call.request.queryParameters.pageOffset(),
                )
                call.respond(HttpStatusCode.OK, libraryService.queryTracks(filter))
            }

            /**
             * Returns detailed track metadata including album summary, contributor credits, genres, and lyrics.
             */
            get("/tracks/{id}") {
                val trackId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Track id is required")
                call.respond(HttpStatusCode.OK, libraryService.getTrackDetail(trackId))
            }

            /**
             * Returns all stored lyrics variants for a track.
             */
            get("/tracks/{id}/lyrics") {
                val trackId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Track id is required")
                call.respond(HttpStatusCode.OK, libraryService.getTrackLyrics(trackId))
            }

            route("/tracks/{id}/stream") {
                install(HttpRequestLifecycle) { cancelCallOnClose = true }
                suspend fun serve(call: ApplicationCall) {
                    val trackId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                        ?: throw ValidationException("Track id is required")
                    val stream = libraryService.resolveTrackStream(trackId)
                    call.deliverAudio(stream, libraryService.fileLockManager, transcoder, call.request.queryParameters)
                }

                /**
                 * Streams original audio by default. X-Miusk-Delivery indicates original or transcoded.
                 * Query: format raw, mp3 or opus
                 * Query: maxBitRate Maximum bitrate in kbps
                 * Query: timeOffset Transcode start in seconds
                 * Query: verify sha256 to request X-Miusk-Source-SHA256
                 * Response: 200 application/octet-stream [ByteArray] Audio stream with negotiated Content-Type
                 * Response: 206 application/octet-stream [ByteArray] Original byte range
                 * Response: 409 application/json [page.yomy.common.ApiErrorResponse] Source changed during delivery
                 * Response: 406 application/json [page.yomy.common.ApiErrorResponse] Unsupported quality
                 * Response: 503 application/json [page.yomy.common.ApiErrorResponse] Encoder failure
                 */
                get { serve(call) }
                /**
                 * Negotiates the same delivery headers without starting an encoder.
                 * Query: format raw, mp3 or opus
                 * Query: maxBitRate Maximum bitrate in kbps
                 * Query: timeOffset Transcode start in seconds
                 * Query: verify sha256 to request X-Miusk-Source-SHA256
                 * Response: 200 Audio headers
                 */
                head { serve(call) }
            }

            /**
             * Issues a short-lived opaque ticket bound to one track, account and login session,
             * for native media elements that cannot set Authorization headers.
             * Response: 201 application/json [page.yomy.library.PlaybackTicketResponse]
             */
            post("/tracks/{id}/playback-ticket") {
                val trackId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Track id is required")
                libraryService.resolveTrackStream(trackId)
                val principal = call.currentUser()
                val issued = ticketStore.issue(trackId, principal.userId, principal.sessionId)
                call.response.header(HttpHeaders.CacheControl, "private, no-store")
                call.respond(
                    HttpStatusCode.Created,
                    PlaybackTicketResponse(ticket = issued.ticket, expiresAt = issued.expiresAt),
                )
            }

            /**
             * Queries albums with optional artist, genre, or year filters and pagination.
             */
            get("/albums") {
                val filter = AlbumQueryFilter(
                    libraryId = call.request.queryParameters["libraryId"]?.takeIf { it.isNotBlank() },
                    artistId = call.request.queryParameters["artistId"]?.takeIf { it.isNotBlank() },
                    genreId = call.request.queryParameters["genreId"]?.takeIf { it.isNotBlank() },
                    fromYear = call.request.queryParameters.optionalInt("fromYear"),
                    toYear = call.request.queryParameters.optionalInt("toYear"),
                    year = call.request.queryParameters.optionalInt("year"),
                    sort = call.request.queryParameters["sort"]?.takeIf { it.isNotBlank() } ?: "title",
                    descending = call.request.queryParameters["order"]?.equals("desc", ignoreCase = true) ?: false,
                    limit = call.request.queryParameters.pageLimit(50),
                    offset = call.request.queryParameters.pageOffset(),
                )
                call.respond(HttpStatusCode.OK, libraryService.queryAlbums(filter))
            }

            /**
             * Returns album details including album artists, genres, and ordered track listing.
             */
            get("/albums/{id}") {
                val albumId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Album id is required")
                call.respond(HttpStatusCode.OK, libraryService.getAlbumDetail(albumId))
            }

            /**
             * Queries artists with sorting and pagination.
             */
            get("/artists") {
                val filter = ArtistQueryFilter(
                    libraryId = call.request.queryParameters["libraryId"]?.takeIf { it.isNotBlank() },
                    sort = call.request.queryParameters["sort"]?.takeIf { it.isNotBlank() } ?: "name",
                    descending = call.request.queryParameters["order"]?.equals("desc", ignoreCase = true) ?: false,
                    limit = call.request.queryParameters.pageLimit(50),
                    offset = call.request.queryParameters.pageOffset(),
                )
                call.respond(HttpStatusCode.OK, libraryService.queryArtists(filter))
            }

            /**
             * Returns artist details along with associated albums and tracks.
             */
            get("/artists/{id}") {
                val artistId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Artist id is required")
                call.respond(HttpStatusCode.OK, libraryService.getArtistDetail(artistId))
            }

            /**
             * Lists all genres with aggregated track and album counts.
             */
            get("/genres") {
                call.respond(HttpStatusCode.OK, libraryService.listGenres())
            }

            /**
             * Searches the catalog, including track metadata and active lyrics on SQLite. Supports field:value filters.
             */
            get("/search") {
                val query = call.request.queryParameters["q"].orEmpty()
                val rawType = call.request.queryParameters["type"]?.trim()?.uppercase()
                val entityType = if (!rawType.isNullOrEmpty()) {
                    runCatching { SearchEntityType.valueOf(rawType) }
                        .getOrElse { throw ValidationException("Invalid search type: $rawType") }
                } else {
                    null
                }
                val limit = call.request.queryParameters.pageLimit(30)
                val offset = call.request.queryParameters.pageOffset().takeIf { it <= Int.MAX_VALUE }?.toInt()
                    ?: throw ValidationException("Search offset exceeds maximum")
                call.respond(HttpStatusCode.OK, libraryService.search(query, entityType, limit, offset))
            }

            /**
             * Serves content-addressed cover artwork with immutable caching and ETag revalidation.
             */
            get("/artworks/{id}") { call.serveArtwork(libraryService, includeBody = true) }
            head("/artworks/{id}") { call.serveArtwork(libraryService, includeBody = false) }
        }

        requirePermissions(Permission.LIBRARY_SCAN) {
            /**
             * Lists recent scan jobs and currently active scan snapshots.
             */
            get("/libraries/scans") {
                val libraryId = call.request.queryParameters["libraryId"]?.takeIf { it.isNotBlank() }
                val limit = call.request.queryParameters.pageLimit(20)
                call.respond(HttpStatusCode.OK, libraryService.listScanJobs(libraryId, limit))
            }

            /**
             * Returns details for a specific scan job, optionally including reported issues.
             */
            get("/libraries/scans/{jobId}") {
                val jobId = call.parameters["jobId"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Scan job id is required")
                val includeIssues = call.request.queryParameters.optionalBoolean("includeIssues", true)
                val issuesLimit = call.request.queryParameters.optionalPositiveInt("issuesLimit", 200)
                call.respond(HttpStatusCode.OK, libraryService.getScanJobDetail(jobId, includeIssues, issuesLimit))
            }

            /**
             * Lists warning/error issues captured during a specific scan job.
             */
            get("/libraries/scans/{jobId}/issues") {
                val jobId = call.parameters["jobId"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Scan job id is required")
                val limit = call.request.queryParameters.pageLimit(200)
                val offset = call.request.queryParameters.pageOffset()
                call.respond(HttpStatusCode.OK, libraryService.listScanIssues(jobId, limit, offset))
            }

            /**
             * Returns current smart artist name splitting rules (separators and whitelist).
             */
            get("/libraries/settings/artist-split") {
                call.respond(HttpStatusCode.OK, libraryService.getArtistSplitConfig())
            }

            /** @ignore */
            sse("/libraries/scans/events") {
                val libraryIdFilter = call.request.queryParameters["libraryId"]?.takeIf { it.isNotBlank() }
                heartbeat {
                    period = 15.seconds
                    event = ServerSentEvent(comments = "heartbeat")
                }

                libraryService.subscribeScanEvents(libraryIdFilter).collect { item ->
                    when (item) {
                        is ScanStreamItem.Snapshot -> send(
                            ServerSentEvent(
                                data = sseJson.encodeToString(ScanEventSnapshot(item.activeScans)),
                                event = "snapshot",
                                retry = 3000L,
                            ),
                        )
                        is ScanStreamItem.Progress -> send(
                            ServerSentEvent(
                                data = sseJson.encodeToString(item.event),
                                event = "scan_progress",
                                id = "${item.event.jobId}-${item.sequence}",
                            ),
                        )
                    }
                }
            }

            /**
             * Triggers an asynchronous library scan job.
             */
            post("/libraries/{id}/scan") {
                val principal = call.currentUser()
                val libraryId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Library id is required")
                val body = call.receiveText()
                val request = if (body.isBlank()) {
                    TriggerScanRequest()
                } else {
                    try {
                        sseJson.decodeFromString<TriggerScanRequest>(body)
                    } catch (_: SerializationException) {
                        throw ValidationException("Invalid scan request payload")
                    }
                }
                call.respond(HttpStatusCode.Accepted, libraryService.triggerScan(libraryId, request, principal))
            }

            /**
             * Requests cancellation of an active scan job for a library.
             */
            post("/libraries/{id}/scan/cancel") {
                val libraryId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Library id is required")
                libraryService.cancelScan(libraryId)
                call.respond(HttpStatusCode.OK, MessageResponse("Scan cancellation requested"))
            }
        }

        requirePermissions(Permission.SYSTEM_ADMIN) {
            /** Rebuilds the search index from all libraries without reading audio files. */
            post("/library/search/rebuild") {
                libraryService.rebuildSearchIndex()
                call.respond(HttpStatusCode.OK, MessageResponse("Search index rebuilt"))
            }

            /**
             * Registers a new music library root directory.
             */
            post("/libraries") {
                val request = call.receive<CreateLibraryRequest>()
                call.respond(HttpStatusCode.Created, libraryService.createLibrary(request))
            }

            /**
             * Updates a music library's name, root path, readonly flag, or enabled status.
             */
            patch("/libraries/{id}") {
                val libraryId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Library id is required")
                val request = call.receive<UpdateLibraryRequest>()
                call.respond(HttpStatusCode.OK, libraryService.updateLibrary(libraryId, request))
            }

            /**
             * Deletes a music library and removes its indexed catalog entries (files on disk are untouched).
             */
            delete("/libraries/{id}") {
                val libraryId = call.parameters["id"]?.takeIf { it.isNotBlank() }
                    ?: throw ValidationException("Library id is required")
                libraryService.deleteLibrary(libraryId)
                call.respond(HttpStatusCode.OK, MessageResponse("Library deleted"))
            }

            /**
             * Updates smart artist name splitting rules used during future scans.
             */
            put("/libraries/settings/artist-split") {
                val config = call.receive<ArtistSplitConfig>()
                call.respond(HttpStatusCode.OK, libraryService.updateArtistSplitConfig(config))
            }
        }
    }
}

private suspend fun ApplicationCall.serveArtwork(libraryService: LibraryService, includeBody: Boolean) {
    val artworkId = parameters["id"]?.takeIf { it.isNotBlank() }
        ?: throw ValidationException("Artwork id is required")
    val resolved = libraryService.resolveArtwork(artworkId)
    val safeMime = ArtworkStore.normalizeSafeMimeOrNull(resolved.record.mimeType)
    val maxSide = when (val size = request.queryParameters["size"]) {
        null -> if (request.queryParameters["thumbnail"] == "true") 128 else null
        "128" -> 128
        "384" -> 384
        else -> throw ValidationException("Unsupported artwork size: $size")
    }
    val ifNoneMatch = request.headers[HttpHeaders.IfNoneMatch]
    val variant = if (safeMime != null && maxSide != null) {
        resolveCoverArtVariant(
            path = resolved.path,
            maxSide = maxSide,
            contentHash = resolved.record.contentHash,
            cache = libraryService.artworkThumbnails,
            ifNoneMatch = ifNoneMatch,
        )
    } else {
        val etag = artworkBaseEtag(resolved.record.contentHash)
        if (ifNoneMatchMatches(ifNoneMatch, etag)) {
            CoverArtVariant.NotModified(etag)
        } else {
            CoverArtVariant.Original(etag)
        }
    }
    response.header(HttpHeaders.ETag, variant.etag)
    response.header(HttpHeaders.CacheControl, "private, max-age=31536000, immutable")
    response.header("X-Content-Type-Options", "nosniff")
    response.header("Content-Security-Policy", "default-src 'none'; sandbox")
    if (variant is CoverArtVariant.NotModified) {
        respond(HttpStatusCode.NotModified)
        return
    }
    if (variant is CoverArtVariant.Thumbnail) {
        val contentType = ContentType.parse(variant.artwork.mimeType)
        if (!includeBody) {
            respond(
                object : OutgoingContent.NoContent() {
                    override val status: HttpStatusCode = HttpStatusCode.OK
                    override val contentType: ContentType = contentType
                    override val contentLength: Long = variant.artwork.bytes.size.toLong()
                },
            )
            return
        }
        respondBytes(variant.artwork.bytes, contentType, HttpStatusCode.OK)
        return
    }
    val contentType = if (safeMime != null) {
        parseContentTypeSafe(safeMime, ContentType.Application.OctetStream)
    } else {
        response.header(HttpHeaders.ContentDisposition, "attachment")
        ContentType.Application.OctetStream
    }
    if (!includeBody) {
        val contentLength = withContext(Dispatchers.IO) {
            runCatching { java.nio.file.Files.size(resolved.path) }.getOrDefault(0L)
        }
        respond(
            object : OutgoingContent.NoContent() {
                override val status: HttpStatusCode = HttpStatusCode.OK
                override val contentType: ContentType = contentType
                override val contentLength: Long = contentLength
            },
        )
        return
    }
    respond(LocalFileContent(resolved.path.toFile(), contentType))
}

private fun parseContentTypeSafe(raw: String, fallback: ContentType): ContentType =
    runCatching { ContentType.parse(raw) }.getOrDefault(fallback)

private suspend fun ApplicationCall.requirePlaybackTicket(
    store: PlaybackTicketStore,
    userRepository: UserRepository,
    sessionRepository: SessionRepository,
): PlaybackTicketRecord {
    val ticket = parameters["ticket"]?.takeIf { it.isNotBlank() }
        ?: throw UnauthorizedException("Invalid or expired playback ticket", "PLAYBACK_TICKET_INVALID")
    val record = store.resolve(ticket)
        ?: throw UnauthorizedException("Invalid or expired playback ticket", "PLAYBACK_TICKET_INVALID")
    val now = System.currentTimeMillis()
    val session = sessionRepository.findById(record.sessionId)
    if (session == null || session.userId != record.userId || session.revokedAt != null || session.expiresAt <= now) {
        throw UnauthorizedException("Playback session is no longer valid", "PLAYBACK_TICKET_INVALID")
    }
    val user = userRepository.findById(record.userId)
    if (user == null || !user.isActive) {
        throw UnauthorizedException("Playback account is no longer active", "PLAYBACK_TICKET_INVALID")
    }
    if (Permission.LIBRARY_READ !in user.role.permissions) {
        throw ForbiddenException("Missing required permissions")
    }
    return record
}
