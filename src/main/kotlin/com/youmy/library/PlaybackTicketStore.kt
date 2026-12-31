package com.youmy.library

import java.security.SecureRandom
import java.util.Base64

data class PlaybackTicketRecord(
    val trackId: String,
    val userId: String,
    val sessionId: String,
    val expiresAt: Long,
)

data class IssuedPlaybackTicket(
    val ticket: String,
    val expiresAt: Long,
)

/**
 * In-process bounded store for short-lived opaque playback tickets.
 * Tickets are bound to one track, user and login session; every use must
 * re-check expiry, session revocation and current user permissions.
 */
class PlaybackTicketStore(
    private val ttlMs: Long = DEFAULT_TTL_MS,
    private val maxEntries: Int = DEFAULT_MAX_ENTRIES,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val lock = Any()
    private val random = SecureRandom()
    private val tickets = LinkedHashMap<String, PlaybackTicketRecord>()

    fun issue(trackId: String, userId: String, sessionId: String): IssuedPlaybackTicket {
        val issuedAt = now()
        val bytes = ByteArray(32)
        random.nextBytes(bytes)
        val ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        val expiresAt = issuedAt + ttlMs
        synchronized(lock) {
            purgeExpiredLocked(issuedAt)
            while (tickets.size >= maxEntries.coerceAtLeast(1)) {
                val oldest = tickets.keys.firstOrNull() ?: break
                tickets.remove(oldest)
            }
            tickets[ticket] = PlaybackTicketRecord(
                trackId = trackId,
                userId = userId,
                sessionId = sessionId,
                expiresAt = expiresAt,
            )
        }
        return IssuedPlaybackTicket(ticket = ticket, expiresAt = expiresAt)
    }

    fun resolve(ticket: String): PlaybackTicketRecord? {
        if (ticket.isEmpty() || ticket.length > MAX_TICKET_LENGTH) return null
        val nowMs = now()
        return synchronized(lock) {
            val record = tickets[ticket] ?: return@synchronized null
            if (record.expiresAt <= nowMs) {
                tickets.remove(ticket)
                null
            } else {
                record
            }
        }
    }

    private fun purgeExpiredLocked(nowMs: Long) {
        val iterator = tickets.entries.iterator()
        while (iterator.hasNext()) {
            if (iterator.next().value.expiresAt <= nowMs) iterator.remove()
        }
    }

    companion object {
        const val DEFAULT_TTL_MS: Long = 120_000L
        const val DEFAULT_MAX_ENTRIES: Int = 1024
        private const val MAX_TICKET_LENGTH = 256
    }
}
