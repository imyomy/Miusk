package com.youmy.library.metadata

import com.youmy.collection.FavoriteEntityType
import com.youmy.collection.deleteFavorites
import com.youmy.library.*
import com.youmy.library.scanner.ArtistNameSplitter
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.inList
import org.jetbrains.exposed.v1.jdbc.*
import java.util.UUID

internal fun JdbcTransaction.refreshAlbumOrder(album: String) {
    exec("""UPDATE albums SET
        artwork_id = (SELECT t.artwork_id FROM tracks t WHERE t.album_id = albums.id
            AND t.missing_since IS NULL AND t.artwork_id IS NOT NULL
            ORDER BY t.has_embedded_cover DESC, t.disc_number, t.track_number, t.id LIMIT 1),
        disc_total = COALESCE((SELECT MAX(COALESCE(t.disc_total, t.disc_number)) FROM tracks t
            WHERE t.album_id = albums.id AND t.missing_since IS NULL), 1)
        WHERE id = ?""", listOf(AlbumsTable.id.columnType to album))
}

// Updates only the track's genre links and returns every genre whose counts may have changed.
internal fun JdbcTransaction.replaceGenres(id: String, names: List<String>): Set<String> {
    val affected = TrackGenresTable.selectAll().where { TrackGenresTable.trackId eq id }
        .mapTo(mutableSetOf()) { it[TrackGenresTable.genreId] }
    TrackGenresTable.deleteWhere { TrackGenresTable.trackId eq id }
    for (name in names) {
        val norm = ArtistNameSplitter.normalizeKey(name)
        val gid = GenresTable.selectAll().where { GenresTable.normalizedName eq norm }.singleOrNull()?.get(GenresTable.id)
            ?: UUID.randomUUID().toString().also { newId ->
                GenresTable.insert {
                    it[GenresTable.id] = newId
                    it[GenresTable.name] = name
                    it[normalizedName] = norm
                }
            }
        affected += gid
        TrackGenresTable.insert {
            it[trackId] = id
            it[genreId] = gid
        }
    }
    return affected
}

private fun placeholders(count: Int) = List(count) { "?" }.joinToString(",")

/**
 * Refreshes only the albums, artists and genres touched by metadata edits.
 * Cross-library references are checked globally, so shared entities are retained and updated.
 */
