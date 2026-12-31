package page.yomy.library.scraping

import page.yomy.common.ConflictException
import java.util.UUID

internal data class Owner(val user: String, val track: String, val revision: Long)

// Short-lived opaque handles. Neither raw platform IDs nor URLs cross the browser boundary.
internal class ScrapeCache(
    private val ttl: Long = 600_000,
    private val maxEntries: Int = 512,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private data class Entry(val owner: Owner, val value: Any, val expires: Long, val size: Int)
    private val entries = linkedMapOf<String, Entry>()
    private var bytes = 0

    @Synchronized fun put(owner: Owner, value: Any, size: Int): String {
        val key = UUID.randomUUID().toString()
        val now = clock()
        entries[key] = Entry(owner, value, now + ttl, size)
        bytes += size
        val iterator = entries.values.iterator()
        while (iterator.hasNext()) {
            val first = iterator.next()
            if (entries.size <= maxEntries && bytes <= 32 * 1024 * 1024 && first.expires > now) break
            bytes -= first.size
            iterator.remove()
        }
        return key
    }

    fun get(owner: Owner, id: String): Any = find(owner, id) ?: expired()

    @Synchronized fun find(owner: Owner, id: String): Any? {
        val item = entries[id]
        if (item == null || item.owner != owner || item.expires <= clock()) return null
        return item.value
    }

    @Synchronized fun clear() {
        entries.clear()
        bytes = 0
    }
}

internal fun expired(): Nothing = throw ConflictException("Search expired", "SCRAPE_EXPIRED")
