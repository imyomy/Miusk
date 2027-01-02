package page.yomy.library.metadata

import page.yomy.auth.AuthAuditLogsTable
import page.yomy.auth.UserPrincipal
import page.yomy.common.ConflictException
import page.yomy.common.NotFoundApiException
import page.yomy.db.DatabaseManager
import page.yomy.library.*
import page.yomy.tagger.CreditRole
import kotlinx.serialization.json.*
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.jdbc.*
import java.util.UUID

private const val POLICY = "scraping_policy"

internal fun readPolicy(): ScrapingPolicy = LibrarySettingsTable.selectAll()
    .where { LibrarySettingsTable.key eq POLICY }.singleOrNull()
    ?.let { Json.decodeFromString<ScrapingPolicy>(it[LibrarySettingsTable.valueJson]) }
    ?: ScrapingPolicy(ScrapingMode.DISABLED)

private fun trackGenres(ids: List<String>): Map<String, List<String>> {
    if (ids.isEmpty()) return emptyMap()
    return TrackGenresTable.innerJoin(GenresTable, { genreId }, { GenresTable.id })
        .select(TrackGenresTable.trackId, GenresTable.name).where { TrackGenresTable.trackId inList ids }
        .groupBy({ it[TrackGenresTable.trackId] }, { it[GenresTable.name] }).mapValues { it.value.sorted() }
}

private fun loadRows(ids: List<String>): Map<String, ResultRow> {
    val rows = ids.chunked(500).flatMap { chunk ->
        TracksTable.selectAll().where { TracksTable.id inList chunk }.toList()
    }.associateBy { it[TracksTable.id] }
    return ids.associateWith { rows[it] ?: throw NotFoundApiException("Track not found", "TRACK_NOT_FOUND") }
}

private fun snapshots(rows: Map<String, ResultRow>): Map<String, TrackMetadata> = buildMap {
    for (ids in rows.keys.chunked(500)) {
        val genres = trackGenres(ids)
        val artists = TrackArtistsTable.innerJoin(ArtistsTable, { artistId }, { ArtistsTable.id })
            .select(TrackArtistsTable.trackId, ArtistsTable.name, ArtistsTable.profileOriginals)
            .where { (TrackArtistsTable.trackId inList ids) and (TrackArtistsTable.role eq CreditRole.ARTIST.name) }
            .orderBy(TrackArtistsTable.position)
            .groupBy({ it[TrackArtistsTable.trackId] }, { it.tagArtistName() })
        val albumIds = ids.mapNotNull { rows.getValue(it)[TracksTable.albumId] }.distinct()
        val titles = if (albumIds.isEmpty()) emptyMap() else AlbumsTable
            .select(AlbumsTable.id, AlbumsTable.title, AlbumsTable.profileOriginals)
            .where { AlbumsTable.id inList albumIds }.associate { it[AlbumsTable.id] to it.tagAlbumTitle() }
        for (id in ids) {
            val row = rows.getValue(id)
            val names = artists[id] ?: listOf(row[TracksTable.displayArtist]).filter(String::isNotBlank)
            val values = row.metadataValues(names, titles[row[TracksTable.albumId]], genres[id].orEmpty())
            put(id, MetadataState(row).response(values))
        }
    }
}

internal fun mergeScannedMetadata(
    libraryId: String,
    inputs: Map<String, NormalizedTrackInput>,
): Map<String, Pair<JsonObject, MetadataState>> {
    if (inputs.isEmpty()) return emptyMap()
    val rows = TracksTable.selectAll().where {
        (TracksTable.libraryId eq libraryId) and (TracksTable.id inList inputs.keys.toList()) and
            ((TracksTable.lockedFields neq "[]") or (TracksTable.metadataOverrides neq "{}"))
    }.associateBy { it[TracksTable.id] }
    if (rows.isEmpty()) return emptyMap()
    val policy = readPolicy()
    val genres = trackGenres(rows.keys.toList())
    return rows.mapValues { (id, row) ->
        MetadataState(row).rescan(inputs.getValue(id), row.currentValues(genres[id].orEmpty()), policy)
    }
}

