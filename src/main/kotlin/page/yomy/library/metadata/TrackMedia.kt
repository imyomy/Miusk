package page.yomy.library.metadata

import page.yomy.auth.UserPrincipal
import page.yomy.common.ConflictException
import page.yomy.library.*
import page.yomy.library.scanner.LibraryScannerEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.jdbc.*
import kotlin.sequences.Sequence
import java.util.Base64
import javax.imageio.ImageIO
import javax.imageio.stream.MemoryCacheImageInputStream

@Serializable
internal data class WritebackError(val code: String, val message: String)

@Serializable
internal data class TrackMedia(
    val revision: Long,
    val artworkId: String?,
    val lyrics: String,
    val originalLyrics: String?,
    val pendingTags: Set<String>,
    val writebackStatus: WritebackStatus,
    val albumRevisions: Map<String, Long>,
    val writebackError: WritebackError? = null,
)

@Serializable
internal data class CoverEdit(
    val revision: Long,
    val albumRevisions: Map<String, Long>? = null,
    val image: String? = null,
    val remove: Boolean = false,
    val useCurrent: Boolean = false,
)

private fun ResultRow.albumRevisions(): Map<String, Long> {
    val album = this[TracksTable.albumId] ?: return emptyMap()
    return TracksTable.select(TracksTable.id, TracksTable.metadataRevision)
        .where { TracksTable.albumId eq album }
        .associate { it[TracksTable.id] to it[TracksTable.metadataRevision] }
}

internal fun lyricVariants(id: String) = LyricsTable.selectAll().where { LyricsTable.trackId eq id }
    .orderBy(LyricsTable.isPrimary, SortOrder.DESC).toList()

private fun List<ResultRow>.originalLyrics(): ResultRow? {
    if (none { it[LyricsTable.isPrimary] && it[LyricsTable.sourceType] == LyricsSourceType.MANUAL.name }) return null
    return filter { it[LyricsTable.sourceType] == LyricsSourceType.EMBEDDED.name ||
        it[LyricsTable.sourceType] == LyricsSourceType.SIDECAR_LRC.name }
        .sortedBy { it[LyricsTable.sourceType] != LyricsSourceType.EMBEDDED.name }
        .maxByOrNull { LibraryScannerEngine.lyricPriority(it[LyricsTable.isSynced], it[LyricsTable.content]) }
}

internal fun List<ResultRow>.pendingLyrics(embedded: Sequence<String> = asSequence()
    .filter { it[LyricsTable.sourceType] == LyricsSourceType.EMBEDDED.name }
    .map { it[LyricsTable.content] },
): Boolean {
    val manual = firstOrNull { it[LyricsTable.isPrimary] && it[LyricsTable.sourceType] == LyricsSourceType.MANUAL.name }
        ?: return false
    return manual[LyricsTable.content].trim() !in embedded
}

internal fun ResultRow.libraryRow(): ResultRow = MusicLibrariesTable.selectAll()
    .where { MusicLibrariesTable.id eq this@libraryRow[TracksTable.libraryId] }.single()

internal fun ResultRow.readonly(library: ResultRow = libraryRow()) =
    library[MusicLibrariesTable.isReadonly] || !library[MusicLibrariesTable.isEnabled] ||
        library[MusicLibrariesTable.sourceType] != "LOCAL_FS" || this[TracksTable.storageType] != "LOCAL"

internal fun ResultRow.writebackState(
    state: MetadataState = MetadataState(this),
    variants: List<ResultRow> = if (this[TracksTable.hasLyrics]) lyricVariants(this[TracksTable.id]) else emptyList(),
    readonly: Boolean = readonly(),
) = state.writeback(readonly, this[TracksTable.hasEmbeddedCover], variants.pendingLyrics())

internal suspend fun MetadataService.media(id: String) = db.dbRead {
    val row = load(id)
    val variants = lyricVariants(id)
    val lyrics = variants.firstOrNull()?.get(LyricsTable.content).orEmpty()
    val state = row.writebackState(variants = variants)
    TrackMedia(row[TracksTable.metadataRevision], row[TracksTable.artworkId], lyrics, variants.originalLyrics()?.get(LyricsTable.content),
        state.pending, state.status, row.albumRevisions(), tagWritePreviewError(row, state.pending))
}

internal fun checkRevision(matches: Boolean) {
    if (!matches) throw ConflictException("Metadata changed", "METADATA_VERSION_CONFLICT")
}

internal suspend fun ArtworkStore.upload(encoded: String): String = withContext(Dispatchers.IO) {
    if (encoded.length > 11_184_812) invalid("Cover too large")
    val bytes = try {
        Base64.getDecoder().decode(encoded)
    } catch (_: IllegalArgumentException) {
        invalid("Invalid image")
    }
    checkedCover(bytes).save(this@upload)
}

internal class CheckedCover(val bytes: ByteArray, val mime: String, val width: Int, val height: Int) {
    suspend fun save(store: ArtworkStore) =
        store.store(bytes, mime, width, height, ArtworkSourceType.MANUAL) ?: invalid("Invalid cover")
}

