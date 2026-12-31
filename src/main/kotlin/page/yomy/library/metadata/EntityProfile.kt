package page.yomy.library.metadata

import page.yomy.auth.UserPrincipal
import page.yomy.common.NotFoundApiException
import page.yomy.library.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.jdbc.*
import java.security.MessageDigest

@Serializable
internal data class ProfileTrack(val id: String, val title: String, val disc: Int, val artist: String)

@Serializable
internal data class EntityProfile(
    val revision: Long,
    val values: Map<String, String>,
    val originals: Map<String, String>,
    val lockedFields: Set<String>,
    val trackCount: Int,
    val tracks: List<ProfileTrack>,
    val preview: String,
)

@Serializable
internal data class ProfileEdit(
    val revision: Long,
    val preview: String,
    val changes: Map<String, String> = emptyMap(),
    val restore: Set<String> = emptySet(),
)

internal fun String.profileValues(): Map<String, String> =
    if (this == "{}") emptyMap() else Json.decodeFromString(this)

// Track tags and grouping use the scanned names even when the entity has a display override.
internal fun ResultRow.tagAlbumTitle() = this[AlbumsTable.profileOriginals].profileValues()["title"] ?: this[AlbumsTable.title]
internal fun ResultRow.tagArtistName() = this[ArtistsTable.profileOriginals].profileValues()["name"] ?: this[ArtistsTable.name]

private fun affectedTracks(album: Boolean, id: String): List<ProfileTrack> {
    val selection = if (album) TracksTable.albumId eq id else {
        val credited = TrackArtistsTable.select(TrackArtistsTable.trackId).where { TrackArtistsTable.artistId eq id }
        val albums = AlbumArtistsTable.select(AlbumArtistsTable.albumId).where { AlbumArtistsTable.artistId eq id }
        val primary = AlbumsTable.select(AlbumsTable.id).where { AlbumsTable.primaryArtistId eq id }
        (TracksTable.id inSubQuery credited) or (TracksTable.albumId inSubQuery albums) or (TracksTable.albumId inSubQuery primary)
    }
    return TracksTable.select(TracksTable.id, TracksTable.title, TracksTable.discNumber, TracksTable.displayArtist)
        .where { selection and TracksTable.missingSince.isNull() }
        .orderBy(TracksTable.albumId to SortOrder.ASC, TracksTable.discNumber to SortOrder.ASC,
            TracksTable.trackNumber to SortOrder.ASC, TracksTable.id to SortOrder.ASC)
        .map { ProfileTrack(it[TracksTable.id], it[TracksTable.title], it[TracksTable.discNumber], it[TracksTable.displayArtist]) }
}

private fun readProfile(album: Boolean, id: String, tracks: List<ProfileTrack>): EntityProfile {
    val row = if (album) AlbumsTable.selectAll().where { AlbumsTable.id eq id }.singleOrNull()
        ?: throw NotFoundApiException("Album not found", "ALBUM_NOT_FOUND")
    else ArtistsTable.selectAll().where { ArtistsTable.id eq id }.singleOrNull()
        ?: throw NotFoundApiException("Artist not found", "ARTIST_NOT_FOUND")
    val values = if (album) mapOf(
        "title" to row[AlbumsTable.title], "sortTitle" to row[AlbumsTable.sortTitle],
        "releaseDate" to row[AlbumsTable.releaseDate].orEmpty(),
    ) else mapOf(
        "name" to row[ArtistsTable.name], "aliases" to row[ArtistsTable.aliases],
        "biography" to row[ArtistsTable.biography].orEmpty(),
    )
    val originals = row[if (album) AlbumsTable.profileOriginals else ArtistsTable.profileOriginals].profileValues()
    val revision = row[if (album) AlbumsTable.metadataRevision else ArtistsTable.metadataRevision]
    val digest = MessageDigest.getInstance("SHA-256")
    digest.update(id.toByteArray())
    tracks.forEach { digest.update(Json.encodeToString(it).toByteArray()) }
    digest.update(Json.encodeToString(values).toByteArray())
    digest.update(Json.encodeToString(originals).toByteArray())
    return EntityProfile(revision, values, originals.filterKeys { it in values }, originals.keys.intersect(values.keys),
        tracks.size, tracks.take(50), digest.digest().toHexString())
}

