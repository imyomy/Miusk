package page.yomy.library.metadata

import page.yomy.auth.UserPrincipal
import page.yomy.common.*
import page.yomy.library.*
import page.yomy.library.scanner.computeQuickHashSafe
import page.yomy.tagger.*
import kotlinx.coroutines.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.jdbc.*
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID

@Serializable
internal data class WritebackRequest(val revision: Long, val fields: Set<String>)

@Serializable
internal data class WritebackResult(val backup: String)

private data class Target(val path: Path, val size: Long, val modified: Long, val hash: String) {
    fun checkSource() {
        if (path.toRealPath() != path || Files.size(path) != size ||
            Files.getLastModifiedTime(path).toMillis() != modified || computeQuickHashSafe(path, size) != hash)
            throw ConflictException("Rescan changed file", "TAG_FILE_CHANGED")
    }
}

private fun ResultRow.target(): Target {
    val libraryId = this[TracksTable.libraryId]
    val library = libraryRow()
    if (readonly(library))
        throw ForbiddenException("Library is not writable", "TAG_READ_ONLY")
    if (ScanJobsTable.select(ScanJobsTable.id).where {
            ((ScanJobsTable.libraryId eq libraryId) or ScanJobsTable.libraryId.isNull()) and
                (ScanJobsTable.status inList listOf("QUEUED", "RUNNING"))
        }.limit(1).any()) throw ConflictException("Scan active", "TAG_SCAN_ACTIVE")
    val root = Path.of(library[MusicLibrariesTable.rootUri]).toRealPath()
    val relative = Path.of(this[TracksTable.relativePath])
    val path = root.resolve(relative).normalize()
    if (relative.isAbsolute || !path.startsWith(root) || this[TracksTable.missingSince] != null)
        throw NotFoundApiException("Missing file", "TRACK_FILE_MISSING")
    if (path.fileName.toString().substringAfterLast('.').lowercase() !in SafeTagWriter.writableExtensions)
        throw ValidationException("Unsupported format", "TAG_UNSUPPORTED")
    return Target(path, this[TracksTable.fileSize], this[TracksTable.fileMtimeMs],
        this[TracksTable.fileQuickHash] ?: throw ConflictException("Rescan required", "TAG_FILE_CHANGED"))
}

private fun ArtworkStore.picture(id: String): EmbeddedPicture {
    val art = ArtworksTable.selectAll().where { ArtworksTable.id eq id }.single()
    val file = resolveExistingFile(art[ArtworksTable.storagePath])
        ?: throw NotFoundApiException("Artwork missing", "ARTWORK_NOT_FOUND")
    val bytes = Files.newInputStream(file).use { it.readNBytes(16 * 1024 * 1024 + 1) }
    require(bytes.size.toLong() == art[ArtworksTable.fileSize])
    return EmbeddedPicture(art[ArtworksTable.mimeType], PictureType.FRONT_COVER, data = bytes,
        width = art[ArtworksTable.width], height = art[ArtworksTable.height])
}

private fun MetadataState.patch(id: String, fields: Set<String>, pending: Set<String>, store: ArtworkStore): TagWritePatch {
    // Media replacement is opt-in. Never serialize scanner defaults or unrelated custom fields.
    checkRevision(fields.isNotEmpty() && pending.containsAll(fields) &&
        fields.containsAll(pending - setOf("lyrics", "artworkId")))
    val values = JsonObject(overrides.filterKeys { it in fields }.mapValues { it.value.value })
    fun string(key: String) = if (key in values) values.text(key).orEmpty() else null
    fun names(key: String) = values[key]?.jsonArray?.map { it.jsonPrimitive.content }
    val clear = mutableSetOf<NumberTag>()
    fun number(key: String, tag: NumberTag): Int? {
        if (values[key] == JsonNull) clear.add(tag)
        return values.number(key)
    }
    val lyrics = if ("lyrics" in fields) {
        val row = LyricsTable.selectAll().where {
            (LyricsTable.trackId eq id) and (LyricsTable.sourceType eq LyricsSourceType.MANUAL.name) and
                (LyricsTable.isPrimary eq true)
        }.singleOrNull() ?: invalid("Missing edited lyrics")
        val synced = row[LyricsTable.isSynced]
        listOf(EmbeddedLyrics(text = row[LyricsTable.content].trim(), isSynced = synced,
            format = if (synced) LyricsFormat.LRC else LyricsFormat.PLAIN))
    } else null
    return TagWritePatch(
        title = string("title"), sortTitle = string("sortTitle"), artists = names("artists"),
        album = string("albumTitle"), albumArtists = names("albumArtists"), genres = names("genres"),
        trackNumber = number("trackNumber", NumberTag.TRACK), trackTotal = number("trackTotal", NumberTag.TRACK_TOTAL),
        discNumber = number("discNumber", NumberTag.DISC), discTotal = number("discTotal", NumberTag.DISC_TOTAL),
        bpm = number("bpm", NumberTag.BPM), clearNumbers = clear, discSubtitle = string("discSubtitle"),
        releaseDate = string("releaseDate") ?: string("year"), originalDate = string("originalYear"),
        comment = string("comment"), grouping = string("grouping"), lyrics = lyrics,
        pictures = if ("artworkId" in fields) listOfNotNull(values.text("artworkId")?.let(store::picture)) else null,
    )
}

