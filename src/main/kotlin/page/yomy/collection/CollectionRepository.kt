package page.yomy.collection

import page.yomy.auth.UsersTable
import page.yomy.common.ConflictException
import page.yomy.common.NotFoundApiException
import page.yomy.db.DatabaseManager
import page.yomy.library.AlbumsTable
import page.yomy.library.PageResult
import page.yomy.library.TracksTable
import org.jetbrains.exposed.v1.core.Case
import org.jetbrains.exposed.v1.core.Op
import org.jetbrains.exposed.v1.core.ResultRow
import org.jetbrains.exposed.v1.core.SortOrder
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.countDistinct
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.greater
import org.jetbrains.exposed.v1.core.inList
import org.jetbrains.exposed.v1.core.inSubQuery
import org.jetbrains.exposed.v1.core.innerJoin
import org.jetbrains.exposed.v1.core.isNotNull
import org.jetbrains.exposed.v1.core.isNull
import org.jetbrains.exposed.v1.core.max
import org.jetbrains.exposed.v1.core.or
import org.jetbrains.exposed.v1.core.plus
import org.jetbrains.exposed.v1.core.sum
import org.jetbrains.exposed.v1.jdbc.batchInsert
import org.jetbrains.exposed.v1.jdbc.batchUpsert
import org.jetbrains.exposed.v1.jdbc.deleteWhere
import org.jetbrains.exposed.v1.jdbc.insert
import org.jetbrains.exposed.v1.jdbc.select
import org.jetbrains.exposed.v1.jdbc.selectAll
import org.jetbrains.exposed.v1.jdbc.update
import java.util.UUID

interface CollectionRepository {
    suspend fun star(
        userId: String,
        entityType: FavoriteEntityType,
        entityIds: List<String>,
        nowMs: Long = System.currentTimeMillis(),
    )

    suspend fun unstar(
        userId: String,
        entityType: FavoriteEntityType,
        entityIds: List<String>,
    )

    suspend fun listStarredIds(userId: String, entityType: FavoriteEntityType): List<String>

    suspend fun getStarredTimestamps(
        userId: String,
        entityType: FavoriteEntityType,
        entityIds: List<String>,
    ): Map<String, Long>

    suspend fun listStarredAlbumIds(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): List<String>

    suspend fun recordPlays(userId: String, events: List<PlayHistoryItem>): List<PlayHistoryItem>
    suspend fun listeningReport(userId: String, granularity: ListeningReportGranularity, period: String, limit: Int): ListeningReportResponse
    suspend fun history(userId: String, after: Long, limit: Int): PlayHistoryPage

    suspend fun getTrackPlayStats(userId: String, trackIds: List<String>): Map<String, TrackPlayStat>

    suspend fun getAlbumPlayStats(userId: String, albumIds: List<String>): Map<String, AlbumPlayStat>

    suspend fun listFrequentAlbumIds(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): List<String>

    suspend fun listRecentAlbumIds(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): List<String>

    suspend fun listRecentTrackPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<TrackPlayEntry>

    suspend fun listFrequentTrackPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<TrackPlayEntry>

    suspend fun listRecentAlbumPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<AlbumPlayEntry>

    suspend fun listFrequentAlbumPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<AlbumPlayEntry>

    suspend fun listVisiblePlaylists(viewerUserId: String, ownerUserIdFilter: String? = null): List<PlaylistRecord>

    suspend fun findPlaylistById(playlistId: String): PlaylistRecord?

    suspend fun createPlaylist(
        ownerUserId: String,
        name: String,
        comment: String?,
        isPublic: Boolean,
        trackIds: List<String>,
        nowMs: Long = System.currentTimeMillis(),
    ): PlaylistRecord

    suspend fun replacePlaylistTracks(
        playlistId: String,
        name: String?,
        trackIds: List<String>,
        nowMs: Long = System.currentTimeMillis(),
    ): PlaylistRecord?

    suspend fun updatePlaylist(
        playlistId: String,
        name: String?,
        comment: String?,
        isPublic: Boolean?,
        addTrackIds: List<String>,
        removePositions: List<Int>,
        nowMs: Long = System.currentTimeMillis(),
    ): PlaylistRecord?

