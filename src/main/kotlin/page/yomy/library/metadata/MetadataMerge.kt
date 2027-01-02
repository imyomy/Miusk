package page.yomy.library.metadata

import page.yomy.library.*
import page.yomy.library.scanner.ArtistNameSplitter
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import org.jetbrains.exposed.v1.core.ResultRow
import org.jetbrains.exposed.v1.core.statements.UpdateBuilder

// Only edited fields need a second copy of the last scanned value.
@Serializable
internal data class FieldOverride(
    val value: JsonElement,
    val file: JsonElement,
    val source: MetadataSource,
    val derivedFrom: String? = null,
)

internal data class WritebackState(val status: WritebackStatus, val pending: Set<String>)

internal fun MetadataState?.writeback(readonly: Boolean, embeddedCover: Boolean, pendingLyrics: Boolean): WritebackState {
    val overrides = this?.overrides.orEmpty()
    val fields = buildSet {
        for ((key, field) in overrides) {
            if (key.startsWith("custom.") || key == "musicbrainzRecordingId") continue
            // A sidecar can supply the displayed artwork without any picture in the audio.
            if (key == "artworkId" && !embeddedCover) {
                if (field.value != JsonNull) add(key)
            } else if (field.value != field.file) add(key)
        }
        if (pendingLyrics) add("lyrics")
    }
    val status = when {
        readonly -> WritebackStatus.READ_ONLY
        fields.isNotEmpty() -> WritebackStatus.PENDING_WRITE
        overrides.values.any { it.value != it.file } -> WritebackStatus.LIBRARY_ONLY
        else -> WritebackStatus.SYNCED
    }
    return WritebackState(status, fields)
}

internal data class MetadataState(
    val locks: Set<String>,
    val overrides: Map<String, FieldOverride>,
    val revision: Long,
) {
    constructor(row: ResultRow) : this(
        Json.decodeFromString<Set<String>>(row[TracksTable.lockedFields]),
        Json.decodeFromString<Map<String, FieldOverride>>(row[TracksTable.metadataOverrides]),
        row[TracksTable.metadataRevision],
    )

    fun save(stmt: UpdateBuilder<*>, status: WritebackStatus) {
        stmt[TracksTable.lockedFields] = Json.encodeToString(locks.sorted())
        stmt[TracksTable.metadataOverrides] = Json.encodeToString(overrides)
        stmt[TracksTable.metadataRevision] = revision
        stmt[TracksTable.metadataSource] = when {
            overrides.values.any { it.source == MetadataSource.MANUAL } -> MetadataSource.MANUAL
            overrides.values.any { it.source == MetadataSource.PLUGIN_SCRAPE } -> MetadataSource.PLUGIN_SCRAPE
            else -> MetadataSource.FILE_TAG
        }.name
        stmt[TracksTable.writebackStatus] = status.name
    }

    fun response(current: JsonObject): TrackMetadata {
        val keys = current.keys + locks + overrides.keys
        val file = JsonObject(keys.associateWith { overrides[it]?.file ?: current[it] ?: JsonNull })
        return TrackMetadata(revision, current, file, locks, keys.associateWith { overrides[it]?.source ?: MetadataSource.FILE_TAG })
    }
}

internal fun ResultRow.metadataValues(
    artists: List<String>,
    albumTitle: String?,
    genres: List<String>,
): JsonObject = buildJsonObject {
    put("artists", JsonArray(artists.map(::JsonPrimitive)))
    put("albumTitle", albumTitle)
    put("albumArtists", JsonArray(this@metadataValues[TracksTable.displayAlbumArtist].orEmpty()
        .split(" / ").filter(String::isNotBlank).map(::JsonPrimitive)))
    put("artworkId", this@metadataValues[TracksTable.artworkId])
    put("title", this@metadataValues[TracksTable.title])
    put("sortTitle", this@metadataValues[TracksTable.sortTitle])
    put("trackNumber", this@metadataValues[TracksTable.trackNumber])
    put("trackTotal", this@metadataValues[TracksTable.trackTotal])
    put("discNumber", this@metadataValues[TracksTable.discNumber])
    put("discTotal", this@metadataValues[TracksTable.discTotal])
    put("discSubtitle", this@metadataValues[TracksTable.discSubtitle])
    put("year", this@metadataValues[TracksTable.year])
    put("originalYear", this@metadataValues[TracksTable.originalYear])
    put("releaseDate", this@metadataValues[TracksTable.releaseDate])
    put("bpm", this@metadataValues[TracksTable.bpm])
    put("grouping", this@metadataValues[TracksTable.grouping])
    put("musicbrainzRecordingId", this@metadataValues[TracksTable.musicbrainzRecordingId])
    put("comment", this@metadataValues[TracksTable.comment])
    put("genres", JsonArray(genres.map(::JsonPrimitive)))
    Json.parseToJsonElement(this@metadataValues[TracksTable.customFields]).jsonObject.forEach { (key, value) ->
        put("custom.$key", value)
    }
}

