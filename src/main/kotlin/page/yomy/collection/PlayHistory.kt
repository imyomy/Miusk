package page.yomy.collection

import page.yomy.common.ValidationException
import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.Serializable

@Serializable
enum class PlaySource { WEB, NATIVE, SCROBBLE }

@Serializable
data class PlayEvent(
    val eventId: String,
    val trackId: String,
    val playedAtMs: Long,
    val timeZone: String? = null,
    val listenedMs: Long? = null,
)

@Serializable
data class PlayBatchRequest(
    val events: List<PlayEvent>,
    val source: PlaySource? = null,
    val expectedUserId: String? = null,
)

@Serializable
data class PlayHistoryItem(
    val sequence: Long,
    val eventId: String?,
    val trackId: String,
    val playedAtMs: Long?,
    val timeZone: String?,
    val localDate: String?,
    val listenedMs: Long?,
    val source: PlaySource?,
    val deviceId: String?,
    val albumId: String? = null,
    val artistIds: List<String> = emptyList(),
)

@Serializable
data class PlayHistoryPage(val items: List<PlayHistoryItem>, val nextAfter: Long, val hasMore: Boolean)

@Serializable
data class PlayBatchResponse(val items: List<PlayHistoryItem>)

internal const val MAX_PLAY_TIME_MS = 253402300799999L

internal fun PlayEvent.toHistoryItem(source: PlaySource?, deviceId: String?): PlayHistoryItem {
    if (!eventId.matches(Regex("[a-zA-Z0-9_-]{1,96}")) || trackId.isBlank() ||
        playedAtMs !in 1..MAX_PLAY_TIME_MS || (listenedMs != null && listenedMs !in 0..9007199254740991L)
    ) throw ValidationException("Invalid play event")
    val date = timeZone?.let {
        if (it.length > 128) throw ValidationException("Invalid timeZone")
        try {
            Instant.ofEpochMilli(playedAtMs).atZone(ZoneId.of(it)).toLocalDate().toString()
        } catch (_: DateTimeException) {
            throw ValidationException("Invalid timeZone")
        }
    }
    return PlayHistoryItem(0, eventId, trackId, playedAtMs, timeZone, date, listenedMs, source, deviceId)
}
