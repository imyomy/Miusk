package page.yomy.library

import page.yomy.collection.UserFavoritesTable
import page.yomy.library.metadata.tagArtistName
import page.yomy.library.metadata.tagAlbumTitle
import page.yomy.library.scanner.ArtistNameSplitter
import org.jetbrains.exposed.v1.core.*
import org.jetbrains.exposed.v1.jdbc.*

// Keep existing, locally distinct namesakes attached to their original tracks on upgrade.
internal fun previousLocalCredits(ids: Set<String>, cache: MutableMap<String, String>): Map<String, Map<Pair<String, String>, String>> {
    if (ids.isEmpty()) return emptyMap()
    val credits = mutableMapOf<String, MutableMap<Pair<String, String>, String>>()
    fun remember(track: String, role: String, row: ResultRow) {
        val name = ArtistNameSplitter.normalizeKey(row.tagArtistName())
        credits.getOrPut(track) { mutableMapOf() }[role to name] = row[ArtistsTable.id]
    }
    val legacy = ArtistsTable.normalizedName like "\u001fmbid:%"
    TrackArtistsTable.innerJoin(ArtistsTable, { artistId }, { ArtistsTable.id })
        .select(TrackArtistsTable.trackId, TrackArtistsTable.role, ArtistsTable.id, ArtistsTable.name, ArtistsTable.profileOriginals)
        .where { (TrackArtistsTable.trackId inList ids) and legacy }
        .forEach { remember(it[TrackArtistsTable.trackId], it[TrackArtistsTable.role], it) }
    TracksTable.innerJoin(AlbumArtistsTable, { albumId }, { AlbumArtistsTable.albumId })
        .innerJoin(ArtistsTable, { AlbumArtistsTable.artistId }, { ArtistsTable.id })
        .select(TracksTable.id, AlbumArtistsTable.role, ArtistsTable.id, ArtistsTable.name, ArtistsTable.profileOriginals)
        .where { (TracksTable.id inList ids) and legacy }
        .forEach { remember(it[TracksTable.id], it[AlbumArtistsTable.role], it) }
    val names = credits.values.flatMap { it.entries }.groupBy({ it.key.second }, { it.value })
    for ((name, artists) in names) {
        val id = artists.distinct().singleOrNull() ?: continue
        if (name in cache || ArtistsTable.select(ArtistsTable.id).where { ArtistsTable.normalizedName eq name }.any()) continue
        ArtistsTable.update({ ArtistsTable.id eq id }) { it[normalizedName] = name }
        cache[name] = id
    }
    return credits
}

internal fun ResultRow.matchesAlbum(item: NormalizedTrackInput): Boolean {
    val artist = item.displayAlbumArtist?.takeIf(String::isNotBlank)
        ?: if (item.isCompilation) "Various Artists" else item.displayArtist
    return tagAlbumTitle() == item.albumTitle && this[AlbumsTable.displayArtist] == artist
}

internal fun loadPreviousAlbums(ids: Set<String>): Map<String, ResultRow> {
    if (ids.isEmpty()) return emptyMap()
    return TracksTable.innerJoin(AlbumsTable, { albumId }, { AlbumsTable.id })
        .select(AlbumsTable.columns + TracksTable.id)
        .where { TracksTable.id inList ids }.associateBy { it[TracksTable.id] }
}

// Reuse the local album id during a full rescan. Never steal another edition's key.
internal fun migrateAlbumKeys(previous: Map<String, ResultRow>, keys: Map<String, String>) {
    val candidates = previous.entries.filter { (track, row) ->
        keys[track] != null && keys[track] != row[AlbumsTable.groupKey]
    }
    if (candidates.isEmpty()) return
    val claimed = AlbumsTable.select(AlbumsTable.groupKey).where { AlbumsTable.groupKey inList keys.values.distinct() }
        .mapTo(mutableSetOf()) { it[AlbumsTable.groupKey] }
    val requested = keys.values.toSet()
    val used = mutableSetOf<String>()
    for ((track, row) in candidates.sortedWith(compareBy({ it.value[AlbumsTable.profileOriginals] == "{}" },
        { !it.value[AlbumsTable.isCompilation] }, { it.value[AlbumsTable.id] }))) {
        val key = keys.getValue(track)
        val id = row[AlbumsTable.id]
        if (key in claimed || row[AlbumsTable.groupKey] in requested || !used.add(id)) continue
        claimed.add(key)
        AlbumsTable.update({ AlbumsTable.id eq id }) { it[groupKey] = key }
    }
}

internal fun copyAlbumFavorites(from: String, to: String) {
    val favorites = UserFavoritesTable.selectAll().where {
        (UserFavoritesTable.entityType eq "ALBUM") and (UserFavoritesTable.entityId eq from)
    }.toList()
    for (favorite in favorites) UserFavoritesTable.insertIgnore {
        it[userId] = favorite[UserFavoritesTable.userId]
        it[entityType] = "ALBUM"
        it[entityId] = to
        it[starredAt] = favorite[UserFavoritesTable.starredAt]
    }
}
