package page.yomy.library

import kotlinx.serialization.Serializable
import java.sql.Connection

@Serializable
data class SearchHighlight(val start: Int, val end: Int)

@Serializable
data class LyricsSearchMatch(
    val lyricsId: String,
    val language: String,
    val snippet: String,
    val startTimeMs: Long?,
    val highlights: List<SearchHighlight>,
)

private val timestamp = Regex("""\[(\d{1,3}):(\d{2})(?:[.:](\d+))?]|<(\d{1,3}):(\d{2})(?:[.:](\d+))?>""")
private val header = Regex("""(?i)^\[(ti|ar|al|au|lr|by|length|offset|re|tool|ve|id|la):([^]]*)]$""")

private fun MatchResult.millis(): Long {
    val i = if (groups[1] == null) 4 else 1
    return groupValues[i].toLong() * 60000 + groupValues[i + 1].toLong() * 1000 +
        groupValues[i + 2].take(3).padEnd(3, '0').toLong()
}

// Preserve UTF-16 offsets for React even when punctuation or compatibility characters change length.
internal fun lyricKey(text: String, positions: IntArray? = null): String = buildString {
    var i = 0
    while (i < text.length) {
        val cp = text.codePointAt(i)
        val next = i + Character.charCount(cp)
        if (Character.isLetterOrDigit(cp)) {
            val folded = Character.toLowerCase(if (cp in 0xff01..0xff5e) cp - 0xfee0 else cp)
            appendCodePoint(folded)
            if (positions != null) {
                positions[length - 1] = i
                if (Character.isSupplementaryCodePoint(folded)) positions[length - 2] = i
            }
        }
        i = next
    }
}

private inline fun lyricLines(content: String, emit: (String, Long?) -> Unit) {
    for (raw in content.lineSequence()) {
        val line = raw.trim().removePrefix("\uFEFF").trimStart()
        if (line.isEmpty() || header.matches(line)) continue
        val body = timestamp.replace(line, "").trim()
        if (body.isNotEmpty()) emit(body, timestamp.find(line)?.millis())
    }
}

// One FTS token per code point makes a quoted phrase an indexed substring, even for two Han characters.
internal fun lyricTokens(key: String): String = buildString {
    var i = 0
    while (i < key.length) {
        if (i > 0) append(' ')
        val cp = key.codePointAt(i)
        appendCodePoint(cp)
        i += Character.charCount(cp)
    }
}

private fun lyricDocument(content: String) = lyricTokens(buildString {
    lyricLines(content) { body, _ -> append(lyricKey(body)) }
})

internal fun lyricMatch(id: String, language: String, content: String, terms: List<String>): LyricsSearchMatch? {
    if (terms.isEmpty()) return null
    val times = mutableMapOf<Int, Long?>()
    val text = StringBuilder()
    lyricLines(content) { body, time ->
        if (text.isNotEmpty()) text.append(" / ")
        times[text.length] = time
        text.append(body)
    }
    val positions = IntArray(text.length)
    val key = lyricKey(text.toString(), positions)
    val ranges = terms.distinct().mapNotNull { term ->
        val i = key.indexOf(term)
        if (i < 0) null else positions[i]..positions[i + term.length - 1]
    }.sortedBy { it.first }
    val first = ranges.firstOrNull() ?: return null
    val line = times.keys.last { it <= first.first }
    val offset = content.lineSequence().mapNotNull { raw ->
        val tag = header.matchEntire(raw.trim()) ?: return@mapNotNull null
        if (tag.groupValues[1].equals("offset", true)) tag.groupValues[2].trim().toLongOrNull() else null
    }.lastOrNull() ?: 0L
    var from = maxOf(line, first.first - 8)
    var to = minOf(text.length, maxOf(from + 52, first.last + 1))
    if (text[from].isLowSurrogate()) from--
    if (to < text.length && text[to].isLowSurrogate()) to++
    val prefix = if (from > line) "…" else ""
    val snippet = prefix + text.substring(from, to) + if (to < text.length) "…" else ""
    val shift = prefix.length - from
    val highlights = ranges.filter { it.first < to }.map {
        SearchHighlight(it.first + shift, minOf(to, it.last + Character.charCount(text.codePointAt(it.last))) + shift)
    }
    return LyricsSearchMatch(id, language, snippet, times[line]?.let { (it - offset).coerceAtLeast(0) }, highlights)
}

// Share the stable track document id. Remove old lyrics before deleting the track mapping.
internal fun Connection.clearLyrics(ids: Collection<String>) {
    val params = ids.joinToString { "?" }
    prepareStatement("""
        DELETE FROM library_lyrics_fts WHERE rowid IN (
            SELECT doc_id FROM library_search_docs WHERE entity_type='TRACK' AND entity_id IN ($params)
        )
    """).use { stmt ->
        ids.forEachIndexed { i, id -> stmt.setString(i + 1, id) }
        stmt.executeUpdate()
    }
}

internal fun Connection.syncLyrics(ids: Collection<String>? = null) {
    val filter = if (ids == null) "" else " AND d.entity_id IN (${ids.joinToString { "?" }})"
    prepareStatement("""
        SELECT d.doc_id, l.content FROM library_search_docs d
        JOIN tracks t ON t.id=d.entity_id AND t.missing_since IS NULL
        JOIN lyrics l ON l.track_id=t.id AND l.is_primary=1
        WHERE d.entity_type='TRACK' $filter
    """).use { stmt ->
        ids?.forEachIndexed { i, id -> stmt.setString(i + 1, id) }
        prepareStatement("INSERT OR REPLACE INTO library_lyrics_fts(rowid, body) VALUES (?, ?)").use { insert ->
            stmt.executeQuery().use { rows ->
                while (rows.next()) {
                    insert.setLong(1, rows.getLong(1))
                    insert.setString(2, lyricDocument(rows.getString(2)))
                    insert.executeUpdate()
                }
            }
        }
    }
}