private fun replaceEmbeddedLyrics(id: String, lyrics: EmbeddedLyrics) {
    LyricsTable.deleteWhere { (LyricsTable.trackId eq id) and (LyricsTable.sourceType eq LyricsSourceType.EMBEDDED.name) }
    LyricsTable.insert {
        it[LyricsTable.id] = UUID.randomUUID().toString()
        it[trackId] = id
        it[content] = lyrics.text
        it[format] = lyrics.format.name
        it[isSynced] = lyrics.isSynced
        it[sourceType] = LyricsSourceType.EMBEDDED.name
        it[isPrimary] = false
        it[updatedAt] = System.currentTimeMillis()
    }
}

internal fun ResultRow.writebackPreviewTarget(): Path? {
    if (this[TracksTable.storageType] != "LOCAL" || this[TracksTable.missingSince] != null) return null
    val library = libraryRow()
    if (library[MusicLibrariesTable.sourceType] != "LOCAL_FS") return null
    val root = runCatching { Path.of(library[MusicLibrariesTable.rootUri]).toRealPath() }.getOrNull() ?: return null
    val relative = runCatching { Path.of(this[TracksTable.relativePath]) }.getOrNull() ?: return null
    val path = root.resolve(relative).normalize()
    if (relative.isAbsolute || !path.startsWith(root)) return null
    if (path.fileName.toString().substringAfterLast('.').lowercase() !in SafeTagWriter.writableExtensions) return null
    if (!Files.isRegularFile(path, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return null
    val real = runCatching { path.toRealPath() }.getOrNull() ?: return null
    return real.takeIf { it == path }
}

internal fun MetadataState.writebackValidationPatch(pending: Set<String>): TagWritePatch? {
    val keys = pending.filterTo(mutableSetOf()) { it in setOf("comment", "releaseDate") }
    if (keys.isEmpty()) return null
    fun value(key: String): String? {
        if (key !in keys) return null
        val element = overrides[key]?.value ?: return ""
        if (element is JsonNull) return ""
        return (element as? JsonPrimitive)?.contentOrNull ?: ""
    }
    return TagWritePatch(
        comment = value("comment"),
        releaseDate = value("releaseDate"),
    )
}


internal fun tagWritePreviewError(row: ResultRow, pending: Set<String>): WritebackError? {
    val patch = MetadataState(row).writebackValidationPatch(pending) ?: return null
    val path = row.writebackPreviewTarget() ?: return null
    return try {
        SafeTagWriter.validate(path, patch)
        null
    } catch (e: TagWriteException) {
        val code = e.code ?: return null
        WritebackError(code, e.message ?: "Unsupported tag write")
    } catch (_: Exception) {
        null
    }
}

internal suspend fun MetadataService.writeback(id: String, request: WritebackRequest, store: ArtworkStore, actor: UserPrincipal) =
    withContext(Dispatchers.IO) {
        try {
            val (target, patch) = db.dbRead {
                val row = load(id)
                checkRevision(row[TracksTable.metadataRevision] == request.revision)
                val state = MetadataState(row)
                row.target() to state.patch(id, request.fields, row.writebackState(state, readonly = false).pending, store)
            }
            target.checkSource()
            val prepared = try {
                SafeTagWriter.prepare(target.path, patch)
            } catch (e: TagWriteException) {
                val code = e.code
                if (code != null) throw ValidationException(e.message ?: "Unsupported tag write", code)
                throw e
            }
            prepared.use { write ->
                val backup = write.backup.fileName.toString()
                val size = Files.size(write.staged)
                val hash = checkNotNull(computeQuickHashSafe(write.staged, size))
                ensureActive()
                // Don't allow cancellation between the atomic move and the transaction outcome.
                withContext(NonCancellable) {
                    try {
                        db.dbWrite {
                            maxAttempts = 1
                            val row = load(id)
                            val state = MetadataState(row)
                            checkRevision(state.revision == request.revision && row.target() == target)
                            target.checkSource()
                            write.commit()
                            val next = state.copy(revision = state.revision + 1,
                                overrides = state.overrides.mapValues { (key, value) ->
                                    if (key in request.fields) value.copy(file = value.value) else value
                                })
                            patch.lyrics?.single()?.let { replaceEmbeddedLyrics(id, it) }
                            val embedded = patch.pictures?.isNotEmpty() ?: row[TracksTable.hasEmbeddedCover]
                            val status = next.writeback(false, embedded, lyricVariants(id).pendingLyrics()).status
                            TracksTable.update({ TracksTable.id eq id }) {
                                next.save(it, status)
                                it[hasEmbeddedCover] = embedded
                                it[lastWrittenAt] = System.currentTimeMillis()
                                it[fileSize] = size
                                it[fileMtimeMs] = Files.getLastModifiedTime(target.path).toMillis()
                                it[fileQuickHash] = hash
                                it[updatedAt] = System.currentTimeMillis()
                            }
                            if (patch.pictures != null) row[TracksTable.albumId]?.let { refreshAlbumOrder(it) }
                            audit(actor, "TAGS_WRITTEN", "$id backup=$backup fields=" + request.fields.joinToString())
                        }
                    } catch (e: Throwable) {
                        try {
                            write.rollback()
                        } catch (failure: TagWriteException) {
                            throw ConflictException("Check backup $backup", "TAG_RECOVERY_REQUIRED")
                        }
                        throw e
                    }
                }
                WritebackResult(backup)
            }
        } catch (e: ApiException) {
            throw e
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw ConflictException("Tag write failed", "TAG_WRITE_FAILED")
        }
    }
