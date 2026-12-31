package page.yomy.library.metadata

import page.yomy.auth.UserPrincipal
import page.yomy.common.NotFoundApiException
import page.yomy.common.ValidationException
import page.yomy.library.*
import kotlinx.serialization.Serializable
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.jdbc.*

@Serializable
internal data class ArtistAvatarEdit(
    val image: String? = null,
    val artworkId: String? = null,
    val reset: Boolean = false,
)

@Serializable
internal data class ArtistAvatarCover(val artworkId: String, val trackTitle: String)

private fun loadArtist(id: String) = ArtistsTable.selectAll().where { ArtistsTable.id eq id }.singleOrNull()
    ?: throw NotFoundApiException("Artist not found", "ARTIST_NOT_FOUND")

private fun artistCoverTracks(id: String) = TracksTable
    .innerJoin(TrackArtistsTable, { TracksTable.id }, { TrackArtistsTable.trackId })
    .select(TracksTable.artworkId, TracksTable.title)
    .where {
        (TrackArtistsTable.artistId eq id) and TracksTable.missingSince.isNull() and TracksTable.artworkId.isNotNull()
    }

internal suspend fun MetadataService.artistAvatarCovers(id: String): List<ArtistAvatarCover> = db.dbRead {
    loadArtist(id)
    val title = TracksTable.title.min()
    artistCoverTracks(id)
        .adjustSelect { select(TracksTable.artworkId, title) }
        .groupBy(TracksTable.artworkId)
        .orderBy(title to SortOrder.ASC, TracksTable.artworkId to SortOrder.ASC)
        .map { ArtistAvatarCover(requireNotNull(it[TracksTable.artworkId]), requireNotNull(it[title])) }
}

internal suspend fun MetadataService.artistAvatar(
    id: String,
    edit: ArtistAvatarEdit,
    store: ArtworkStore,
    actor: UserPrincipal,
): ArtistResponse {
    if (listOf(edit.reset, edit.image != null, edit.artworkId != null).count { it } != 1) {
        invalid("Choose one avatar action")
    }
    val uploaded = edit.image?.let {
        db.dbRead { loadArtist(id) }
        store.upload(it)
    }
    return db.dbWrite {
        loadArtist(id)
        if (edit.artworkId != null &&
            artistCoverTracks(id).andWhere { TracksTable.artworkId eq edit.artworkId }.limit(1).empty()
        ) {
            throw ValidationException("Artwork does not belong to this artist", "ARTIST_AVATAR_COVER_INVALID")
        }
        ArtistsTable.update({ ArtistsTable.id eq id }) {
            it[artworkId] = uploaded ?: edit.artworkId
            it[customArtwork] = !edit.reset
            it[updatedAt] = System.currentTimeMillis()
        }
        if (edit.reset) refreshArtistArtwork(listOf(id))
        val result = loadArtist(id).toArtist().toResponse()
        audit(actor, "COVER_UPDATED", "artist=$id cover=${result.artworkId}")
        result
    }
}