internal fun checkedCover(bytes: ByteArray, thumbnail: Boolean = false): CheckedCover {
    val mime = ArtworkStore.detectMimeFromBytes(bytes)
    if (bytes.size > 8 * 1024 * 1024 || mime !in setOf("image/jpeg", "image/png")) invalid("Invalid cover")
    val dimensions = try {
        MemoryCacheImageInputStream(bytes.inputStream()).use { input ->
            val reader = ImageIO.getImageReaders(input).asSequence().firstOrNull() ?: invalid("Invalid image")
            try {
                reader.input = input
                val w = reader.getWidth(0)
                val h = reader.getHeight(0)
                if (w !in 1..8192 || h !in 1..8192 || w.toLong() * h > 16_777_216) invalid("Cover too large")
                if (thumbnail) {
                    val step = (maxOf(w, h) + 127) / 128
                    val param = reader.defaultReadParam.apply { setSourceSubsampling(step, step, 0, 0) }
                    val image = reader.read(0, param)
                    val out = java.io.ByteArrayOutputStream()
                    if (!ImageIO.write(image, "png", out)) invalid("Invalid cover")
                    return CheckedCover(out.toByteArray(), "image/png", image.width, image.height)
                }
                reader.read(0).flush()
                w to h
            } finally {
                reader.dispose()
            }
        }
    } catch (_: java.io.IOException) {
        invalid("Invalid image")
    }
    return CheckedCover(bytes, mime!!, dimensions.first, dimensions.second)
}

internal suspend fun MetadataService.cover(id: String, edit: CoverEdit, store: ArtworkStore, actor: UserPrincipal): TrackMedia {
    if (listOf(edit.remove, edit.image != null, edit.useCurrent).count { it } != 1) invalid("Choose one cover action")
    if (edit.useCurrent && edit.albumRevisions == null) invalid("Album required")
    val uploaded = edit.image?.let { store.upload(it) }
    db.dbWrite {
        val row = load(id)
        checkRevision(row[TracksTable.metadataRevision] == edit.revision)
        val cover = if (edit.useCurrent) row[TracksTable.artworkId] ?: invalid("No current artwork") else uploaded
        val targets = edit.albumRevisions?.also {
            checkRevision(id in it && it == row.albumRevisions())
        } ?: mapOf(id to edit.revision)
        val libraries = MusicLibrariesTable.selectAll().associateBy { it[MusicLibrariesTable.id] }
        for ((target, revision) in targets) {
            val item = load(target)
            val patch = if (cover == null) MetadataPatch(revision, clear = setOf("artworkId"))
                else MetadataPatch(revision, buildJsonObject { put("artworkId", cover) })
            val state = MetadataState(item)
            val current = state.response(buildJsonObject { put("artworkId", item[TracksTable.artworkId]) })
            val next = current.edit(patch, state).second
            TracksTable.update({ TracksTable.id eq target }) {
                it[artworkId] = cover
                it[updatedAt] = System.currentTimeMillis()
                val readonly = item.readonly(libraries.getValue(item[TracksTable.libraryId]))
                next.save(it, item.writebackState(next, readonly = readonly).status)
            }
        }
        row[TracksTable.albumId]?.let { refreshAlbumOrder(it) }
        refreshArtistArtworkForTracks(targets.keys)
        audit(actor, "COVER_UPDATED", "$id cover=$cover tracks=${targets.size}")
    }
    return media(id)
}

@Serializable
internal data class LyricsEdit(val revision: Long, val content: String = "", val restore: Boolean = false)

private val timedLyrics = Regex("""(?m)^[ \t]*[\[<]\d{1,3}:\d{2}(?:[.:]\d+)?[\]>]""")

internal fun LyricsEdit.checkedText(): String {
    val text = content.removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n')
    if (restore && text.isNotEmpty()) invalid("Cannot restore and replace lyrics")
    if ((!restore && text.isBlank()) || '\u0000' in text || text.toByteArray().size > 1024 * 1024) invalid("Invalid lyrics")
    return text
}

internal fun JdbcTransaction.replaceLyrics(id: String, text: String, restore: Boolean, sqlite: Boolean) {
    val synced = timedLyrics.containsMatchIn(text)
    val original = if (restore) lyricVariants(id).originalLyrics() ?: invalid("No source lyrics") else null
    LyricsTable.update({ LyricsTable.trackId eq id }) { it[isPrimary] = false }
    val now = System.currentTimeMillis()
    if (original != null) {
        // Keep the manual version as an alternate while scans manage the primary again.
        LyricsTable.update({ LyricsTable.id eq original[LyricsTable.id] }) { it[isPrimary] = true }
    } else {
        LyricsTable.deleteWhere {
            (LyricsTable.trackId eq id) and (LyricsTable.sourceType eq LyricsSourceType.MANUAL.name)
        }
        LyricsTable.insert {
            it[LyricsTable.id] = java.util.UUID.randomUUID().toString()
            it[trackId] = id
            it[content] = text
            it[format] = if (synced) "LRC" else "PLAIN"
            it[isSynced] = synced
            it[sourceType] = LyricsSourceType.MANUAL.name
            it[isPrimary] = true
            it[updatedAt] = now
        }
    }
    if (sqlite) {
        val conn = connection.connection as java.sql.Connection
        conn.clearLyrics(listOf(id))
        conn.syncLyrics(listOf(id))
    }
}

internal suspend fun MetadataService.saveLyrics(id: String, edit: LyricsEdit, actor: UserPrincipal): TrackMedia {
    val text = edit.checkedText()
    db.dbWrite {
        val row = load(id)
        checkRevision(row[TracksTable.metadataRevision] == edit.revision)
        replaceLyrics(id, text, edit.restore, this@saveLyrics.db.isSqlite)
        TracksTable.update({ TracksTable.id eq id }) {
            it[hasLyrics] = true
            it[writebackStatus] = row.writebackState(variants = lyricVariants(id)).status.name
            it[metadataRevision] = edit.revision + 1
            it[updatedAt] = System.currentTimeMillis()
        }
        audit(actor, if (edit.restore) "LYRICS_RESTORED" else "LYRICS_UPDATED", id)
    }
    return media(id)
}