    suspend fun deletePlaylist(playlistId: String): Boolean

    suspend fun listPlaylistTrackEntries(playlistId: String): List<PlaylistTrackEntry>

    suspend fun summarizePlaylists(playlists: List<PlaylistRecord>): List<PlaylistSummary>
}

class ExposedCollectionRepository(
    private val db: DatabaseManager,
) : CollectionRepository {

    override suspend fun star(
        userId: String,
        entityType: FavoriteEntityType,
        entityIds: List<String>,
        nowMs: Long,
    ) {
        val uniqueIds = entityIds.distinct()
        if (uniqueIds.isEmpty()) return
        db.dbWrite {
            uniqueIds.chunked(500).forEach { chunk ->
                UserFavoritesTable.batchUpsert(chunk, shouldReturnGeneratedValues = false) { entityId ->
                    this[UserFavoritesTable.userId] = userId
                    this[UserFavoritesTable.entityType] = entityType.name
                    this[UserFavoritesTable.entityId] = entityId
                    this[UserFavoritesTable.starredAt] = nowMs
                }
            }
        }
    }

    override suspend fun unstar(
        userId: String,
        entityType: FavoriteEntityType,
        entityIds: List<String>,
    ) {
        val uniqueIds = entityIds.distinct()
        if (uniqueIds.isEmpty()) return
        db.dbWrite {
            uniqueIds.chunked(500).forEach { chunk ->
                UserFavoritesTable.deleteWhere {
                    (UserFavoritesTable.userId eq userId) and
                        (UserFavoritesTable.entityType eq entityType.name) and
                        (UserFavoritesTable.entityId inList chunk)
                }
            }
        }
    }

    override suspend fun listStarredIds(userId: String, entityType: FavoriteEntityType): List<String> = db.dbRead {
        UserFavoritesTable
            .select(UserFavoritesTable.entityId)
            .where {
                (UserFavoritesTable.userId eq userId) and
                    (UserFavoritesTable.entityType eq entityType.name)
            }
            .orderBy(UserFavoritesTable.starredAt to SortOrder.DESC)
            .map { it[UserFavoritesTable.entityId] }
    }

    override suspend fun getStarredTimestamps(
        userId: String,
        entityType: FavoriteEntityType,
        entityIds: List<String>,
    ): Map<String, Long> {
        val uniqueIds = entityIds.distinct()
        if (uniqueIds.isEmpty()) return emptyMap()
        return db.dbRead {
            val result = mutableMapOf<String, Long>()
            uniqueIds.chunked(500).forEach { chunk ->
                UserFavoritesTable
                    .select(UserFavoritesTable.entityId, UserFavoritesTable.starredAt)
                    .where {
                        (UserFavoritesTable.userId eq userId) and
                            (UserFavoritesTable.entityType eq entityType.name) and
                            (UserFavoritesTable.entityId inList chunk)
                    }
                    .forEach { row ->
                        result[row[UserFavoritesTable.entityId]] = row[UserFavoritesTable.starredAt]
                    }
            }
            result
        }
    }

    override suspend fun listStarredAlbumIds(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): List<String> = db.dbRead {
        val base = (UserFavoritesTable.userId eq userId) and
            (UserFavoritesTable.entityType eq FavoriteEntityType.ALBUM.name)
        val condition = if (libraryId != null) {
            val libraryAlbumIds = TracksTable
                .select(TracksTable.albumId)
                .where {
                    (TracksTable.libraryId eq libraryId) and
                        TracksTable.missingSince.isNull() and
                        TracksTable.albumId.isNotNull()
                }
            base and (UserFavoritesTable.entityId inSubQuery libraryAlbumIds)
        } else {
            base
        }
        UserFavoritesTable
            .select(UserFavoritesTable.entityId)
            .where { condition }
            .orderBy(UserFavoritesTable.starredAt to SortOrder.DESC)
            .limit(limit.coerceIn(1, 500))
            .offset(offset.coerceAtLeast(0L))
            .map { it[UserFavoritesTable.entityId] }
    }

    private fun ResultRow.historyItem() = with(PlayHistoryTable) {
        PlayHistoryItem(
            get(sequence)!!, get(eventId), get(trackId), get(playedAt).takeIf { it > 0 },
            get(timeZone), get(localDate), get(listenedMs), get(playSource)?.let(PlaySource::valueOf), get(deviceId),
        )
    }

    override suspend fun listeningReport(
        userId: String, granularity: ListeningReportGranularity, period: String, limit: Int,
    ) = db.dbRead { buildListeningReport(userId, granularity, period, limit) }

    override suspend fun history(userId: String, after: Long, limit: Int): PlayHistoryPage = db.dbRead {
        val rows = PlayHistoryTable.selectAll().where {
            (PlayHistoryTable.userId eq userId) and (PlayHistoryTable.sequence greater after)
        }.orderBy(PlayHistoryTable.sequence to SortOrder.ASC).limit(limit + 1).map { it.historyItem() }
        val page = rows.take(limit).withCatalogIds()
        PlayHistoryPage(page, page.lastOrNull()?.sequence ?: after, rows.size > limit)
    }

    override suspend fun recordPlays(userId: String, events: List<PlayHistoryItem>) = db.dbWrite {
        val keys = events.mapNotNull { it.eventId }.distinct()
        val known = if (keys.isEmpty()) mutableMapOf<String, PlayHistoryItem>() else PlayHistoryTable.selectAll().where {
            (PlayHistoryTable.userId eq userId) and (PlayHistoryTable.eventId inList keys)
        }.associateByTo(mutableMapOf(), { it[PlayHistoryTable.eventId]!! }, { it.historyItem() })
        val ids = events.map { it.trackId }.distinct()
        val tracks = TracksTable.select(TracksTable.id).where { TracksTable.id inList ids }
            .mapTo(mutableSetOf()) { it[TracksTable.id] }
        val maxSequence = PlayHistoryTable.sequence.max()
        var cursor = PlayHistoryTable.select(maxSequence).where { PlayHistoryTable.userId eq userId }
            .single()[maxSequence] ?: 0L
        val toInsert = mutableListOf<PlayHistoryItem>()
        val results = events.map { event ->
            val previous = event.eventId?.let(known::get)
            if (previous != null) {
                if (previous.trackId != event.trackId || previous.playedAtMs != event.playedAtMs) {
                    throw ConflictException("Event id already used for a different play", "PLAY_EVENT_CONFLICT")
                }
                return@map previous
            }
            val trackId = event.trackId
            if (trackId !in tracks) throw NotFoundApiException("Track not found", "TRACK_NOT_FOUND")
            val saved = event.copy(sequence = ++cursor)
            event.eventId?.let { known[it] = saved }
            toInsert += saved
            saved
        }
        if (toInsert.isNotEmpty()) {
            PlayHistoryTable.batchInsert(toInsert, shouldReturnGeneratedValues = false) { event ->
                this[PlayHistoryTable.id] = UUID.randomUUID().toString()
                this[PlayHistoryTable.userId] = userId
                this[PlayHistoryTable.trackId] = event.trackId
                // The legacy column is non-null; zero means no occurrence time was supplied.
                this[PlayHistoryTable.playedAt] = event.playedAtMs ?: 0L
                this[PlayHistoryTable.sequence] = event.sequence
                this[PlayHistoryTable.eventId] = event.eventId
                this[PlayHistoryTable.timeZone] = event.timeZone
                this[PlayHistoryTable.localDate] = event.localDate
                this[PlayHistoryTable.listenedMs] = event.listenedMs
                this[PlayHistoryTable.playSource] = event.source?.name
                this[PlayHistoryTable.deviceId] = event.deviceId
            }
            incrementPlayCounts(userId, toInsert)
        }
        results.withCatalogIds()
    }

    private fun incrementPlayCounts(userId: String, events: List<PlayHistoryItem>) {
        val deltas = events.groupBy { it.trackId }.mapValues { (_, plays) ->
            plays.size to plays.maxOf { it.playedAtMs ?: 0L }
        }
        val count = UserTrackPlaysTable.playCount
        val latest = UserTrackPlaysTable.lastPlayedAt
        UserTrackPlaysTable.batchUpsert(
            deltas.entries,
            onUpdate = { update ->
                val incoming = insertValue(latest)
                update[count] = count + insertValue(count)
                update[latest] = Case().When(latest greater incoming, latest).Else(incoming)
            },
            shouldReturnGeneratedValues = false,
        ) { (id, delta) ->
            this[UserTrackPlaysTable.userId] = userId
            this[UserTrackPlaysTable.trackId] = id
            this[count] = delta.first
            this[latest] = delta.second
        }
    }

    override suspend fun getTrackPlayStats(
        userId: String,
        trackIds: List<String>,
    ): Map<String, TrackPlayStat> {
        val uniqueIds = trackIds.distinct()
        if (uniqueIds.isEmpty()) return emptyMap()
        return db.dbRead {
            val result = mutableMapOf<String, TrackPlayStat>()
            uniqueIds.chunked(500).forEach { chunk ->
                UserTrackPlaysTable
                    .selectAll()
                    .where {
                        (UserTrackPlaysTable.userId eq userId) and
                            (UserTrackPlaysTable.trackId inList chunk)
                    }
                    .forEach { row ->
                        result[row[UserTrackPlaysTable.trackId]] = TrackPlayStat(
                            playCount = row[UserTrackPlaysTable.playCount],
                            lastPlayedAt = row[UserTrackPlaysTable.lastPlayedAt].takeIf { it > 0 },
                        )
                    }
            }
            result
        }
    }

    override suspend fun getAlbumPlayStats(
        userId: String,
        albumIds: List<String>,
    ): Map<String, AlbumPlayStat> {
        val uniqueIds = albumIds.distinct()
        if (uniqueIds.isEmpty()) return emptyMap()
        val sumPlays = UserTrackPlaysTable.playCount.sum()
        val maxPlayed = UserTrackPlaysTable.lastPlayedAt.max()
        return db.dbRead {
            val result = mutableMapOf<String, AlbumPlayStat>()
            uniqueIds.chunked(500).forEach { chunk ->
                UserTrackPlaysTable
                    .innerJoin(TracksTable, { trackId }, { id })
                    .select(TracksTable.albumId, sumPlays, maxPlayed)
                    .where {
                        (UserTrackPlaysTable.userId eq userId) and
                            (TracksTable.albumId inList chunk) and
                            TracksTable.missingSince.isNull()
                    }
                    .groupBy(TracksTable.albumId)
                    .forEach { row ->
                        val albumId = row[TracksTable.albumId] ?: return@forEach
                        val count = row[sumPlays] ?: 0
                        val lastPlayed = row[maxPlayed]?.takeIf { it > 0 }
                        if (count > 0) {
                            result[albumId] = AlbumPlayStat(playCount = count, lastPlayedAt = lastPlayed)
                        }
                    }
            }
            result
        }
    }

    override suspend fun listFrequentAlbumIds(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): List<String> = db.dbRead {
        val sumPlays = UserTrackPlaysTable.playCount.sum()
        val maxPlayed = UserTrackPlaysTable.lastPlayedAt.max()
        var condition = (UserTrackPlaysTable.userId eq userId) and
            TracksTable.albumId.isNotNull() and
            TracksTable.missingSince.isNull()
        if (libraryId != null) {
            condition = condition and (TracksTable.libraryId eq libraryId)
        }
        UserTrackPlaysTable
            .innerJoin(TracksTable, { trackId }, { id })
            .select(TracksTable.albumId, sumPlays, maxPlayed)
            .where { condition }
            .groupBy(TracksTable.albumId)
            .orderBy(sumPlays to SortOrder.DESC, maxPlayed to SortOrder.DESC, TracksTable.albumId to SortOrder.ASC)
            .limit(limit.coerceIn(1, 500))
            .offset(offset.coerceAtLeast(0L))
            .mapNotNull { it[TracksTable.albumId] }
    }

    override suspend fun listRecentAlbumIds(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): List<String> = db.dbRead {
        val maxPlayed = UserTrackPlaysTable.lastPlayedAt.max()
        val condition = activeTrackPlayCondition(userId, libraryId) and
            TracksTable.albumId.isNotNull() and (UserTrackPlaysTable.lastPlayedAt greater 0L)
        UserTrackPlaysTable
            .innerJoin(TracksTable, { trackId }, { id })
            .select(TracksTable.albumId, maxPlayed)
            .where { condition }
            .groupBy(TracksTable.albumId)
            .orderBy(maxPlayed to SortOrder.DESC, TracksTable.albumId to SortOrder.ASC)
            .limit(limit.coerceIn(1, 500))
            .offset(offset.coerceAtLeast(0L))
            .mapNotNull { it[TracksTable.albumId] }
    }

    override suspend fun listRecentTrackPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<TrackPlayEntry> = queryTrackPlays(
        userId = userId,
        libraryId = libraryId,
        limit = limit,
        offset = offset,
        byFrequency = false,
    )

    override suspend fun listFrequentTrackPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<TrackPlayEntry> = queryTrackPlays(
        userId = userId,
        libraryId = libraryId,
        limit = limit,
        offset = offset,
        byFrequency = true,
    )

    override suspend fun listRecentAlbumPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<AlbumPlayEntry> = queryAlbumPlays(
        userId = userId,
        libraryId = libraryId,
        limit = limit,
        offset = offset,
        byFrequency = false,
    )

    override suspend fun listFrequentAlbumPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
    ): PageResult<AlbumPlayEntry> = queryAlbumPlays(
        userId = userId,
        libraryId = libraryId,
        limit = limit,
        offset = offset,
        byFrequency = true,
    )

    private suspend fun queryTrackPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
        byFrequency: Boolean,
    ): PageResult<TrackPlayEntry> = db.dbRead {
        val active = activeTrackPlayCondition(userId, libraryId)
        val condition = if (byFrequency) active else active and (UserTrackPlaysTable.lastPlayedAt greater 0L)
        val joined = UserTrackPlaysTable.innerJoin(TracksTable, { trackId }, { id })
        val total = joined
            .select(UserTrackPlaysTable.trackId)
            .where { condition }
            .count()
        if (total == 0L) {
            return@dbRead PageResult(emptyList(), 0L)
        }
        val orderColumns = if (byFrequency) {
            arrayOf(
                UserTrackPlaysTable.playCount to SortOrder.DESC,
                UserTrackPlaysTable.lastPlayedAt to SortOrder.DESC,
                UserTrackPlaysTable.trackId to SortOrder.ASC,
            )
        } else {
            arrayOf(
                UserTrackPlaysTable.lastPlayedAt to SortOrder.DESC,
                UserTrackPlaysTable.playCount to SortOrder.DESC,
                UserTrackPlaysTable.trackId to SortOrder.ASC,
            )
        }
        val items = joined
            .select(
                UserTrackPlaysTable.trackId,
                UserTrackPlaysTable.playCount,
                UserTrackPlaysTable.lastPlayedAt,
            )
            .where { condition }
            .orderBy(*orderColumns)
            .limit(limit.coerceIn(1, 500))
            .offset(offset.coerceAtLeast(0L))
            .map { row ->
                TrackPlayEntry(
                    trackId = row[UserTrackPlaysTable.trackId],
                    playCount = row[UserTrackPlaysTable.playCount],
                    lastPlayedAt = row[UserTrackPlaysTable.lastPlayedAt].takeIf { it > 0 },
                )
            }
        PageResult(items = items, total = total)
    }

    private suspend fun queryAlbumPlays(
        userId: String,
        libraryId: String?,
        limit: Int,
        offset: Long,
        byFrequency: Boolean,
    ): PageResult<AlbumPlayEntry> = db.dbRead {
        val active = activeTrackPlayCondition(userId, libraryId) and TracksTable.albumId.isNotNull()
        val joined = UserTrackPlaysTable.innerJoin(TracksTable, { trackId }, { id })
        // A timed track qualifies the album for recent, but all its plays contribute to the count.
        val condition = if (byFrequency) active else {
            val timedAlbums = joined.select(TracksTable.albumId)
                .where { active and (UserTrackPlaysTable.lastPlayedAt greater 0L) }
            active and (TracksTable.albumId inSubQuery timedAlbums)
        }
        val distinctAlbums = TracksTable.albumId.countDistinct()
        val total = joined
            .select(distinctAlbums)
            .where { condition }
            .firstOrNull()
            ?.get(distinctAlbums) ?: 0L
        if (total == 0L) {
            return@dbRead PageResult(emptyList(), 0L)
        }
        val sumPlays = UserTrackPlaysTable.playCount.sum()
        val maxPlayed = UserTrackPlaysTable.lastPlayedAt.max()
        val orderColumns = if (byFrequency) {
            arrayOf(
                sumPlays to SortOrder.DESC,
                maxPlayed to SortOrder.DESC,
                TracksTable.albumId to SortOrder.ASC,
            )
        } else {
            arrayOf(
                maxPlayed to SortOrder.DESC,
                sumPlays to SortOrder.DESC,
                TracksTable.albumId to SortOrder.ASC,
            )
        }
        val items = joined
            .select(TracksTable.albumId, sumPlays, maxPlayed)
            .where { condition }
            .groupBy(TracksTable.albumId)
            .orderBy(*orderColumns)
            .limit(limit.coerceIn(1, 500))
            .offset(offset.coerceAtLeast(0L))
            .mapNotNull { row ->
                val albumId = row[TracksTable.albumId] ?: return@mapNotNull null
                AlbumPlayEntry(
                    albumId = albumId,
                    playCount = row[sumPlays] ?: 0,
                    lastPlayedAt = row[maxPlayed]?.takeIf { it > 0 },
                )
            }
        PageResult(items = items, total = total)
    }

    private fun activeTrackPlayCondition(userId: String, libraryId: String?): Op<Boolean> {
        var condition = (UserTrackPlaysTable.userId eq userId) and
            (UserTrackPlaysTable.playCount greater 0) and
            TracksTable.missingSince.isNull()
        if (libraryId != null) {
            condition = condition and (TracksTable.libraryId eq libraryId)
        }
        return condition
    }

    override suspend fun listVisiblePlaylists(
        viewerUserId: String,
        ownerUserIdFilter: String?,
    ): List<PlaylistRecord> = db.dbRead {
        val condition = if (ownerUserIdFilter != null) {
            PlaylistsTable.ownerUserId eq ownerUserIdFilter
        } else {
            (PlaylistsTable.ownerUserId eq viewerUserId) or (PlaylistsTable.isPublic eq true)
        }
        PlaylistsTable
            .selectAll()
            .where { condition }
            .orderBy(PlaylistsTable.updatedAt to SortOrder.DESC, PlaylistsTable.name to SortOrder.ASC)
            .map { it.toPlaylist() }
    }

    override suspend fun findPlaylistById(playlistId: String): PlaylistRecord? = db.dbRead {
        PlaylistsTable
            .selectAll()
            .where { PlaylistsTable.id eq playlistId }
            .firstOrNull()
            ?.toPlaylist()
    }

    override suspend fun createPlaylist(
        ownerUserId: String,
        name: String,
        comment: String?,
        isPublic: Boolean,
        trackIds: List<String>,
        nowMs: Long,
    ): PlaylistRecord = db.dbWrite {
        val id = UUID.randomUUID().toString()
        PlaylistsTable.insert {
            it[PlaylistsTable.id] = id
            it[PlaylistsTable.ownerUserId] = ownerUserId
            it[PlaylistsTable.name] = name
            it[PlaylistsTable.comment] = comment
            it[PlaylistsTable.isPublic] = isPublic
            it[PlaylistsTable.coverArtId] = null
            it[createdAt] = nowMs
            it[updatedAt] = nowMs
        }
        if (trackIds.isNotEmpty()) {
            PlaylistTracksTable.batchInsert(trackIds.mapIndexed { index, trackId -> index to trackId }) { (pos, tid) ->
                this[PlaylistTracksTable.playlistId] = id
                this[PlaylistTracksTable.position] = pos
                this[PlaylistTracksTable.trackId] = tid
                this[PlaylistTracksTable.addedAt] = nowMs
            }
        }
        PlaylistRecord(
            id = id,
            ownerUserId = ownerUserId,
            name = name,
            comment = comment,
            isPublic = isPublic,
            coverArtId = null,
            createdAt = nowMs,
            updatedAt = nowMs,
        )
    }

    override suspend fun replacePlaylistTracks(
        playlistId: String,
        name: String?,
        trackIds: List<String>,
        nowMs: Long,
    ): PlaylistRecord? = db.dbWrite {
        val exists = PlaylistsTable.selectAll().where { PlaylistsTable.id eq playlistId }.firstOrNull()
            ?: return@dbWrite null
        PlaylistsTable.update({ PlaylistsTable.id eq playlistId }) {
            if (name != null) it[PlaylistsTable.name] = name
            it[updatedAt] = nowMs
        }
        PlaylistTracksTable.deleteWhere { PlaylistTracksTable.playlistId eq playlistId }
        if (trackIds.isNotEmpty()) {
            PlaylistTracksTable.batchInsert(trackIds.mapIndexed { index, trackId -> index to trackId }) { (pos, tid) ->
                this[PlaylistTracksTable.playlistId] = playlistId
                this[PlaylistTracksTable.position] = pos
                this[PlaylistTracksTable.trackId] = tid
                this[PlaylistTracksTable.addedAt] = nowMs
            }
        }
        exists.toPlaylist().copy(
            name = name ?: exists[PlaylistsTable.name],
            updatedAt = nowMs,
        )
    }

    override suspend fun updatePlaylist(
        playlistId: String,
        name: String?,
        comment: String?,
        isPublic: Boolean?,
        addTrackIds: List<String>,
        removePositions: List<Int>,
        nowMs: Long,
    ): PlaylistRecord? = db.dbWrite {
        val existing = PlaylistsTable.selectAll().where { PlaylistsTable.id eq playlistId }.firstOrNull()
            ?: return@dbWrite null

        PlaylistsTable.update({ PlaylistsTable.id eq playlistId }) {
            if (name != null) it[PlaylistsTable.name] = name
            if (comment != null) it[PlaylistsTable.comment] = comment
            if (isPublic != null) it[PlaylistsTable.isPublic] = isPublic
            it[updatedAt] = nowMs
        }

        if (removePositions.isNotEmpty() || addTrackIds.isNotEmpty()) {
            // Missing tracks keep their place during the grace period but have no client index.
            val removals = removePositions.toSet()
            var visibleIndex = 0
            val current = PlaylistTracksTable
                .innerJoin(TracksTable, { trackId }, { id })
                .select(PlaylistTracksTable.trackId, PlaylistTracksTable.addedAt, TracksTable.missingSince)
                .where { PlaylistTracksTable.playlistId eq playlistId }
                .orderBy(PlaylistTracksTable.position to SortOrder.ASC)
                .mapNotNullTo(mutableListOf()) { row ->
                    if (row[TracksTable.missingSince] == null && visibleIndex++ in removals) {
                        null
                    } else {
                        row[PlaylistTracksTable.trackId] to row[PlaylistTracksTable.addedAt]
                    }
                }

            for (trackId in addTrackIds) {
                current.add(trackId to nowMs)
            }

            PlaylistTracksTable.deleteWhere { PlaylistTracksTable.playlistId eq playlistId }
            if (current.isNotEmpty()) {
                PlaylistTracksTable.batchInsert(current.mapIndexed { index, pair -> index to pair }) { (pos, pair) ->
                    this[PlaylistTracksTable.playlistId] = playlistId
                    this[PlaylistTracksTable.position] = pos
                    this[PlaylistTracksTable.trackId] = pair.first
                    this[PlaylistTracksTable.addedAt] = pair.second
                }
            }
        }

        existing.toPlaylist().copy(
            name = name ?: existing[PlaylistsTable.name],
            comment = comment ?: existing[PlaylistsTable.comment],
            isPublic = isPublic ?: existing[PlaylistsTable.isPublic],
            updatedAt = nowMs,
        )
    }

    override suspend fun deletePlaylist(playlistId: String): Boolean = db.dbWrite {
        PlaylistTracksTable.deleteWhere { PlaylistTracksTable.playlistId eq playlistId }
        PlaylistsTable.deleteWhere { PlaylistsTable.id eq playlistId } > 0
    }

    override suspend fun listPlaylistTrackEntries(playlistId: String): List<PlaylistTrackEntry> = db.dbRead {
        PlaylistTracksTable
            .selectAll()
            .where { PlaylistTracksTable.playlistId eq playlistId }
            .orderBy(PlaylistTracksTable.position to SortOrder.ASC)
            .map {
                PlaylistTrackEntry(
                    position = it[PlaylistTracksTable.position],
                    trackId = it[PlaylistTracksTable.trackId],
                    addedAt = it[PlaylistTracksTable.addedAt],
                )
            }
    }

    override suspend fun summarizePlaylists(playlists: List<PlaylistRecord>): List<PlaylistSummary> {
        if (playlists.isEmpty()) return emptyList()
        return db.dbRead {
            val ownerIds = playlists.map { it.ownerUserId }.distinct()
            val ownerNames = ownerIds.chunked(500).flatMap { chunk ->
                UsersTable
                    .select(UsersTable.id, UsersTable.username)
                    .where { UsersTable.id inList chunk }
                    .toList()
            }.associate { it[UsersTable.id] to it[UsersTable.username] }

            val playlistIds = playlists.map { it.id }.distinct()
            val entries = playlistIds.chunked(500).flatMap { chunk ->
                PlaylistTracksTable
                    .selectAll()
                    .where { PlaylistTracksTable.playlistId inList chunk }
                    .toList()
            }
            val trackIds = entries.map { it[PlaylistTracksTable.trackId] }.distinct()
            val trackInfoMap = if (trackIds.isEmpty()) {
                emptyMap()
            } else {
                trackIds.chunked(500).flatMap { chunk ->
                    TracksTable
                        .select(
                            TracksTable.id,
                            TracksTable.durationMs,
                            TracksTable.artworkId,
                            TracksTable.albumId,
                        )
                        .where { (TracksTable.id inList chunk) and TracksTable.missingSince.isNull() }
                        .toList()
                }.associate { row ->
                    row[TracksTable.id] to Triple(
                        row[TracksTable.durationMs],
                        row[TracksTable.artworkId],
                        row[TracksTable.albumId],
                    )
                }
            }
            val albumIds = trackInfoMap.values.mapNotNull { it.third }.distinct()
            val albumArtworks = if (albumIds.isEmpty()) {
                emptyMap()
            } else {
                albumIds.chunked(500).flatMap { chunk ->
                    AlbumsTable
                        .select(AlbumsTable.id, AlbumsTable.artworkId)
                        .where { AlbumsTable.id inList chunk }
                        .toList()
                }.associate { it[AlbumsTable.id] to it[AlbumsTable.artworkId] }
            }

            val entriesByPlaylist = entries.groupBy { it[PlaylistTracksTable.playlistId] }
            playlists.map { playlist ->
                val ordered = entriesByPlaylist[playlist.id]
                    .orEmpty()
                    .sortedBy { it[PlaylistTracksTable.position] }
                var count = 0
                var duration = 0L
                var firstCover: String? = playlist.coverArtId
                for (row in ordered) {
                    val info = trackInfoMap[row[PlaylistTracksTable.trackId]] ?: continue
                    count++
                    duration += info.first
                    if (firstCover == null) {
                        firstCover = info.second ?: info.third?.let { albumArtworks[it] }
                    }
                }
                PlaylistSummary(
                    playlist = playlist,
                    ownerUsername = ownerNames[playlist.ownerUserId] ?: "unknown",
                    songCount = count,
                    totalDurationMs = duration,
                    coverArtId = firstCover,
                )
            }
        }
    }

    private fun ResultRow.toPlaylist(): PlaylistRecord = PlaylistRecord(
        id = this[PlaylistsTable.id],
        ownerUserId = this[PlaylistsTable.ownerUserId],
        name = this[PlaylistsTable.name],
        comment = this[PlaylistsTable.comment],
        isPublic = this[PlaylistsTable.isPublic],
        coverArtId = this[PlaylistsTable.coverArtId],
        createdAt = this[PlaylistsTable.createdAt],
        updatedAt = this[PlaylistsTable.updatedAt],
    )
}
