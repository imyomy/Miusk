package page.yomy.subsonic

data class NowPlayingEntryRecord(
    val userId: String,
    val username: String,
    val playerName: String,
    val trackId: String,
    val updatedAtMs: Long,
    val expiresAtMs: Long,
)

class NowPlayingStore(
    private val maxEntries: Int = 1024,
    private val defaultTtlMs: Long = 5 * 60_000L,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private data class EntryKey(
        val userId: String,
        val playerKey: String,
    )

    private val entries = LinkedHashMap<EntryKey, NowPlayingEntryRecord>()
    private val maxTtlMs = 2 * 60 * 60_000L

    internal fun currentTimeMs(): Long = clock()

    private fun normalizePlayer(playerName: String?): String =
        playerName?.trim().orEmpty().ifEmpty { "default" }

    @Synchronized
    fun record(
        userId: String,
        username: String,
        playerName: String?,
        trackId: String,
        trackDurationMs: Long = 0L,
    ) {
        val now = clock()
        evictExpiredLocked(now)
        val normalizedPlayer = normalizePlayer(playerName)
        val key = EntryKey(userId = userId, playerKey = normalizedPlayer)
        val durationTtl = if (trackDurationMs > maxTtlMs) {
            maxTtlMs
        } else {
            trackDurationMs.coerceAtLeast(0L) + 60_000L
        }
        val ttlMs = maxOf(defaultTtlMs, durationTtl).coerceAtMost(maxTtlMs)
        // Re-insert so LinkedHashMap iteration order keeps oldest entries at the head.
        entries.remove(key)
        entries[key] = NowPlayingEntryRecord(
            userId = userId,
            username = username,
            playerName = normalizedPlayer,
            trackId = trackId,
            updatedAtMs = now,
            expiresAtMs = now + ttlMs,
        )
        val limit = maxEntries.coerceAtLeast(1)
        while (entries.size > limit) {
            val oldest = entries.entries.iterator()
            if (!oldest.hasNext()) break
            oldest.next()
            oldest.remove()
        }
    }

    @Synchronized
    fun clearTrack(userId: String, playerName: String?, trackId: String) {
        val key = EntryKey(userId = userId, playerKey = normalizePlayer(playerName))
        if (entries[key]?.trackId == trackId) {
            entries.remove(key)
        }
    }

    @Synchronized
    fun listForUser(userId: String): List<NowPlayingEntryRecord> {
        val now = clock()
        evictExpiredLocked(now)
        return entries.values
            .filter { it.userId == userId }
            .asReversed()
            .sortedByDescending { it.updatedAtMs }
    }

    private fun evictExpiredLocked(now: Long) {
        entries.entries.removeIf { (_, record) -> record.expiresAtMs <= now }
    }
}