internal suspend fun MetadataService.profile(kind: String, id: String) = db.dbRead {
    readProfile(kind == "albums", id, affectedTracks(kind == "albums", id))
}

private fun checkedProfileValue(key: String, raw: String): String {
    if (raw.length > 16384) invalid("Profile field too long")
    val value = raw.trim()
    if ('\u0000' in value) invalid("Invalid text")
    return when (key) {
        "title", "sortTitle", "releaseDate" -> checkedValue(key, JsonPrimitive(value)).jsonPrimitive.content
        "name" -> value.takeIf { it.length in 1..255 } ?: invalid("Invalid artist name")
        "aliases" -> {
            val names = value.lines().map(String::trim).filter(String::isNotEmpty).distinct()
            if (names.size > 32 || names.any { it.length > 255 }) invalid("Invalid aliases")
            names.joinToString("\n")
        }
        "biography" -> value.takeIf { it.length <= 16384 } ?: invalid("Biography too long")
        else -> invalid("Unknown profile field")
    }
}

internal suspend fun MetadataService.editProfile(kind: String, id: String, edit: ProfileEdit, actor: UserPrincipal) = db.dbWrite {
    val album = kind == "albums"
    val tracks = affectedTracks(album, id)
    val current = readProfile(album, id, tracks)
    checkRevision(edit.revision == current.revision && edit.preview == current.preview)
    val fields = edit.changes.keys + edit.restore
    if (fields.isEmpty() || fields.size != edit.changes.size + edit.restore.size ||
        !current.values.keys.containsAll(fields) || !current.lockedFields.containsAll(edit.restore)) invalid("Invalid profile fields")
    val values = current.values.toMutableMap()
    val originals = current.originals.toMutableMap()
    for ((key, raw) in edit.changes) {
        values[key] = checkedProfileValue(key, raw)
        originals.putIfAbsent(key, current.values.getValue(key))
    }
    for (key in edit.restore) values[key] = originals.remove(key)!!
    val locks = Json.encodeToString(originals.keys.sorted())
    val now = System.currentTimeMillis()
    if (album) {
        val row = AlbumsTable.selectAll().where { AlbumsTable.id eq id }.single()
        val sourceYear = row[AlbumsTable.profileOriginals].profileValues()["_year"] ?: row[AlbumsTable.year]?.toString().orEmpty()
        if ("releaseDate" in originals) originals["_year"] = sourceYear
        AlbumsTable.update({ AlbumsTable.id eq id }) {
            it[title] = values.getValue("title")
            it[sortTitle] = values.getValue("sortTitle")
            if ("releaseDate" in fields) {
                val date = values.getValue("releaseDate").ifEmpty { null }
                it[releaseDate] = date
                it[year] = if ("releaseDate" in edit.restore) sourceYear.toIntOrNull() else date?.take(4)?.toInt()
            }
            it[lockedFields] = locks
            it[profileOriginals] = Json.encodeToString(originals)
            it[metadataRevision] = current.revision + 1
            it[updatedAt] = now
        }
    } else {
        ArtistsTable.update({ ArtistsTable.id eq id }) {
            it[name] = values.getValue("name")
            it[aliases] = values.getValue("aliases")
            it[biography] = values.getValue("biography").ifEmpty { null }
            it[lockedFields] = locks
            it[profileOriginals] = Json.encodeToString(originals)
            it[metadataRevision] = current.revision + 1
            it[updatedAt] = now
        }
    }
    if (this@editProfile.db.isSqlite && fields.any { it != "biography" && it != "releaseDate" }) {
        syncSearchIndex(if (album) SearchEntityType.ALBUM else SearchEntityType.ARTIST, listOf(id))
        if (fields.any { it in setOf("title", "name", "aliases") }) {
            syncSearchIndex(SearchEntityType.TRACK, tracks.map { it.id })
        }
    }
    audit(actor, if (album) "ALBUM_PROFILE_UPDATED" else "ARTIST_PROFILE_UPDATED",
        "$id revision=${current.revision + 1} fields=${edit.changes.keys} restore=${edit.restore} tracks=${tracks.size}")
    readProfile(album, id, tracks)
}
