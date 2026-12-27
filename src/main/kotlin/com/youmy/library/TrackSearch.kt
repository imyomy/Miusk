package com.youmy.library

import kotlinx.serialization.json.*
import java.sql.Connection
import java.sql.ResultSet

internal data class SearchTerm(val field: String?, val value: String) {
    val lyric = if (field == null || field == "lyrics") lyricKey(value).takeIf {
        it.codePointCount(0, it.length) >= if (field == null) 2 else 1
    } else null
}

private val aliases = mapOf(
    "歌名" to "title", "歌曲" to "title", "艺术家" to "artist", "歌手" to "artist",
    "专辑" to "album", "专辑艺术家" to "albumartist", "流派" to "genre", "年份" to "year",
    "歌词" to "lyrics", "格式" to "format", "注释" to "comment", "分组" to "grouping",
    "排序名称" to "sort", "唱片副标题" to "disc", "速度" to "bpm",
)
private val token = Regex("""(?:[^\s"：:]+[:：])?(?:"[^"]*"?|\S+)""")
private val columns = mapOf(
    "title" to "t.title", "artist" to "t.display_artist", "album" to "a.title",
    "albumartist" to "t.display_album_artist", "sort" to "t.sort_title", "grouping" to "t.grouping",
    "disc" to "t.disc_subtitle", "comment" to "t.comment", "year" to "t.year", "bpm" to "t.bpm",
)

internal fun parseSearchTerms(input: String): List<SearchTerm> = token.findAll(input).map { match ->
    val raw = match.value
    val split = raw.indexOfAny(charArrayOf(':', '：'))
    if (split <= 0 || raw.startsWith('"') || raw.first().isDigit()) SearchTerm(null, raw.trim('"'))
    else {
        val name = raw.take(split)
        val lower = name.lowercase()
        val field = aliases[name] ?: lower.takeIf { it in aliases.values } ?: "custom." + name.removePrefix("custom.")
        SearchTerm(field, raw.drop(split + 1).trim('"'))
    }
}.filter { it.value.isNotBlank() }.distinct().toList()

private fun MutableList<Any>.metadataMatch(value: String): String {
    val match = if (value.codePointCount(0, value.length) >= 3) {
        add("\"" + value.replace("\"", "\"\"") + "\"")
        "search_text MATCH ?"
    } else {
        add(value.lowercase())
        "instr(lower(search_text), ?) > 0"
    }
    return "SELECT rowid FROM library_search_fts WHERE $match"
}

private fun MutableList<Any>.predicate(term: SearchTerm): String {
    val (field, value) = term
    fun contains(column: String): String {
        add(value.lowercase())
        return "instr(lower($column), ?) > 0"
    }
    return when (field) {
        null, "lyrics" -> {
            val sources = buildList {
                if (field == null) add(this@predicate.metadataMatch(value))
                term.lyric?.let {
                    this@predicate.add("\"${lyricTokens(it)}\"")
                    add("SELECT rowid FROM library_lyrics_fts WHERE body MATCH ?")
                }
            }
            if (sources.isEmpty()) "0" else "d.doc_id IN (${sources.joinToString(" UNION ")})"
        }
        "year", "bpm" -> {
            val bounds = value.split('-', limit = 2)
            val lower = bounds.first().toIntOrNull() ?: return "0"
            val upper = bounds.last().toIntOrNull() ?: return "0"
            add(lower)
            add(upper)
            "${columns.getValue(field)} BETWEEN ? AND ?"
        }
        "artist", "albumartist" -> {
            val source = if (field == "artist") "track_artists c JOIN artists ar ON ar.id=c.artist_id WHERE c.track_id=t.id"
                else "album_artists c JOIN artists ar ON ar.id=c.artist_id WHERE c.album_id=t.album_id"
            "(${contains(columns.getValue(field))} OR EXISTS (SELECT 1 FROM $source AND (${contains("ar.name")} OR ${contains("ar.aliases")})))"
        }
        "genre" -> "EXISTS (SELECT 1 FROM track_genres tg JOIN genres g ON tg.genre_id=g.id WHERE tg.track_id=t.id AND ${contains("g.name")})"
        "format" -> "(${contains("t.codec")} OR ${contains("t.container_format")})"
        in columns -> contains(columns.getValue(field))
        else -> {
            add(field.removePrefix("custom."))
            """EXISTS (SELECT 1 FROM json_each(t.custom_fields) c, json_each(c.value) v
                WHERE c.key=? COLLATE NOCASE AND ${contains("v.value")})"""
        }
    }
}

