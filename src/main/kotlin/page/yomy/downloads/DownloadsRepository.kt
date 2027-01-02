package page.yomy.downloads

import org.jetbrains.exposed.v1.core.ResultRow
import org.jetbrains.exposed.v1.core.SortOrder
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.greater
import org.jetbrains.exposed.v1.core.inList
import org.jetbrains.exposed.v1.core.inSubQuery
import org.jetbrains.exposed.v1.core.max
import org.jetbrains.exposed.v1.core.neq
import org.jetbrains.exposed.v1.jdbc.andWhere
import org.jetbrains.exposed.v1.jdbc.batchUpsert
import org.jetbrains.exposed.v1.jdbc.select
import org.jetbrains.exposed.v1.jdbc.selectAll
import page.yomy.common.ConflictException
import page.yomy.common.NotFoundApiException
import page.yomy.db.DatabaseManager
import page.yomy.downloads.DeviceTrackDownloadsTable as Copies
import page.yomy.library.TrackRecord
import page.yomy.library.TracksTable
import page.yomy.library.selectTrackRows
import page.yomy.library.toResponse
import page.yomy.library.toTrack

class ExposedDownloadsRepository(private val db: DatabaseManager) {
    suspend fun list(
        userId: String, deviceId: String?, status: DownloadCopyStatus?, libraryId: String?,
        trackId: String?, includeRemoved: Boolean, limit: Int, offset: Long,
    ) = db.dbRead {
        val query = Copies.selectAll().where { Copies.userId eq userId }
        if (!includeRemoved && status != DownloadCopyStatus.REMOVED) {
            query.andWhere { Copies.status neq DownloadCopyStatus.REMOVED.name }
        }
        if (deviceId != null) query.andWhere { Copies.deviceId eq deviceId }
        if (status != null) query.andWhere { Copies.status eq status.name }
        if (trackId != null) query.andWhere { Copies.trackId eq trackId }
        if (libraryId != null) query.andWhere {
            Copies.trackId inSubQuery TracksTable.select(TracksTable.id).where { TracksTable.libraryId eq libraryId }
        }
        val total = query.count()
        if (total == 0L) return@dbRead DownloadCopyPageResponse(emptyList(), 0L, limit, offset)
        val records = query.orderBy(
            Copies.updatedAt to SortOrder.DESC, Copies.trackId to SortOrder.ASC, Copies.deviceId to SortOrder.ASC,
        ).limit(limit).offset(offset).map { it.record() }
        DownloadCopyPageResponse(records.hydrate(), total, limit, offset)
    }

    suspend fun changes(userId: String, deviceId: String?, after: Long, limit: Int) = db.dbRead {
        val query = Copies.selectAll().where { (Copies.userId eq userId) and (Copies.sequence greater after) }
        if (deviceId != null) query.andWhere { Copies.deviceId eq deviceId }
        val rows = query.orderBy(Copies.sequence to SortOrder.ASC).limit(limit + 1).map { it.record() }
        val page = rows.take(limit)
        DownloadChangesPageResponse(page.hydrate(), page.lastOrNull()?.sequence ?: after, rows.size > limit)
    }

    suspend fun syncBatch(userId: String, deviceId: String, items: List<DownloadCopyUpsertItem>) = db.dbWrite {
        val ids = items.map { it.trackId }
        val existing = deviceRows(userId, deviceId, ids).associate { it[Copies.trackId] to it.record() }
        // The same catalog snapshot validates new copies and hydrates every outcome.
        val tracks = loadTracks(ids)
        var cursor = lastSequence(userId)
        val now = System.currentTimeMillis()
        val writes = mutableListOf<Record>()
        val results = items.map { incoming ->
            val item = incoming.canonical()
            val old = existing[item.trackId]
            if (old == null && item.status != DownloadCopyStatus.REMOVED && item.trackId !in tracks) {
                throw NotFoundApiException("Track not found", "TRACK_NOT_FOUND")
            }
            val track = tracks[item.trackId]
            val outcome = reconcile(old?.item, item)
            val record = if (outcome == DownloadSyncOutcome.APPLIED) {
                Record(userId, deviceId, item, ++cursor, now).also(writes::add)
            } else {
                checkNotNull(old)
            }
            DownloadSyncItemResult(item.trackId, outcome, record.response(track))
        }
        save(writes)
        DownloadSyncResponse(deviceId, results)
    }

