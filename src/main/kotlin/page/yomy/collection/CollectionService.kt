package page.yomy.collection

import page.yomy.auth.UserPrincipal
import page.yomy.auth.UserRole
import page.yomy.common.ForbiddenException
import page.yomy.common.NotFoundApiException
import page.yomy.common.ValidationException
import page.yomy.library.LibraryCatalogRepository
import page.yomy.library.PageResult
import page.yomy.library.toResponse

class CollectionService(
    private val collectionRepository: CollectionRepository,
    private val catalogRepository: LibraryCatalogRepository,
) {
    companion object {
        const val DEFAULT_PLAY_STATS_LIMIT = 20
        const val MAX_PLAY_STATS_LIMIT = 100
    }
    suspend fun getFavorites(userId: String): FavoritesResponse {
        val artistIds = collectionRepository.listStarredIds(userId, FavoriteEntityType.ARTIST)
        val albumIds = collectionRepository.listStarredIds(userId, FavoriteEntityType.ALBUM)
        val trackIds = collectionRepository.listStarredIds(userId, FavoriteEntityType.TRACK)
        return FavoritesResponse(
            artists = catalogRepository.getArtistsByIds(artistIds).map { it.toResponse() },
            albums = catalogRepository.getAlbumsByIds(albumIds).map { it.toResponse() },
            tracks = catalogRepository.getTracksByIds(trackIds).map { it.toResponse() },
        )
    }

    suspend fun star(userId: String, entityType: FavoriteEntityType, entityId: String) {
        ensureEntityExists(entityType, entityId)
        collectionRepository.star(userId, entityType, listOf(entityId))
    }

    suspend fun unstar(userId: String, entityType: FavoriteEntityType, entityId: String) {
        collectionRepository.unstar(userId, entityType, listOf(entityId))
    }

    suspend fun submitPlays(principal: UserPrincipal, request: PlayBatchRequest): PlayBatchResponse {
        if (request.expectedUserId != null && request.expectedUserId != principal.userId) {
            throw ForbiddenException("Playback belongs to a different account")
        }
        if (request.events.size !in 1..200) throw ValidationException("Expected 1 to 200 events")
        if (request.source == PlaySource.SCROBBLE) throw ValidationException("Invalid client source")
        val events = request.events.map { it.toHistoryItem(request.source, principal.deviceId) }
        return PlayBatchResponse(collectionRepository.recordPlays(principal.userId, events))
    }

    suspend fun listeningReport(userId: String, granularity: String?, period: String?, limit: Int): ListeningReportResponse {
        val unit = ListeningReportGranularity.entries.firstOrNull { it.name.equals(granularity, ignoreCase = true) }
            ?: throw ValidationException("granularity must be WEEK, MONTH or YEAR")
        return collectionRepository.listeningReport(
            userId, unit, period ?: throw ValidationException("period is required"), limit.coerceAtMost(50),
        )
    }

    suspend fun history(userId: String, after: Long, limit: Int): PlayHistoryPage {
        if (after < 0 || limit <= 0) throw ValidationException("Invalid history cursor or limit")
        return collectionRepository.history(userId, after, limit.coerceAtMost(200))
    }

    suspend fun scrobble(userId: String, requests: List<ScrobbleRequest>, deviceId: String? = null) {
        if (requests.size !in 1..200) throw ValidationException("Expected 1 to 200 scrobbles")
        val events = requests.mapNotNull { request ->
            val trackId = request.trackId.trim()
            val time = request.playedAtMs
            if (trackId.isEmpty() || (time != null && time !in 1..MAX_PLAY_TIME_MS)) throw ValidationException("Invalid scrobble")
            if (!request.submission) {
                if (catalogRepository.getTrackById(trackId)?.let { it.missingSince == null } != true) {
                    throw NotFoundApiException("Track not found", "TRACK_NOT_FOUND")
                }
                return@mapNotNull null
            }
            // External clients can only identify a retry when they supply the original timestamp.
            PlayHistoryItem(0, time?.let { "scrobble:$trackId:$it" }, trackId, time, null, null, null,
                PlaySource.SCROBBLE, deviceId)
        }
        if (events.isNotEmpty()) collectionRepository.recordPlays(userId, events)
    }

    suspend fun listRecentTracks(
        userId: String,
        libraryId: String? = null,
        limit: Int = DEFAULT_PLAY_STATS_LIMIT,
        offset: Long = 0L,
    ): PlayedTrackPageResponse {
        val safeLimit = limit.coerceIn(1, MAX_PLAY_STATS_LIMIT)
        val safeOffset = offset.coerceAtLeast(0L)
        val page = collectionRepository.listRecentTrackPlays(userId, libraryId, safeLimit, safeOffset)
        return hydratePlayedTracks(page, safeLimit, safeOffset)
    }

    suspend fun listFrequentTracks(
        userId: String,
        libraryId: String? = null,
        limit: Int = DEFAULT_PLAY_STATS_LIMIT,
        offset: Long = 0L,
    ): PlayedTrackPageResponse {
        val safeLimit = limit.coerceIn(1, MAX_PLAY_STATS_LIMIT)
        val safeOffset = offset.coerceAtLeast(0L)
        val page = collectionRepository.listFrequentTrackPlays(userId, libraryId, safeLimit, safeOffset)
        return hydratePlayedTracks(page, safeLimit, safeOffset)
    }

    suspend fun listRecentAlbums(
        userId: String,
        libraryId: String? = null,
        limit: Int = DEFAULT_PLAY_STATS_LIMIT,
        offset: Long = 0L,
    ): PlayedAlbumPageResponse {
        val safeLimit = limit.coerceIn(1, MAX_PLAY_STATS_LIMIT)
        val safeOffset = offset.coerceAtLeast(0L)
        val page = collectionRepository.listRecentAlbumPlays(userId, libraryId, safeLimit, safeOffset)
        return hydratePlayedAlbums(page, safeLimit, safeOffset)
    }

    suspend fun listFrequentAlbums(
        userId: String,
        libraryId: String? = null,
        limit: Int = DEFAULT_PLAY_STATS_LIMIT,
        offset: Long = 0L,
    ): PlayedAlbumPageResponse {
        val safeLimit = limit.coerceIn(1, MAX_PLAY_STATS_LIMIT)
        val safeOffset = offset.coerceAtLeast(0L)
        val page = collectionRepository.listFrequentAlbumPlays(userId, libraryId, safeLimit, safeOffset)
        return hydratePlayedAlbums(page, safeLimit, safeOffset)
    }

    private suspend fun hydratePlayedTracks(
        page: PageResult<TrackPlayEntry>,
        limit: Int,
        offset: Long,
    ): PlayedTrackPageResponse {
        if (page.items.isEmpty()) {
            return PlayedTrackPageResponse(
                items = emptyList(),
                total = page.total,
                limit = limit,
                offset = offset,
            )
        }
        val tracksById = catalogRepository
            .getTracksByIds(page.items.map { it.trackId })
            .associateBy { it.id }
        val albumIds = tracksById.values.mapNotNull { it.albumId }.distinct()
        val albumTitlesById = catalogRepository
            .getAlbumsByIds(albumIds)
            .associate { it.id to it.title }
        val items = page.items.mapNotNull { entry ->
            val track = tracksById[entry.trackId] ?: return@mapNotNull null
            PlayedTrackResponse(
                track = track.toResponse(),
                albumTitle = track.albumId?.let { albumTitlesById[it] },
                playCount = entry.playCount,
                lastPlayedAt = entry.lastPlayedAt,
            )
        }
        return PlayedTrackPageResponse(
            items = items,
            total = page.total,
            limit = limit,
            offset = offset,
        )
    }

    private suspend fun hydratePlayedAlbums(
        page: PageResult<AlbumPlayEntry>,
        limit: Int,
        offset: Long,
    ): PlayedAlbumPageResponse {
        if (page.items.isEmpty()) {
            return PlayedAlbumPageResponse(
                items = emptyList(),
                total = page.total,
                limit = limit,
                offset = offset,
            )
        }
        val albumsById = catalogRepository
            .getAlbumsByIds(page.items.map { it.albumId })
            .associateBy { it.id }
        val items = page.items.mapNotNull { entry ->
            val album = albumsById[entry.albumId] ?: return@mapNotNull null
            PlayedAlbumResponse(
                album = album.toResponse(),
                playCount = entry.playCount,
                lastPlayedAt = entry.lastPlayedAt,
            )
        }
        return PlayedAlbumPageResponse(
            items = items,
            total = page.total,
            limit = limit,
            offset = offset,
        )
    }

    suspend fun listPlaylists(principal: UserPrincipal): PlaylistListResponse {
        val playlists = collectionRepository.listVisiblePlaylists(viewerUserId = principal.userId)
        val summaries = collectionRepository.summarizePlaylists(playlists)
        return PlaylistListResponse(playlists = summaries.map { it.toResponse() })
    }

    suspend fun getPlaylistDetail(principal: UserPrincipal, playlistId: String): PlaylistDetailResponse {
        val playlist = collectionRepository.findPlaylistById(playlistId)
            ?: throw NotFoundApiException("Playlist not found", "PLAYLIST_NOT_FOUND")
        if (!playlist.isPublic && playlist.ownerUserId != principal.userId && principal.role != UserRole.ADMIN) {
            throw ForbiddenException("You do not have access to this playlist", "PLAYLIST_FORBIDDEN")
        }
        val summary = collectionRepository.summarizePlaylists(listOf(playlist)).single()
        val entries = collectionRepository.listPlaylistTrackEntries(playlistId)
        val tracksMap = catalogRepository.getTracksByIds(entries.map { it.trackId }.distinct()).associateBy { it.id }
        val orderedTracks = entries.mapNotNull { tracksMap[it.trackId]?.toResponse() }
        return PlaylistDetailResponse(
            playlist = summary.toResponse(),
            tracks = orderedTracks,
        )
    }

    suspend fun createPlaylist(principal: UserPrincipal, request: CreatePlaylistRequest): PlaylistDetailResponse {
        val name = request.name.trim()
        if (name.isEmpty() || name.length > 255) {
            throw ValidationException("Playlist name must be between 1 and 255 characters")
        }
        val comment = request.comment?.trim()?.takeIf { it.isNotEmpty() }
        val validTrackIds = filterExistingTrackIds(request.trackIds)
        val created = collectionRepository.createPlaylist(
            ownerUserId = principal.userId,
            name = name,
            comment = comment,
            isPublic = request.isPublic,
            trackIds = validTrackIds,
        )
        return getPlaylistDetail(principal, created.id)
    }

    suspend fun updatePlaylist(
        principal: UserPrincipal,
        playlistId: String,
        request: UpdatePlaylistRequest,
    ): PlaylistDetailResponse {
        val existing = collectionRepository.findPlaylistById(playlistId)
            ?: throw NotFoundApiException("Playlist not found", "PLAYLIST_NOT_FOUND")
        if (existing.ownerUserId != principal.userId && principal.role != UserRole.ADMIN) {
            throw ForbiddenException("Only the playlist owner can modify this playlist", "PLAYLIST_FORBIDDEN")
        }
        val name = request.name?.trim()?.also {
            if (it.isEmpty() || it.length > 255) {
                throw ValidationException("Playlist name must be between 1 and 255 characters")
            }
        }
        val validAddIds = filterExistingTrackIds(request.addTrackIds)
        collectionRepository.updatePlaylist(
            playlistId = playlistId,
            name = name,
            comment = request.comment,
            isPublic = request.isPublic,
            addTrackIds = validAddIds,
            removePositions = request.removePositions,
        ) ?: throw NotFoundApiException("Playlist not found", "PLAYLIST_NOT_FOUND")
        return getPlaylistDetail(principal, playlistId)
    }

    suspend fun deletePlaylist(principal: UserPrincipal, playlistId: String) {
        val existing = collectionRepository.findPlaylistById(playlistId)
            ?: throw NotFoundApiException("Playlist not found", "PLAYLIST_NOT_FOUND")
        if (existing.ownerUserId != principal.userId && principal.role != UserRole.ADMIN) {
            throw ForbiddenException("Only the playlist owner can delete this playlist", "PLAYLIST_FORBIDDEN")
        }
        collectionRepository.deletePlaylist(playlistId)
    }

    private suspend fun ensureEntityExists(entityType: FavoriteEntityType, entityId: String) {
        val exists = when (entityType) {
            FavoriteEntityType.TRACK -> catalogRepository.getTrackById(entityId)?.let { it.missingSince == null } ?: false
            FavoriteEntityType.ALBUM -> catalogRepository.getAlbumById(entityId) != null
            FavoriteEntityType.ARTIST -> catalogRepository.getArtistById(entityId) != null
        }
        if (!exists) {
            val (message, code) = when (entityType) {
                FavoriteEntityType.TRACK -> "Track not found" to "TRACK_NOT_FOUND"
                FavoriteEntityType.ALBUM -> "Album not found" to "ALBUM_NOT_FOUND"
                FavoriteEntityType.ARTIST -> "Artist not found" to "ARTIST_NOT_FOUND"
            }
            throw NotFoundApiException(message, code)
        }
    }

    private suspend fun filterExistingTrackIds(rawIds: List<String>): List<String> {
        if (rawIds.isEmpty()) return emptyList()
        val existingIds = catalogRepository.getTracksByIds(rawIds.distinct()).map { it.id }.toSet()
        return rawIds.filter { it in existingIds }
    }
}
