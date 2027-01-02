package page.yomy.downloads

import org.jetbrains.exposed.v1.core.Table
import org.jetbrains.exposed.v1.jdbc.JdbcTransaction

object DeviceTrackDownloadsTable : Table("device_track_downloads") {
    val userId = varchar("user_id", 36)
    val deviceId = varchar("device_id", 36)
    val trackId = varchar("track_id", 36)
    val status = varchar("status", 24)
    val delivery = varchar("delivery", 16).nullable()
    val outputFormat = varchar("output_format", 16).nullable()
    val bitrateKbps = integer("bitrate_kbps").nullable()
    val fileSize = long("file_size").nullable()
    val sourceEtag = varchar("source_etag", 128).nullable()
    val verifiedSha256 = varchar("verified_sha256", 64).nullable()
    val verifiedAt = long("verified_at").nullable()
    val lastError = varchar("last_error", 255).nullable()
    val clientUpdatedAt = long("client_updated_at")
    val sequence = long("sequence")
    val updatedAt = long("updated_at")

    override val primaryKey = PrimaryKey(userId, deviceId, trackId)

    init {
        index("idx_device_downloads_user_seq", true, userId, sequence)
        index("idx_device_downloads_user_device_status", false, userId, deviceId, status)
        index("idx_device_downloads_user_track", false, userId, trackId)
        index("idx_device_downloads_track", false, trackId, userId, deviceId)
    }
}

val AllDownloadTables: Array<Table> = arrayOf(DeviceTrackDownloadsTable)

// Keep the account cursor in the same transaction as scans, writeback and library removal.
// A source change never changes the device's own clientUpdatedAt or verification state.
internal fun JdbcTransaction.installDownloadSourceTriggers() {
    fun install(name: String, event: String, trackId: String, condition: String = "1") {
        exec(
            """
            CREATE TRIGGER IF NOT EXISTS download_source_$name AFTER $event ON tracks
            WHEN ($condition) AND EXISTS (
                SELECT 1 FROM device_track_downloads WHERE track_id = $trackId AND status <> 'REMOVED'
            )
            BEGIN
                UPDATE device_track_downloads
                SET sequence = pending.cursor, updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
                FROM (
                    SELECT copy.rowid AS rid,
                           (SELECT MAX(sequence) FROM device_track_downloads WHERE user_id = copy.user_id)
                           + ROW_NUMBER() OVER (PARTITION BY copy.user_id ORDER BY copy.device_id) AS cursor
                    FROM device_track_downloads AS copy
                    WHERE copy.track_id = $trackId AND copy.status <> 'REMOVED'
                ) AS pending
                WHERE device_track_downloads.rowid = pending.rid;
            END
            """.trimIndent()
        )
    }
    install("insert", "INSERT", "NEW.id")
    install("delete", "DELETE", "OLD.id")
    install(
        "update", "UPDATE OF file_size, file_mtime_ms, missing_since", "NEW.id",
        "OLD.file_size IS NOT NEW.file_size OR OLD.file_mtime_ms IS NOT NEW.file_mtime_ms OR OLD.missing_since IS NOT NEW.missing_since",
    )
}