    suspend fun remove(userId: String, deviceId: String, trackId: String, clientUpdatedAt: Long?) = db.dbWrite {
        val old = deviceRows(userId, deviceId, listOf(trackId)).singleOrNull()?.record()
            ?: throw NotFoundApiException("Download copy not found", "DOWNLOAD_NOT_FOUND")
        val now = System.currentTimeMillis()
        val track = loadTracks(listOf(trackId))[trackId]
        if (clientUpdatedAt == null && old.item.status == DownloadCopyStatus.REMOVED) {
            return@dbWrite old.response(track)
        }
        val version = clientUpdatedAt ?: maxOf(now, old.item.clientUpdatedAt + 1)
        val removed = DownloadCopyUpsertItem(trackId, DownloadCopyStatus.REMOVED, clientUpdatedAt = version)
        if (reconcile(old.item, removed) != DownloadSyncOutcome.APPLIED) return@dbWrite old.response(track)
        val record = Record(userId, deviceId, removed, lastSequence(userId) + 1, now)
        save(listOf(record))
        record.response(track)
    }

    suspend fun devices(account: String) = db.dbRead {
        val accountArg = Copies.userId.columnType to account
        val devices = exec(
            """
            SELECT totals.*, sessions.user_agent
            FROM (
                SELECT d.device_id, MAX(d.updated_at) AS last_updated,
                       SUM(CASE WHEN d.status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified,
                       SUM(CASE WHEN d.status IN ('QUEUED', 'DOWNLOADING', 'UNVERIFIED') THEN 1 ELSE 0 END) AS pending,
                       SUM(CASE WHEN d.status = 'VERIFICATION_FAILED' THEN 1 ELSE 0 END) AS failed,
                       SUM(CASE WHEN d.status = 'VERIFIED' THEN COALESCE(d.file_size, 0) ELSE 0 END) AS bytes,
                       SUM(CASE WHEN d.status <> 'REMOVED' AND (
                           t.id IS NULL OR t.missing_since IS NOT NULL OR
                           d.source_etag <> ('"' || t.id || '-' || t.file_size || '-' || t.file_mtime_ms || '"')
                       ) THEN 1 ELSE 0 END) AS invalid
                FROM device_track_downloads d
                LEFT JOIN tracks t ON t.id = d.track_id
                WHERE d.user_id = ?
                GROUP BY d.device_id
            ) totals
            LEFT JOIN (
                SELECT device_id, user_agent,
                       ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY last_used_at DESC, id DESC) AS ranking
                FROM user_sessions
                WHERE user_id = ? AND device_id IS NOT NULL
            ) sessions ON sessions.device_id = totals.device_id AND sessions.ranking = 1
            ORDER BY totals.last_updated DESC, totals.device_id ASC
            """.trimIndent(),
            listOf(accountArg, accountArg),
        ) { rows ->
            buildList {
                while (rows.next()) {
                    add(DownloadDeviceSummaryResponse(
                        deviceId = rows.getString("device_id"),
                        lastUserAgent = rows.getString("user_agent"),
                        verifiedCount = rows.getLong("verified"),
                        pendingCount = rows.getLong("pending"),
                        failedCount = rows.getLong("failed"),
                        sourceInvalidCount = rows.getLong("invalid"),
                        totalFileSizeBytes = rows.getLong("bytes"),
                        lastUpdatedAt = rows.getLong("last_updated"),
                    ))
                }
            }
        }
        DownloadDeviceListResponse(devices.orEmpty())
    }

    private fun deviceRows(userId: String, deviceId: String, ids: List<String>) = Copies.selectAll().where {
        (Copies.userId eq userId) and (Copies.deviceId eq deviceId) and (Copies.trackId inList ids)
    }

    private fun lastSequence(userId: String): Long {
        val maximum = Copies.sequence.max()
        return Copies.select(maximum).where { Copies.userId eq userId }.single()[maximum] ?: 0L
    }