internal fun ResultRow.currentValues(genres: List<String>): JsonObject =
    metadataValues(artistNames(), albumRow()?.tagAlbumTitle(), genres)

internal fun JsonObject.text(key: String) = get(key)?.jsonPrimitive?.contentOrNull
internal fun JsonObject.number(key: String) = get(key)?.jsonPrimitive?.intOrNull
internal fun JsonObject.genres() = getValue("genres").jsonArray.map { it.jsonPrimitive.content }

internal fun JsonObject.writeTo(stmt: UpdateBuilder<*>) {
    stmt[TracksTable.artworkId] = text("artworkId")
    stmt[TracksTable.title] = text("title")!!
    stmt[TracksTable.sortTitle] = text("sortTitle")!!
    stmt[TracksTable.trackNumber] = number("trackNumber")
    stmt[TracksTable.trackTotal] = number("trackTotal")
    stmt[TracksTable.discNumber] = number("discNumber")!!
    stmt[TracksTable.discTotal] = number("discTotal")
    stmt[TracksTable.discSubtitle] = text("discSubtitle")
    stmt[TracksTable.year] = number("year")
    stmt[TracksTable.originalYear] = number("originalYear")
    stmt[TracksTable.releaseDate] = text("releaseDate")
    stmt[TracksTable.bpm] = number("bpm")
    stmt[TracksTable.grouping] = text("grouping")
    stmt[TracksTable.musicbrainzRecordingId] = text("musicbrainzRecordingId")
    stmt[TracksTable.comment] = text("comment")
    stmt[TracksTable.customFields] = JsonObject(filter { it.key.startsWith("custom.") && it.value != JsonNull }
        .mapKeys { it.key.removePrefix("custom.") }).toString()
}

internal fun TrackMetadata.edit(
    patch: MetadataPatch,
    previous: MetadataState,
    policy: ScrapingPolicy? = null,
): Pair<JsonObject, MetadataState> {
    val manual = policy == null
    val source = if (manual) MetadataSource.MANUAL else MetadataSource.PLUGIN_SCRAPE
    val fields = patch.fields()
    val changes = patch.changes.mapValues { (key, value) -> checkedValue(key, value) }.toMutableMap()
    patch.clear.forEach { changes[it] = cleared(it) }
    val restore = patch.restore.toMutableSet()
    val unlock = patch.unlock.toMutableSet()
    val derived = mutableMapOf<String, String>()
    for ((key, override) in previous.overrides) {
        if (key in fields || override.derivedFrom == null) continue
        if (override.derivedFrom in restore) restore += key
        if (override.derivedFrom in unlock) unlock += key
    }
    fun available(key: String, parent: String) = key !in fields &&
        (key !in lockedFields || previous.overrides[key]?.derivedFrom == parent) &&
        (policy == null || policy.allows(key, this))
    if ("releaseDate" in changes && available("year", "releaseDate")) {
        changes["year"] = JsonPrimitive(changes.getValue("releaseDate").jsonPrimitive.contentOrNull?.take(4)?.toInt())
        derived["year"] = "releaseDate"
    }
    if ("year" in fields && "year" in changes && available("releaseDate", "year") && values.text("releaseDate") != null) {
        val year = changes.getValue("year").jsonPrimitive.contentOrNull?.padStart(4, '0')
        val date = values.text("releaseDate")!!
        if (date.take(4) != year) {
            changes["releaseDate"] = if (year == null) JsonNull else checkedValue("releaseDate", JsonPrimitive(year + date.drop(4)))
            derived["releaseDate"] = "year"
        }
    }
    if ("title" in changes && available("sortTitle", "title") &&
        values.text("sortTitle") == ArtistNameSplitter.computeSortName(values.text("title")!!)) {
        changes["sortTitle"] = JsonPrimitive(ArtistNameSplitter.computeSortName(changes.getValue("title").jsonPrimitive.content))
        derived["sortTitle"] = "title"
    }
    val locks = (lockedFields + patch.lock + if (manual) changes.keys else emptySet()) - unlock - restore
    val next = values.toMutableMap()
    next.putAll(changes)
    restore.forEach { next[it] = fileValues[it] ?: JsonNull }
    val result = JsonObject(next.filterNot { it.key.startsWith("custom.") && it.value == JsonNull })
    for (prefix in listOf("track", "disc")) {
        val number = prefix + "Number"
        val total = prefix + "Total"
        if ((number in fields || total in fields) && (result.number(number) ?: 0) > (result.number(total) ?: Int.MAX_VALUE)) {
            invalid("$number exceeds $total")
        }
    }
    if ("year" in changes || "releaseDate" in changes || "year" in restore || "releaseDate" in restore) {
        val y = result.text("releaseDate")?.take(4)?.toIntOrNull()
        if (y != null && y != result.number("year")) invalid("Release date and year disagree")
    }
    // A lock can protect an older FILE_TAG value. Preserve its newer file snapshot on unrelated edits.
    val overrides = previous.overrides.toMutableMap()
    restore.forEach { overrides.remove(it) }
    for (key in patch.lock + patch.unlock) {
        overrides[key]?.let { overrides[key] = it.copy(derivedFrom = null) }
    }
    for (key in changes.keys) {
        overrides[key] = FieldOverride(result[key] ?: JsonNull, fileValues[key] ?: JsonNull, source, derived[key])
    }
    if (locks.size > 512 || overrides.size > 512 || Json.encodeToString(overrides).length > 1048576) invalid("Too many metadata changes")
    return result to MetadataState(locks, overrides, revision + 1)
}

