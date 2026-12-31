package page.yomy.collection

import org.jetbrains.exposed.v1.core.Table

object UserFavoritesTable : Table("user_favorites") {
    val userId = varchar("user_id", 36)
    val entityType = varchar("entity_type", 16)
    val entityId = varchar("entity_id", 36)
    val starredAt = long("starred_at")

    override val primaryKey = PrimaryKey(userId, entityType, entityId)

    init {
        index("idx_user_favorites_user_type_time", false, userId, entityType, starredAt)
    }
}

object UserTrackPlaysTable : Table("user_track_plays") {
    val userId = varchar("user_id", 36)
    val trackId = varchar("track_id", 36)
    val playCount = integer("play_count").default(0)
    val lastPlayedAt = long("last_played_at")

    override val primaryKey = PrimaryKey(userId, trackId)

    init {
        index("idx_user_track_plays_user_last", false, userId, lastPlayedAt)
        index("idx_user_track_plays_user_count", false, userId, playCount)
    }
}

object PlayHistoryTable : Table("play_history") {
    val id = varchar("id", 36)
    val userId = varchar("user_id", 36)
    val trackId = varchar("track_id", 36)
    val playedAt = long("played_at")
    val sequence = long("sequence").nullable()
    val eventId = varchar("event_id", 128).nullable()
    val deviceId = varchar("device_id", 36).nullable()
    val playSource = varchar("source", 16).nullable()
    val timeZone = varchar("time_zone", 128).nullable()
    val localDate = varchar("local_date", 16).nullable()
    val listenedMs = long("listened_ms").nullable()

    override val primaryKey = PrimaryKey(id)

    init {
        index("idx_play_history_user_time", false, userId, playedAt)
        index("idx_play_history_user_local_date", false, userId, localDate)
        index("idx_play_history_user_event", true, userId, eventId)
        index("idx_play_history_user_sequence", true, userId, sequence)
    }
}

object PlaylistsTable : Table("playlists") {
    val id = varchar("id", 36)
    val ownerUserId = varchar("owner_user_id", 36).index()
    val name = varchar("name", 255)
    val comment = text("comment").nullable()
    val isPublic = bool("is_public").default(false)
    val coverArtId = varchar("cover_art_id", 36).nullable()
    val createdAt = long("created_at")
    val updatedAt = long("updated_at")

    override val primaryKey = PrimaryKey(id)
}

object PlaylistTracksTable : Table("playlist_tracks") {
    val playlistId = varchar("playlist_id", 36).index()
    val position = integer("position")
    val trackId = varchar("track_id", 36).index()
    val addedAt = long("added_at")

    override val primaryKey = PrimaryKey(playlistId, position)
}

val AllCollectionTables: Array<Table> = arrayOf(
    UserFavoritesTable,
    UserTrackPlaysTable,
    PlayHistoryTable,
    PlaylistsTable,
    PlaylistTracksTable,
)