internal fun JdbcTransaction.refreshAffectedCatalog(
    usesFts: Boolean,
    affectedAlbums: Set<String>,
    affectedArtists: Set<String>,
    affectedGenres: Set<String>,
) {
    if (affectedAlbums.isEmpty() && affectedArtists.isEmpty() && affectedGenres.isEmpty()) return
    val albums = affectedAlbums.toMutableSet()
    val artists = affectedArtists.toMutableSet()
    val genres = affectedGenres.toMutableSet()

    // Old albums that lost their last track are removed together with their favorites and links.
    val orphanAlbums = mutableListOf<String>()
    if (albums.isNotEmpty()) {
        albums.chunked(400).forEach { chunk ->
            val existing = AlbumsTable.select(AlbumsTable.id)
                .where { AlbumsTable.id inList chunk }
                .mapTo(mutableSetOf()) { it[AlbumsTable.id] }
            val referenced = mutableSetOf<String>()
            TracksTable.select(TracksTable.albumId)
                .withDistinct()
                .where { TracksTable.albumId inList chunk }
                .mapNotNullTo(referenced) { it[TracksTable.albumId] }
            for (id in existing) {
                if (id !in referenced) {
                    orphanAlbums += id
                    AlbumArtistsTable.select(AlbumArtistsTable.artistId)
                        .where { AlbumArtistsTable.albumId eq id }
                        .forEach { artists += it[AlbumArtistsTable.artistId] }
                    AlbumsTable.select(AlbumsTable.primaryArtistId)
                        .where { AlbumsTable.id eq id }
                        .singleOrNull()
                        ?.get(AlbumsTable.primaryArtistId)
                        ?.let { artists += it }
                    AlbumGenresTable.select(AlbumGenresTable.genreId)
                        .where { AlbumGenresTable.albumId eq id }
                        .forEach { genres += it[AlbumGenresTable.genreId] }
                }
            }
        }
        orphanAlbums.chunked(400).forEach { chunk ->
            deleteFavorites(FavoriteEntityType.ALBUM, chunk)
            AlbumArtistsTable.deleteWhere { AlbumArtistsTable.albumId inList chunk }
            AlbumGenresTable.deleteWhere { AlbumGenresTable.albumId inList chunk }
            ExternalMetadataLinksTable.deleteWhere {
                (ExternalMetadataLinksTable.entityType eq ExternalEntityType.ALBUM.name) and
                    (ExternalMetadataLinksTable.entityId inList chunk)
            }
            AlbumsTable.deleteWhere { AlbumsTable.id inList chunk }
        }
        albums.removeAll(orphanAlbums.toSet())

        // Keep album artists and genres of surviving affected albums in the refresh set.
        albums.chunked(400).forEach { chunk ->
            AlbumArtistsTable.select(AlbumArtistsTable.albumId, AlbumArtistsTable.artistId)
                .where { AlbumArtistsTable.albumId inList chunk }
                .forEach { row ->
                    artists += row[AlbumArtistsTable.artistId]
                }
            AlbumsTable.select(AlbumsTable.id, AlbumsTable.primaryArtistId)
                .where { AlbumsTable.id inList chunk }
                .forEach { row ->
                    row[AlbumsTable.primaryArtistId]?.let { artists += it }
                }
            AlbumGenresTable.select(AlbumGenresTable.albumId, AlbumGenresTable.genreId)
                .where { AlbumGenresTable.albumId inList chunk }
                .forEach { row ->
                    genres += row[AlbumGenresTable.genreId]
                }
            val args = chunk.map { AlbumsTable.id.columnType to it }
            val ph = placeholders(chunk.size)
            exec("""DELETE FROM album_genres WHERE album_id IN ($ph) AND NOT EXISTS (
                SELECT 1 FROM tracks t JOIN track_genres tg ON tg.track_id=t.id
                WHERE t.album_id=album_genres.album_id AND tg.genre_id=album_genres.genre_id
                    AND t.missing_since IS NULL)""", args)
            exec("""INSERT INTO album_genres(album_id, genre_id)
                SELECT t.album_id, tg.genre_id FROM tracks t JOIN track_genres tg ON tg.track_id=t.id
                WHERE t.album_id IN ($ph) AND t.missing_since IS NULL
                EXCEPT SELECT album_id, genre_id FROM album_genres""", args)
            AlbumGenresTable.select(AlbumGenresTable.genreId)
                .where { AlbumGenresTable.albumId inList chunk }
                .forEach { genres += it[AlbumGenresTable.genreId] }
        }
    }

    // Remove artists no longer referenced by any track, album credit or primary album link.
    val existingArtists = mutableSetOf<String>()
    val orphanArtists = mutableListOf<String>()
    if (artists.isNotEmpty()) {
        artists.toList().chunked(400).forEach { chunk ->
            val existing = ArtistsTable.select(ArtistsTable.id)
                .where { ArtistsTable.id inList chunk }
                .mapTo(mutableSetOf()) { it[ArtistsTable.id] }
            existingArtists += existing
            val referenced = mutableSetOf<String>()
            TrackArtistsTable.select(TrackArtistsTable.artistId)
                .withDistinct()
                .where { TrackArtistsTable.artistId inList chunk }
                .mapTo(referenced) { it[TrackArtistsTable.artistId] }
            AlbumArtistsTable.select(AlbumArtistsTable.artistId)
                .withDistinct()
                .where { AlbumArtistsTable.artistId inList chunk }
                .mapTo(referenced) { it[AlbumArtistsTable.artistId] }
            AlbumsTable.select(AlbumsTable.primaryArtistId)
                .where { AlbumsTable.primaryArtistId inList chunk }
                .mapNotNullTo(referenced) { it[AlbumsTable.primaryArtistId] }
            for (id in existing) if (id !in referenced) orphanArtists += id
        }
        orphanArtists.chunked(400).forEach { chunk ->
            deleteFavorites(FavoriteEntityType.ARTIST, chunk)
            ExternalMetadataLinksTable.deleteWhere {
                (ExternalMetadataLinksTable.entityType eq ExternalEntityType.ARTIST.name) and
                    (ExternalMetadataLinksTable.entityId inList chunk)
            }
            ArtistsTable.deleteWhere { ArtistsTable.id inList chunk }
        }
        existingArtists.removeAll(orphanArtists.toSet())
    }

    val existingGenres = mutableSetOf<String>()
    if (genres.isNotEmpty()) {
        genres.toList().chunked(400).forEach { chunk ->
            val existing = GenresTable.select(GenresTable.id)
                .where { GenresTable.id inList chunk }
                .mapTo(mutableSetOf()) { it[GenresTable.id] }
            existingGenres += existing
            val referenced = mutableSetOf<String>()
            TrackGenresTable.select(TrackGenresTable.genreId)
                .withDistinct()
                .where { TrackGenresTable.genreId inList chunk }
                .mapTo(referenced) { it[TrackGenresTable.genreId] }
            AlbumGenresTable.select(AlbumGenresTable.genreId)
                .withDistinct()
                .where { AlbumGenresTable.genreId inList chunk }
                .mapTo(referenced) { it[AlbumGenresTable.genreId] }
            val orphan = existing.filter { it !in referenced }
            orphan.chunked(400).forEach { ids ->
                GenresTable.deleteWhere { GenresTable.id inList ids }
            }
            existingGenres.removeAll(orphan.toSet())
        }
    }

    albums.chunked(400).forEach { chunk ->
        val args = chunk.map { AlbumsTable.id.columnType to it }
        val ph = placeholders(chunk.size)
        exec(
            """
            UPDATE albums SET
                artwork_id = (SELECT t.artwork_id FROM tracks t WHERE t.album_id = albums.id
                    AND t.missing_since IS NULL AND t.artwork_id IS NOT NULL
                    ORDER BY t.has_embedded_cover DESC, t.disc_number, t.track_number, t.id LIMIT 1),
                track_count = (SELECT COUNT(*) FROM tracks t WHERE t.album_id = albums.id AND t.missing_since IS NULL),
                total_duration_ms = COALESCE((SELECT SUM(t.duration_ms) FROM tracks t
                    WHERE t.album_id = albums.id AND t.missing_since IS NULL), 0),
                disc_total = COALESCE((SELECT MAX(COALESCE(t.disc_total, t.disc_number)) FROM tracks t
                    WHERE t.album_id = albums.id AND t.missing_since IS NULL), 1)
            WHERE id IN ($ph)
            """.trimIndent(),
            args,
        )
    }
    existingArtists.chunked(400).forEach { chunk ->
        val args = chunk.map { ArtistsTable.id.columnType to it }
        val ph = placeholders(chunk.size)
        exec(
            """
            UPDATE artists SET
                artwork_id = CASE WHEN NOT custom_artwork THEN $DEFAULT_ARTIST_ARTWORK_SQL ELSE artwork_id END,
                track_count = (
                    SELECT COUNT(DISTINCT ta.track_id)
                    FROM track_artists ta
                    JOIN tracks t ON t.id = ta.track_id
                    WHERE ta.artist_id = artists.id AND t.missing_since IS NULL
                ),
                album_count = (
                    SELECT COUNT(*)
                    FROM albums a
                    WHERE a.track_count > 0
                      AND (
                          a.primary_artist_id = artists.id
                          OR EXISTS (
                              SELECT 1 FROM album_artists aa
                              WHERE aa.album_id = a.id AND aa.artist_id = artists.id
                          )
                      )
                )
            WHERE id IN ($ph)
            """.trimIndent(),
            args,
        )
    }
    existingGenres.chunked(400).forEach { chunk ->
        val args = chunk.map { GenresTable.id.columnType to it }
        val ph = placeholders(chunk.size)
        exec(
            """
            UPDATE genres SET
                track_count = (
                    SELECT COUNT(DISTINCT tg.track_id)
                    FROM track_genres tg
                    JOIN tracks t ON t.id = tg.track_id
                    WHERE tg.genre_id = genres.id AND t.missing_since IS NULL
                ),
                album_count = (
                    SELECT COUNT(DISTINCT ag.album_id)
                    FROM album_genres ag
                    JOIN albums a ON a.id = ag.album_id
                    WHERE ag.genre_id = genres.id AND a.track_count > 0
                )
            WHERE id IN ($ph)
            """.trimIndent(),
            args,
        )
    }

    if (usesFts) {
        if (affectedAlbums.isNotEmpty()) syncSearchIndex(SearchEntityType.ALBUM, affectedAlbums)
        if (affectedArtists.isNotEmpty()) syncSearchIndex(SearchEntityType.ARTIST, affectedArtists)
    }
}
