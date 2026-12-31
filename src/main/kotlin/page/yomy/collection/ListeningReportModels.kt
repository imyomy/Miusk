package page.yomy.collection

import kotlinx.serialization.Serializable
import page.yomy.library.AlbumResponse
import page.yomy.library.ArtistResponse
import page.yomy.library.TrackResponse

@Serializable
enum class ListeningReportGranularity { WEEK, MONTH, YEAR }

@Serializable
data class ListeningReportResponse(
    val granularity: ListeningReportGranularity,
    val period: String,
    val startDate: String,
    val endDate: String,
    val summary: ListeningReportSummary,
    val buckets: List<ListeningReportBucket>,
    val topTracks: List<ListeningReportTrackEntry>,
    val topAlbums: List<ListeningReportAlbumEntry>,
    val topArtists: List<ListeningReportArtistEntry>,
    val sources: List<ListeningReportSourceEntry>,
    val devices: List<ListeningReportDeviceEntry>,
    val unattributedPlayCount: Long,
    val availablePeriods: List<String>,
)

@Serializable
data class ListeningReportSummary(
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val unknownDurationPlayCount: Long,
    val totalListenedMs: Long,
    val activeDays: Int,
    val uniqueTrackCount: Int,
    val uniqueAlbumCount: Int,
    val uniqueArtistCount: Int,
)

@Serializable
data class ListeningReportBucket(
    val key: String,
    val startDate: String,
    val endDate: String,
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val totalListenedMs: Long,
)

@Serializable
data class ListeningReportTrackEntry(
    val trackId: String,
    val track: TrackResponse? = null,
    val albumTitle: String? = null,
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val totalListenedMs: Long,
)

@Serializable
data class ListeningReportAlbumEntry(
    val album: AlbumResponse,
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val totalListenedMs: Long,
)

@Serializable
data class ListeningReportArtistEntry(
    val artist: ArtistResponse,
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val totalListenedMs: Long,
)

@Serializable
data class ListeningReportSourceEntry(
    val source: PlaySource? = null,
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val totalListenedMs: Long,
)

@Serializable
data class ListeningReportDeviceEntry(
    val deviceId: String? = null,
    val lastUserAgent: String? = null,
    val playCount: Long,
    val knownDurationPlayCount: Long,
    val totalListenedMs: Long,
)