// Called under the batch write transaction. Custom fields currently live only in the library.
internal fun MetadataState.rescan(
    item: NormalizedTrackInput,
    current: JsonObject,
    policy: ScrapingPolicy,
): Pair<JsonObject, MetadataState> {
    val file = buildJsonObject {
        put("artists", JsonArray(item.trackArtists.filter { it.role == page.yomy.tagger.CreditRole.ARTIST }.map { JsonPrimitive(it.name) }))
        put("albumArtists", JsonArray(item.displayAlbumArtist.orEmpty().split(" / ").filter(String::isNotBlank).map(::JsonPrimitive)))
        put("albumTitle", item.albumTitle)
        put("artworkId", item.artworkId)
        put("title", item.title)
        put("sortTitle", item.sortTitle)
        put("trackNumber", item.trackNumber)
        put("trackTotal", item.trackTotal)
        put("discNumber", item.discNumber)
        put("discTotal", item.discTotal)
        put("discSubtitle", item.discSubtitle)
        put("year", item.year)
        put("originalYear", item.originalYear)
        put("releaseDate", item.releaseDate)
        put("bpm", item.bpm)
        put("grouping", item.grouping)
        put("musicbrainzRecordingId", item.musicbrainzRecordingId)
        put("comment", item.comment)
        put("genres", JsonArray(item.genres.map { JsonPrimitive(it.first) }))
    }
    val result = file.toMutableMap()
    val retained = mutableMapOf<String, FieldOverride>()
    for (key in locks + overrides.keys) {
        val old = overrides[key]
        val scanned = file[key] ?: JsonNull
        val preferOnline = policy.mode != ScrapingMode.DISABLED &&
            (policy.fields[key] ?: policy.mode) == ScrapingMode.PREFER_ONLINE
        if (key in locks || key.startsWith("custom.") ||
            (old?.source == MetadataSource.PLUGIN_SCRAPE && (preferOnline || scanned.emptyValue()))) {
            val value = old?.value ?: current[key] ?: JsonNull
            result[key] = value
            if (old != null || value != scanned) {
                retained[key] = old?.copy(file = scanned) ?: FieldOverride(value, scanned, MetadataSource.FILE_TAG)
            }
        }
    }
    // A locked year and a new file date may disagree. Keep the last consistent companion
    // value until the lock is released, while still exposing the new file value for restore.
    fun preserveCompanion(key: String, parent: String) {
        if (parent !in locks || key in locks) return
        val value = current.getValue(key)
        result[key] = value
        retained[key] = FieldOverride(value, file.getValue(key), overrides[parent]?.source ?: MetadataSource.FILE_TAG, parent)
    }
    val dateYear = result.getValue("releaseDate").jsonPrimitive.contentOrNull?.take(4)?.toIntOrNull()
    if (dateYear != null && dateYear != result.getValue("year").jsonPrimitive.intOrNull) {
        preserveCompanion("releaseDate", "year")
        preserveCompanion("year", "releaseDate")
    }
    for (prefix in listOf("track", "disc")) {
        val number = prefix + "Number"
        val total = prefix + "Total"
        if ((result.getValue(number).jsonPrimitive.intOrNull ?: 0) > (result.getValue(total).jsonPrimitive.intOrNull ?: Int.MAX_VALUE)) {
            preserveCompanion(total, number)
            preserveCompanion(number, total)
        }
    }
    return JsonObject(result) to MetadataState(locks, retained, revision + 1)
}