class MetadataService(
    internal val db: DatabaseManager,
    internal val catalogRepository: LibraryCatalogRepository = ExposedLibraryCatalogRepository(db),
) {
    internal val trackSelections = TrackSelectionStore()

    suspend fun policy() = db.dbRead { readPolicy() }

    suspend fun setPolicy(policy: ScrapingPolicy, actor: UserPrincipal) = db.dbWrite {
        if (policy.fields.size > 512) invalid("Too many field policies")
        policy.fields.keys.forEach(::checkField)
        LibrarySettingsTable.upsert {
            it[key] = POLICY
            it[valueJson] = Json.encodeToString(policy)
            it[updatedAt] = System.currentTimeMillis()
        }
        audit(actor, "SCRAPING_POLICY_UPDATED", policy.mode.name)
        policy
    }

    internal fun load(id: String): ResultRow = TracksTable.selectAll().where { TracksTable.id eq id }.singleOrNull()
        ?: throw NotFoundApiException("Track not found", "TRACK_NOT_FOUND")

    internal fun snapshot(row: ResultRow): TrackMetadata {
        val id = row[TracksTable.id]
        return MetadataState(row).response(row.currentValues(trackGenres(listOf(id))[id].orEmpty()))
    }

    suspend fun get(id: String) = db.dbRead { snapshot(load(id)) }

    internal suspend fun getBatch(ids: List<String>) = db.dbRead {
        if (ids.size !in 1..500) invalid("Invalid selection")
        snapshots(loadRows(ids.distinct()))
    }

    suspend fun update(id: String, patch: MetadataPatch, actor: UserPrincipal) =
        updateBatch(mapOf(id to patch), actor).getValue(id)

    internal suspend fun updateBatch(patches: Map<String, MetadataPatch>, actor: UserPrincipal) = db.dbWrite {
        if (patches.size !in 1..500) invalid("Invalid selection")
        val ids = patches.keys.toList()
        val rows = loadRows(ids)
        for ((id, patch) in patches) {
            if (patch.revision != rows.getValue(id)[TracksTable.metadataRevision]) {
                throw ConflictException("Metadata changed", "METADATA_VERSION_CONFLICT")
            }
        }
        val states = snapshots(rows)
        val albums = mutableSetOf<String>()
        val artists = mutableSetOf<String>()
        val genres = mutableSetOf<String>()
        for ((id, patch) in patches) {
            val fields = patch.fields()
            if (patch.targetAlbumId != null && "albumTitle" !in patch.changes) invalid("Album title required")
            val outcome = persist(rows.getValue(id), states.getValue(id), patch)
            albums += outcome.albumIds
            artists += outcome.artistIds
            genres += outcome.genreIds
            audit(actor, "METADATA_UPDATED", "$id fields=" + fields.joinToString())
        }
        refreshAffectedCatalog(this@MetadataService.db.isSqlite, albums, artists, genres)
        if (this@MetadataService.db.isSqlite) syncSearchIndex(SearchEntityType.TRACK, patches.keys)
        snapshots(loadRows(ids))
    }

    // Future scraper plugins submit candidates here. Locks and policy are checked at commit time.
    internal suspend fun applyScrape(id: String, candidates: JsonObject) = db.dbWrite {
        val row = load(id)
        val state = snapshot(row)
        val policy = readPolicy()
        val allowed = candidates.filter { (field, value) -> field !in relationFields && !value.emptyValue() && policy.allows(field, state) }
        if (allowed.isEmpty()) return@dbWrite state
        val outcome = persist(row, state, MetadataPatch(state.revision, JsonObject(allowed)), policy)
        refreshAffectedCatalog(this@MetadataService.db.isSqlite, outcome.albumIds, outcome.artistIds, outcome.genreIds)
        if (this@MetadataService.db.isSqlite) syncSearchIndex(SearchEntityType.TRACK, listOf(id))
        snapshot(load(id))
    }

    // An explicit user confirmation has the same lock and restore semantics as a manual edit.
    internal fun previewOnline(id: String, revision: Long, fields: JsonObject, lyrics: String?): JsonObject {
        val row = load(id)
        val state = snapshot(row)
        checkRevision(state.revision == revision)
        val changes = JsonObject(fields.filter { (k, v) -> state.values[k] != v })
        val values = if (changes.isEmpty()) state.values else
            state.edit(MetadataPatch(revision, changes), MetadataState(row)).first
        return buildJsonObject {
            values.forEach { (k, v) -> if (v != state.values[k]) put(k, v) }
            if (lyrics != null && lyrics != lyricVariants(id).firstOrNull()?.get(LyricsTable.content)) put("lyrics", true)
        }
    }

    internal fun JdbcTransaction.applyOnline(
        id: String, revision: Long, fields: JsonObject, lyrics: String?, expected: JsonObject, actor: UserPrincipal,
    ): TrackMetadata {
        val delta = previewOnline(id, revision, fields, lyrics)
        checkRevision(delta == expected && delta.isNotEmpty())
        val patch = JsonObject(fields.filterKeys { it in delta })
        val sqlite = this@MetadataService.db.isSqlite
        if ("lyrics" in delta) {
            replaceLyrics(id, lyrics!!, false, sqlite)
            TracksTable.update({ TracksTable.id eq id }) {
                it[hasLyrics] = true
                if (patch.isEmpty()) {
                    it[metadataRevision] = revision + 1
                    it[updatedAt] = System.currentTimeMillis()
                }
            }
        }
        val row = load(id)
        if (patch.isNotEmpty()) {
            val outcome = persist(row, snapshot(row), MetadataPatch(revision, patch))
            refreshAffectedCatalog(sqlite, outcome.albumIds, outcome.artistIds, outcome.genreIds)
            if (sqlite) syncSearchIndex(SearchEntityType.TRACK, listOf(id))
        } else {
            val status = row.writebackState().status
            TracksTable.update({ TracksTable.id eq id }) { it[writebackStatus] = status.name }
        }
        audit(actor, "ONLINE_METADATA_APPLIED", "$id fields=" + delta.keys.joinToString())
        return snapshot(load(id))
    }

    private data class PersistOutcome(
        val albumIds: Set<String>,
        val artistIds: Set<String>,
        val genreIds: Set<String>,
    )

    private fun JdbcTransaction.trackArtistIds(trackId: String): Set<String> =
        TrackArtistsTable.select(TrackArtistsTable.artistId)
            .withDistinct()
            .where { TrackArtistsTable.trackId eq trackId }
            .mapTo(mutableSetOf()) { it[TrackArtistsTable.artistId] }

    private fun JdbcTransaction.albumArtistIds(albumId: String?): Set<String> {
        if (albumId == null) return emptySet()
        val artists = AlbumArtistsTable.select(AlbumArtistsTable.artistId)
            .where { AlbumArtistsTable.albumId eq albumId }
            .mapTo(mutableSetOf()) { it[AlbumArtistsTable.artistId] }
        AlbumsTable.select(AlbumsTable.primaryArtistId)
            .where { AlbumsTable.id eq albumId }
            .singleOrNull()
            ?.get(AlbumsTable.primaryArtistId)
            ?.let { artists += it }
        return artists
    }

    private fun JdbcTransaction.persist(
        row: ResultRow, state: TrackMetadata, patch: MetadataPatch, policy: ScrapingPolicy? = null,
    ): PersistOutcome {
        val id = row[TracksTable.id]
        val (values, next) = state.edit(patch, MetadataState(row), policy)
        if (values["artworkId"] != state.values["artworkId"]) {
            values.text("artworkId")?.let { cover ->
                if (ArtworksTable.selectAll().where { ArtworksTable.id eq cover }.firstOrNull() == null) invalid("Unknown artwork")
            }
        }
        val relationChanged = patch.targetAlbumId != null ||
            relationFields.any { it != "artworkId" && values[it] != state.values[it] }
        val oldAlbumId = row[TracksTable.albumId]
        val oldTrackArtistIds = if (relationChanged) trackArtistIds(id) else emptySet()
        val oldAlbumArtistIds = if (relationChanged) albumArtistIds(oldAlbumId) else emptySet()
        val relationUpdate = if (relationChanged) {
            updateRelations(row, state.values, values, patch.targetAlbumId)
        } else null
        TracksTable.update({ TracksTable.id eq id }) {
            values.writeTo(it)
            next.save(it, row.writebackState(next).status)
            it[updatedAt] = System.currentTimeMillis()
        }
        if (values["musicbrainzRecordingId"] != state.values["musicbrainzRecordingId"]) {
            val recording = values.text("musicbrainzRecordingId")
            if (recording.isNullOrBlank()) removeRecordingLinks(listOf(id))
            else upsertExternalLink(ExternalEntityType.TRACK, id, "musicbrainz", recording, System.currentTimeMillis())
        }
        val genresChanged = state.values["genres"] != values["genres"]
        val genreIds = if (genresChanged) replaceGenres(id, values.genres()) else emptySet()
        val newAlbumId = relationUpdate?.newAlbumId ?: oldAlbumId
        val albumIds = mutableSetOf<String>()
        val artistIds = mutableSetOf<String>()
        if (relationUpdate != null || genresChanged) {
            albumIds += listOfNotNull(oldAlbumId, newAlbumId)
        }
        if (relationUpdate != null) {
            artistIds += oldTrackArtistIds
            artistIds += oldAlbumArtistIds
            artistIds += relationUpdate.artistIds
            artistIds += trackArtistIds(id)
            if (newAlbumId != oldAlbumId) artistIds += albumArtistIds(newAlbumId)
        }
        if (newAlbumId != null && listOf("discNumber", "discTotal", "trackNumber", "artworkId")
                .any { state.values[it] != values[it] }
        ) {
            albumIds += listOfNotNull(oldAlbumId, newAlbumId)
        }
        if (listOf("artworkId", "year", "discNumber", "trackNumber", "sortTitle")
                .any { state.values[it] != values[it] }
        ) {
            artistIds += trackArtistIds(id)
        }
        return PersistOutcome(albumIds, artistIds, genreIds)
    }

    internal fun audit(actor: UserPrincipal, event: String, detail: String) {
        AuthAuditLogsTable.insert {
            it[id] = UUID.randomUUID().toString()
            it[eventType] = event
            it[success] = true
            it[actorUserId] = actor.userId
            it[actorUsername] = actor.username
            it[AuthAuditLogsTable.detail] = detail.take(512)
            it[createdAt] = System.currentTimeMillis()
        }
    }
}