internal fun Connection.searchTracks(terms: List<SearchTerm>, limit: Int, offset: Int): List<SearchHit> {
    val args = mutableListOf<Any>()
    val q = terms.filter { it.field == null }.joinToString(" ") { it.value }.lowercase()
    val rank = if (q.isEmpty()) "t.title" else {
        args.add(q)
        val titleTerms = terms.filter { it.field == null }.map { it.value.lowercase() }
        val titleMatch = if (titleTerms.size > 1) {
            args.addAll(titleTerms)
            titleTerms.joinToString(" OR ", "WHEN ", " THEN 2") { "lower(t.title)=?" }
        } else ""
        """CASE WHEN lower(t.title)=?1 THEN 0 WHEN instr(lower(t.title),?1)=1 THEN 1
            WHEN instr(lower(t.title),?1)>0 THEN 2 $titleMatch WHEN instr(lower(t.display_artist),?1)>0 THEN 3
            WHEN instr(lower(a.title),?1)>0 OR instr(lower(t.display_album_artist),?1)>0 THEN 4
            WHEN instr(lower(f.search_text),?1)>0 THEN 5 ELSE 6 END"""
    }
    val where = terms.joinToString(" AND ") { args.predicate(it) }
    val lyrics = terms.filter { it.field == "lyrics" }.ifEmpty { terms }.mapNotNull { it.lyric }
    val sql = """
        WITH hits AS (
            SELECT t.id, a.title AS album, $rank AS priority
            FROM library_search_docs d JOIN tracks t ON t.id=d.entity_id
            LEFT JOIN albums a ON a.id=t.album_id
            JOIN library_search_fts f ON f.rowid=d.doc_id
            WHERE d.entity_type='TRACK' AND t.missing_since IS NULL AND $where
            ORDER BY priority, t.title, t.id LIMIT ? OFFSET ?
        )
        SELECT t.id, t.title, t.display_artist, t.display_album_artist, t.grouping, t.disc_subtitle,
            t.sort_title, t.comment, t.custom_fields, t.bpm, t.codec, t.container_format, hits.album, l.id AS lyric_id, l.lang, l.content,
            (SELECT json_group_array(g.name) FROM track_genres tg JOIN genres g ON g.id=tg.genre_id
             WHERE tg.track_id=t.id) AS genres
        FROM hits JOIN tracks t ON t.id=hits.id
        LEFT JOIN lyrics l ON l.track_id=t.id AND l.is_primary=1 AND ${if (lyrics.isEmpty()) 0 else 1}
        ORDER BY hits.priority, t.title, t.id
    """
    return prepareStatement(sql).use { stmt ->
        args.forEachIndexed { i, arg -> stmt.setObject(i + 1, arg) }
        stmt.setInt(args.size + 1, limit)
        stmt.setInt(args.size + 2, offset)
        stmt.executeQuery().use { rows ->
            buildList {
                while (rows.next()) {
                    val metadata = rows.searchMetadata(terms, lyrics)
                    add(SearchHit(SearchEntityType.TRACK, rows.getString("id"), rows.getString("title"),
                        rows.getString("display_artist"), metadata))
                }
            }
        }
    }
}

private fun ResultSet.searchMetadata(terms: List<SearchTerm>, lyrics: List<String>): TrackSearchMetadata {
    val genres = Json.decodeFromString<List<String>>(getString("genres"))
    val matches = mutableListOf<SearchFieldMatch>()
    fun match(field: String, value: String?, explicit: Boolean = false) {
        if (value == null) return
        val term = terms.firstOrNull {
            (it.field.equals(field, true) || (!explicit && it.field == null)) &&
                value.contains(it.value, ignoreCase = true)
        } ?: return
        val start = (value.indexOf(term.value, ignoreCase = true) - 20).coerceAtLeast(0)
        matches.add(SearchFieldMatch(field, value.drop(start).take(100)))
    }
    genres.forEach { match("genre", it) }
    match("albumartist", getString("display_album_artist").takeUnless { it == getString("display_artist") })
    match("grouping", getString("grouping"))
    match("disc", getString("disc_subtitle"))
    match("sort", getString("sort_title").takeUnless { it.equals(getString("title"), true) })
    match("comment", getString("comment"), true)
    if (terms.any { it.field == "format" }) {
        val container = getString("container_format")
        if (!container.equals(getString("codec"), true)) match("format", container, true)
    }
    if (terms.any { it.field == "bpm" }) matches.add(SearchFieldMatch("bpm", getString("bpm")))
    Json.parseToJsonElement(getString("custom_fields")).jsonObject.forEach { (name, values) ->
        if (values is JsonArray) values.forEach { match("custom.$name", it.jsonPrimitive.content) }
    }
    val lyric = getString("lyric_id")?.let { id ->
        // A song title often appears as the first timed line. Prefer the part of
        // a mixed query that actually required a lyrics match.
        val visible = listOfNotNull(getString("title"), getString("display_artist"), getString("album"))
        val keys = if (lyrics.size > 1 && terms.none { it.field == "lyrics" }) {
            lyrics.filterNot { key -> visible.any { lyricKey(it).contains(key) } }.ifEmpty { lyrics }
        } else lyrics
        lyricMatch(id, getString("lang"), getString("content"), keys)
    }
    // Prefer explicit fields in query order when only two explanations fit.
    val visible = matches.sortedBy { match ->
        terms.indexOfFirst { it.field.equals(match.field, true) }.takeIf { it >= 0 } ?: terms.size
    }.distinctBy { it.field }.take(2)
    return TrackSearchMetadata(getString("album"), genres, visible, lyric)
}
