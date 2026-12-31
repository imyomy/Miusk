package page.yomy.library.metadata

import page.yomy.auth.UserPrincipal
import page.yomy.common.ConflictException
import page.yomy.library.*
import kotlinx.serialization.Serializable
import org.jetbrains.exposed.v1.core.SortOrder
import org.jetbrains.exposed.v1.jdbc.select
import java.util.UUID

@Serializable
internal data class TrackSelectionRequest(
    val libraryId: String? = null,
    val albumId: String? = null,
    val artistId: String? = null,
    val genreId: String? = null,
    val q: String? = null,
    val includeMissing: Boolean = false,
    val excludeIds: List<String> = emptyList(),
)

@Serializable
internal data class TrackSelectionResponse(
    val selectionId: String,
    val total: Int,
)

@Serializable
internal data class TrackSelectionPageRequest(
    val selectionId: String,
    val offset: Int = 0,
    val limit: Int = 50,
)

@Serializable
internal data class TrackSelectionItem(
    val track: TrackResponse,
    val revision: Long,
)

@Serializable
internal data class TrackSelectionPageResponse(
    val items: List<TrackSelectionItem>,
    val total: Int,
    val offset: Int,
    val nextOffset: Int? = null,
)

internal data class SelectionEntry(val id: String, val revision: Long)

// Short-lived immutable snapshot of a filtered select-all. Only IDs and metadata revisions are kept.
internal class TrackSelectionStore(
    private val ttlMs: Long = 30 * 60_000,
    private val maxSelections: Int = 8,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private data class Snapshot(val owner: String, val entries: List<SelectionEntry>, var expiresAt: Long)

    private val snapshots = linkedMapOf<String, Snapshot>()

    @Synchronized
    fun put(owner: String, entries: List<SelectionEntry>): String {
        val now = clock()
        snapshots.entries.removeIf { it.value.expiresAt <= now }
        while (snapshots.size >= maxSelections) {
            val oldest = snapshots.entries.iterator()
            if (!oldest.hasNext()) break
            oldest.next()
            oldest.remove()
        }
        val id = UUID.randomUUID().toString()
        snapshots[id] = Snapshot(owner, entries, now + ttlMs)
        return id
    }

    @Synchronized
    fun get(owner: String, id: String): List<SelectionEntry> {
        val now = clock()
        snapshots.entries.removeIf { it.value.expiresAt <= now }
        val snapshot = snapshots[id]
            ?: throw ConflictException("Selection expired", "TRACK_SELECTION_EXPIRED")
        if (snapshot.owner != owner) throw ConflictException("Selection expired", "TRACK_SELECTION_EXPIRED")
        snapshot.expiresAt = now + ttlMs
        return snapshot.entries
    }
}

internal suspend fun MetadataService.createSelection(
    request: TrackSelectionRequest,
    actor: UserPrincipal,
): TrackSelectionResponse {
    val filter = TrackQueryFilter(
        libraryId = request.libraryId?.takeIf { it.isNotBlank() },
        albumId = request.albumId?.takeIf { it.isNotBlank() },
        artistId = request.artistId?.takeIf { it.isNotBlank() },
        genreId = request.genreId?.takeIf { it.isNotBlank() },
        query = request.q?.trim()?.takeIf { it.isNotEmpty() },
        includeMissing = request.includeMissing,
    )
    val excluded = request.excludeIds.toSet()
    val entries = db.dbRead {
        val where = trackFilterWhere(filter)
        val query = if (where != null) {
            TracksTable.select(TracksTable.id, TracksTable.metadataRevision).where { where }
        } else {
            TracksTable.select(TracksTable.id, TracksTable.metadataRevision)
        }
        query.orderBy(TracksTable.id to SortOrder.ASC)
            .map { SelectionEntry(it[TracksTable.id], it[TracksTable.metadataRevision]) }
            .filterNot { it.id in excluded }
    }
    val id = trackSelections.put(actor.userId, entries)
    return TrackSelectionResponse(id, entries.size)
}

internal suspend fun MetadataService.selectionPage(
    request: TrackSelectionPageRequest,
    actor: UserPrincipal,
): TrackSelectionPageResponse {
    if (request.offset < 0 || request.limit !in 1..500) invalid("Invalid selection page")
    val snapshot = trackSelections.get(actor.userId, request.selectionId)
    val start = request.offset.coerceAtMost(snapshot.size)
    val end = minOf(start + request.limit, snapshot.size)
    val slice = snapshot.subList(start, end)
    val records = if (slice.isEmpty()) emptyMap() else {
        catalogRepository.getTracksByIds(slice.map { it.id }).associateBy { it.id }
    }
    val items = slice.mapNotNull { entry ->
        records[entry.id]?.let { TrackSelectionItem(it.toResponse(), entry.revision) }
    }
    return TrackSelectionPageResponse(
        items = items,
        total = snapshot.size,
        offset = start,
        nextOffset = end.takeIf { it < snapshot.size },
    )
}