    private fun save(records: List<Record>) {
        if (records.isEmpty()) return
        Copies.batchUpsert(records, Copies.userId, Copies.deviceId, Copies.trackId, shouldReturnGeneratedValues = false) { record ->
            this[Copies.userId] = record.userId
            this[Copies.deviceId] = record.deviceId
            this[Copies.trackId] = record.item.trackId
            this[Copies.status] = record.item.status.name
            this[Copies.delivery] = record.item.delivery
            this[Copies.outputFormat] = record.item.outputFormat
            this[Copies.bitrateKbps] = record.item.bitrateKbps
            this[Copies.fileSize] = record.item.fileSize
            this[Copies.sourceEtag] = record.item.sourceEtag
            this[Copies.verifiedSha256] = record.item.verifiedSha256
            this[Copies.verifiedAt] = record.item.verifiedAt
            this[Copies.lastError] = record.item.lastError
            this[Copies.clientUpdatedAt] = record.item.clientUpdatedAt
            this[Copies.sequence] = record.sequence
            this[Copies.updatedAt] = record.updatedAt
        }
    }
}

private fun loadTracks(ids: List<String>) = if (ids.isEmpty()) emptyMap() else {
    selectTrackRows().where { TracksTable.id inList ids }
        .associate { it[TracksTable.id] to it.toTrack() }
}

private fun List<Record>.hydrate(): List<DownloadCopyResponse> {
    if (isEmpty()) return emptyList()
    val tracks = loadTracks(map { it.item.trackId }.distinct())
    return map { it.response(tracks[it.item.trackId]) }
}

private data class Record(
    val userId: String,
    val deviceId: String,
    val item: DownloadCopyUpsertItem,
    val sequence: Long,
    val updatedAt: Long,
) {
    fun response(track: TrackRecord?) = DownloadCopyResponse(
        sequence = sequence,
        userId = userId,
        deviceId = deviceId,
        available = item.status == DownloadCopyStatus.VERIFIED && item.verifiedSha256 != null && item.verifiedAt != null,
        sourceStatus = sourceStatus(item.sourceEtag, track?.id, track?.missingSince, track?.fileSize, track?.fileMtimeMs),
        trackId = item.trackId,
        status = item.status,
        delivery = item.delivery,
        outputFormat = item.outputFormat,
        bitrateKbps = item.bitrateKbps,
        fileSize = item.fileSize,
        sourceEtag = item.sourceEtag,
        verifiedSha256 = item.verifiedSha256,
        verifiedAt = item.verifiedAt,
        lastError = item.lastError,
        clientUpdatedAt = item.clientUpdatedAt,
        updatedAt = updatedAt,
        track = track?.toResponse(),
    )
}

private fun ResultRow.record() = Record(
    this[Copies.userId], this[Copies.deviceId],
    DownloadCopyUpsertItem(
        trackId = this[Copies.trackId],
        status = DownloadCopyStatus.valueOf(this[Copies.status]),
        delivery = this[Copies.delivery],
        outputFormat = this[Copies.outputFormat],
        bitrateKbps = this[Copies.bitrateKbps],
        fileSize = this[Copies.fileSize],
        sourceEtag = this[Copies.sourceEtag],
        verifiedSha256 = this[Copies.verifiedSha256],
        verifiedAt = this[Copies.verifiedAt],
        lastError = this[Copies.lastError],
        clientUpdatedAt = this[Copies.clientUpdatedAt],
    ),
    this[Copies.sequence], this[Copies.updatedAt],
)

private fun sourceStatus(etag: String?, id: String?, missingSince: Long?, size: Long?, mtime: Long?) = when {
    id == null -> DownloadSourceStatus.SOURCE_REMOVED
    missingSince != null -> DownloadSourceStatus.SOURCE_MISSING
    etag != null && etag != "\"$id-$size-$mtime\"" -> DownloadSourceStatus.SOURCE_CHANGED
    else -> DownloadSourceStatus.AVAILABLE
}

// DELETE and sync share a tombstone identity even for older rows with retained file metadata.
private fun DownloadCopyUpsertItem.canonical() = if (status == DownloadCopyStatus.REMOVED) {
    DownloadCopyUpsertItem(trackId, status, clientUpdatedAt = clientUpdatedAt)
} else this

private fun reconcile(old: DownloadCopyUpsertItem?, next: DownloadCopyUpsertItem): DownloadSyncOutcome = when {
    old == null || next.clientUpdatedAt > old.clientUpdatedAt -> DownloadSyncOutcome.APPLIED
    next.clientUpdatedAt < old.clientUpdatedAt -> DownloadSyncOutcome.STALE_IGNORED
    old.canonical() == next -> DownloadSyncOutcome.UNCHANGED
    else -> throw ConflictException("Different download content at the same version", "DOWNLOAD_VERSION_CONFLICT")
}
