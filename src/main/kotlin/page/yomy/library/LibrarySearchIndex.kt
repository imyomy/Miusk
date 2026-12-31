package page.yomy.library

import page.yomy.db.DatabaseManager
import org.jetbrains.exposed.v1.core.LikePattern
import org.jetbrains.exposed.v1.core.Op
import org.jetbrains.exposed.v1.core.SortOrder
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.inSubQuery
import org.jetbrains.exposed.v1.core.isNotNull
import org.jetbrains.exposed.v1.core.isNull
import org.jetbrains.exposed.v1.core.like
import org.jetbrains.exposed.v1.core.lowerCase
import org.jetbrains.exposed.v1.core.or
import org.jetbrains.exposed.v1.jdbc.JdbcTransaction
import org.jetbrains.exposed.v1.jdbc.select
import org.jetbrains.exposed.v1.jdbc.selectAll
import java.sql.Types

interface LibrarySearchIndex {
    suspend fun catalogSearch(query: String, type: SearchEntityType?, limit: Int, offset: Int = 0): List<SearchHit> =
        search(query, type, limit + offset).drop(offset)
    suspend fun suggestions(field: String, limit: Int): List<String> = emptyList()
    suspend fun initSchema()
    suspend fun rebuild()
    suspend fun search(query: String, entityType: SearchEntityType? = null, limit: Int = 50): List<SearchHit>
    /** Filter by library before applying stable ordering and pagination. */
    suspend fun searchPage(
        query: String,
        entityType: SearchEntityType?,
        libraryId: String?,
        limit: Int,
        offset: Int,
    ): List<SearchHit> = search(query, entityType, limit + offset).drop(offset)
}

private val WHITESPACE_REGEX = Regex("\\s+")

internal fun escapeLikePattern(raw: String): String = buildString(raw.length) {
    for (ch in raw) {
        if (ch == '\\' || ch == '%' || ch == '_') append('\\')
        append(ch)
    }
}

private fun sanitizeSearchQuery(raw: String): String {
    val cleaned = buildString(minOf(raw.length, 256)) {
        for (ch in raw) {
            if (length >= 256) break
            if (ch == '\u0000' || Character.isISOControl(ch)) continue
            append(ch)
        }
    }
    return cleaned.trim()
}

// Both the rebuild and incremental writes project the same committed catalog fields.
// A null id set is reserved for a full rebuild after clearing the index.
// Deletes go through the indexed library_search_docs rowid mapping table to avoid O(N^2) FTS5 scans.
internal fun JdbcTransaction.syncSearchIndex(type: SearchEntityType, ids: Collection<String>? = null) {
    if (ids != null && ids.isEmpty()) return
    val idSource = when (type) {
        SearchEntityType.ARTIST -> "SELECT id FROM artists"
        SearchEntityType.ALBUM -> "SELECT id FROM albums"
        SearchEntityType.TRACK -> "SELECT id FROM tracks WHERE missing_since IS NULL"
    }
    val docSource = when (type) {
        SearchEntityType.ARTIST -> "SELECT id, name AS title, '' AS subtitle, name || ' ' || sort_name || ' ' || aliases AS search_text FROM artists"
        SearchEntityType.ALBUM -> """
            SELECT id, title, display_artist AS subtitle, title || ' ' || sort_title || ' ' || display_artist AS search_text
            FROM albums
        """.trimIndent()
        SearchEntityType.TRACK -> """
            SELECT id, title, display_artist AS subtitle, title || ' ' || sort_title || ' ' || display_artist
                || ' ' || COALESCE(display_album_artist, '') || ' ' || COALESCE((
                    SELECT title || ' ' || COALESCE(json_extract(profile_originals, '$.title'), '') FROM albums WHERE albums.id = tracks.album_id
                ), '') || ' ' || COALESCE((
                    SELECT group_concat(ar.name || ' ' || ar.aliases, ' ') FROM track_artists ta JOIN artists ar ON ar.id=ta.artist_id
                    WHERE ta.track_id=tracks.id
                ), '') || ' ' || COALESCE((
                    SELECT group_concat(ar.name || ' ' || ar.aliases, ' ') FROM album_artists aa JOIN artists ar ON ar.id=aa.artist_id
                    WHERE aa.album_id=tracks.album_id
                ), '') || ' ' || COALESCE(year,'') || ' ' || COALESCE(grouping,'')
                || ' ' || COALESCE(disc_subtitle,'') || ' ' || COALESCE((
                    SELECT group_concat(g.name, ' ') FROM track_genres tg JOIN genres g ON g.id=tg.genre_id
                    WHERE tg.track_id=tracks.id
                ), '') || ' ' || COALESCE((
                    SELECT group_concat(atom, ' ') FROM json_tree(tracks.custom_fields) WHERE type='text'
                ), '') AS search_text
            FROM tracks WHERE missing_since IS NULL
        """.trimIndent()
    }
    val conn = connection.connection as java.sql.Connection
    if (ids == null) {
        exec("INSERT OR IGNORE INTO library_search_docs(entity_type, entity_id) SELECT '${type.name}', id FROM ($idSource)")
        exec(
            """
            INSERT INTO library_search_fts(rowid, entity_type, entity_id, title, subtitle, search_text)
            SELECT d.doc_id, '${type.name}', documents.id, documents.title, documents.subtitle, documents.search_text
            FROM ($docSource) AS documents
            JOIN library_search_docs d
                ON d.entity_type = '${type.name}' AND d.entity_id = documents.id
            """.trimIndent(),
        )
        if (type == SearchEntityType.TRACK) conn.syncLyrics()
        return
    }
    for (chunk in ids.chunked(500)) {
        val placeholders = chunk.joinToString(",") { "?" }
        val statements = listOf(
            """
            DELETE FROM library_search_fts
            WHERE rowid IN (
                SELECT doc_id FROM library_search_docs
                WHERE entity_type = '${type.name}' AND entity_id IN ($placeholders)
            )
            """.trimIndent(),
            """
            DELETE FROM library_search_docs
            WHERE entity_type = '${type.name}'
                AND entity_id IN ($placeholders)
                AND NOT EXISTS (
                    SELECT 1 FROM ($idSource) src
                    WHERE src.id = library_search_docs.entity_id
                )
            """.trimIndent(),
            "INSERT OR IGNORE INTO library_search_docs(entity_type, entity_id) SELECT '${type.name}', id FROM ($idSource) WHERE id IN ($placeholders)",
            """
            INSERT INTO library_search_fts(rowid, entity_type, entity_id, title, subtitle, search_text)
            SELECT d.doc_id, '${type.name}', documents.id, documents.title, documents.subtitle, documents.search_text
            FROM ($docSource) AS documents
            JOIN library_search_docs d
                ON d.entity_type = '${type.name}' AND d.entity_id = documents.id
            WHERE documents.id IN ($placeholders)
            """.trimIndent(),
        )
        if (type == SearchEntityType.TRACK) conn.clearLyrics(chunk)
        for (sql in statements) {
            conn.prepareStatement(sql).use { statement ->
                chunk.forEachIndexed { index, id -> statement.setString(index + 1, id) }
                statement.executeUpdate()
            }
        }
        if (type == SearchEntityType.TRACK) conn.syncLyrics(chunk)
    }
}

class SqliteFts5SearchIndex(
    private val db: DatabaseManager,
) : LibrarySearchIndex {
    override suspend fun initSchema() {
        db.dbWrite {
            val conn = connection.connection as java.sql.Connection
            // Legacy trigram rows store unseparated text. Re-inserting documents alone
            // cannot change the tokenizer of an existing FTS5 virtual table.
            val lyricsCurrent = conn.queryLong("""
                SELECT count(*) FROM sqlite_master WHERE name='library_lyrics_fts'
                AND instr(lower(sql), 'tokenize=''ascii''') > 0
            """) == 1L
            createIndexTables()
            val docCount = conn.queryLong("SELECT COUNT(*) FROM library_search_docs")
            val ftsCount = conn.queryLong("SELECT COUNT(*) FROM library_search_fts")
            if (!lyricsCurrent || docCount != ftsCount) {
                rebuildInTransaction()
            }
        }
    }

    private fun java.sql.Connection.queryLong(sql: String): Long =
        createStatement().use { stmt ->
            stmt.executeQuery(sql).use { rs -> if (rs.next()) rs.getLong(1) else 0L }
        }

    private fun JdbcTransaction.createIndexTables() {
        exec(
            """
            CREATE TABLE IF NOT EXISTS library_search_docs (
                doc_id INTEGER PRIMARY KEY AUTOINCREMENT,
                entity_type TEXT NOT NULL,
                entity_id TEXT NOT NULL,
                UNIQUE(entity_type, entity_id)
            )
            """.trimIndent(),
        )
        exec(
            """
            CREATE VIRTUAL TABLE IF NOT EXISTS library_search_fts USING fts5(
                entity_type UNINDEXED,
                entity_id UNINDEXED,
                title,
                subtitle,
                search_text,
                tokenize='trigram'
            )
            """.trimIndent(),
        )
    }

    private fun JdbcTransaction.rebuildInTransaction() {
        exec("DELETE FROM library_search_fts")
        exec("DROP TABLE IF EXISTS library_lyrics_fts")
        exec("CREATE VIRTUAL TABLE library_lyrics_fts USING fts5(body, tokenize='ascii')")
        exec("DELETE FROM library_search_docs")
        for (type in SearchEntityType.entries) syncSearchIndex(type)
    }

    override suspend fun rebuild() {
        db.dbWrite {
            createIndexTables()
            rebuildInTransaction()
        }
    }

    override suspend fun suggestions(field: String, limit: Int): List<String> = db.dbRead {
        val sql = when (field) {
            "genre", "流派" -> """SELECT g.name FROM genres g JOIN track_genres tg ON tg.genre_id=g.id
                JOIN tracks t ON t.id=tg.track_id WHERE t.missing_since IS NULL GROUP BY g.name"""
            "format", "格式" -> """SELECT format FROM (
                SELECT id, upper(codec) AS format FROM tracks WHERE missing_since IS NULL
                UNION SELECT id, upper(container_format) FROM tracks WHERE missing_since IS NULL
                ) WHERE format NOT IN ('', 'UNKNOWN') GROUP BY format"""
            else -> return@dbRead emptyList()
        }
        (connection.connection as java.sql.Connection).prepareStatement("$sql ORDER BY count(*) DESC, 1 LIMIT ?").use { stmt ->
            stmt.setInt(1, limit)
            stmt.executeQuery().use { rows -> buildList { while (rows.next()) add(rows.getString(1)) } }
        }
    }

    override suspend fun catalogSearch(query: String, type: SearchEntityType?, limit: Int, offset: Int): List<SearchHit> {
        if (type != null && type != SearchEntityType.TRACK) return search(query, type, limit)
        val terms = parseSearchTerms(sanitizeSearchQuery(query))
        if (terms.isEmpty()) return emptyList()
        val tracks = db.dbRead { (connection.connection as java.sql.Connection).searchTracks(terms, limit, offset) }
        if (type != null || terms.any { it.field != null }) return tracks
        val plain = terms.joinToString(" ") { it.value }
        val albums = search(plain, SearchEntityType.ALBUM, limit)
        val artists = search(plain, SearchEntityType.ARTIST, limit)
        // Give every section room before filling unused slots with additional tracks.
        val sections = listOf(tracks, albums, artists)
        return buildList {
            for (i in 0 until limit) {
                for (section in sections) {
                    section.getOrNull(i)?.let { add(it) }
                    if (size == limit) return@buildList
                }
            }
        }
    }

    override suspend fun search(query: String, entityType: SearchEntityType?, limit: Int): List<SearchHit> =
        searchPage(query, entityType, null, limit.coerceIn(1, 1000), 0)

    override suspend fun searchPage(
        query: String,
        entityType: SearchEntityType?,
        libraryId: String?,
        limit: Int,
        offset: Int,
    ): List<SearchHit> {
        val sanitized = sanitizeSearchQuery(query)
        if (sanitized.isEmpty()) return emptyList()
        val safeLimit = limit.coerceIn(1, 1000)
        val safeOffset = offset.coerceAtLeast(0)
        val tokens = sanitized.split(WHITESPACE_REGEX).filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return emptyList()

        // SQLite FTS5 trigram tokenizer requires at least 3 Unicode code points per term;
        // fall back to escaped LIKE multi-term AND queries when any term is 1-2 code points.
        if (tokens.any { it.codePointCount(0, it.length) < 3 }) {
            return likeFallbackPage(db, tokens, entityType, libraryId, safeLimit, safeOffset)
        }

        val matchQuery = tokens.joinToString(" ") { "\"" + it.replace("\"", "\"\"") + "\"" }
        return db.dbRead {
            val conn = connection.connection as java.sql.Connection
            val filters = mutableListOf<String>()
            val args = mutableListOf<Any>(matchQuery)
            if (entityType != null) {
                filters += "entity_type = ?"
                args += entityType.name
            }
            if (libraryId != null) {
                fun trackIds() = "SELECT t.id FROM tracks t WHERE t.missing_since IS NULL AND t.library_id = ?"
                fun albumIds() = "SELECT t.album_id FROM tracks t WHERE t.missing_since IS NULL AND t.library_id = ? AND t.album_id IS NOT NULL"
                fun artistIds() = """
                    SELECT ta.artist_id FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
                    WHERE t.missing_since IS NULL AND t.library_id = ?
                    UNION
                    SELECT aa.artist_id FROM album_artists aa WHERE aa.album_id IN (${albumIds()})
                    UNION
                    SELECT a.primary_artist_id FROM albums a WHERE a.id IN (${albumIds()}) AND a.primary_artist_id IS NOT NULL
                """.trimIndent()
                when (entityType) {
                    SearchEntityType.TRACK -> {
                        filters += "entity_id IN (${trackIds()})"
                        args += libraryId
                    }
                    SearchEntityType.ALBUM -> {
                        filters += "entity_id IN (${albumIds()})"
                        args += libraryId
                    }
                    SearchEntityType.ARTIST -> {
                        filters += "entity_id IN (${artistIds()})"
                        repeat(3) { args += libraryId }
                    }
                    null -> {
                        filters += "((entity_type = 'TRACK' AND entity_id IN (${trackIds()})) OR " +
                            "(entity_type = 'ALBUM' AND entity_id IN (${albumIds()})) OR " +
                            "(entity_type = 'ARTIST' AND entity_id IN (${artistIds()})))"
                        repeat(1 + 1 + 3) { args += libraryId }
                    }
                }
            }
            val sql = """
                SELECT entity_type, entity_id, title, subtitle
                FROM library_search_fts
                WHERE library_search_fts MATCH ?${filters.joinToString("") { " AND $it" }}
                ORDER BY bm25(library_search_fts), entity_type ASC, entity_id ASC
                LIMIT ? OFFSET ?
            """.trimIndent()
            conn.prepareStatement(sql).use { stmt ->
                args.forEachIndexed { i, arg -> stmt.setObject(i + 1, arg) }
                stmt.setObject(args.size + 1, safeLimit, Types.INTEGER)
                stmt.setObject(args.size + 2, safeOffset, Types.INTEGER)
                stmt.executeQuery().use { rs ->
                    val hits = mutableListOf<SearchHit>()
                    while (rs.next()) {
                        val type = runCatching { SearchEntityType.valueOf(rs.getString(1)) }.getOrNull() ?: continue
                        hits += SearchHit(
                            entityType = type,
                            entityId = rs.getString(2),
                            title = rs.getString(3),
                            subtitle = rs.getString(4),
                        )
                    }
                    hits
                }
            }
        }
    }
}

/**
 * Portable non-FTS fallback for PostgreSQL or other JDBC databases.
 */
class SqlLikeSearchIndex(
    private val db: DatabaseManager,
) : LibrarySearchIndex {
    override suspend fun initSchema() = Unit
    override suspend fun rebuild() = Unit

    override suspend fun search(query: String, entityType: SearchEntityType?, limit: Int): List<SearchHit> =
        searchPage(query, entityType, null, limit.coerceIn(1, 1000), 0)

    override suspend fun searchPage(
        query: String,
        entityType: SearchEntityType?,
        libraryId: String?,
        limit: Int,
        offset: Int,
    ): List<SearchHit> {
        val sanitized = sanitizeSearchQuery(query)
        if (sanitized.isEmpty()) return emptyList()
        val tokens = sanitized.split(WHITESPACE_REGEX).filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return emptyList()
        return likeFallbackPage(db, tokens, entityType, libraryId, limit.coerceIn(1, 1000), offset.coerceAtLeast(0))
    }
}

private fun artistInLibrary(libraryId: String): Op<Boolean> {
    val libraryTrackIds = TracksTable
        .select(TracksTable.id)
        .where { (TracksTable.libraryId eq libraryId) and TracksTable.missingSince.isNull() }
    val libraryAlbumIds = TracksTable
        .select(TracksTable.albumId)
        .where {
            (TracksTable.libraryId eq libraryId) and
                TracksTable.missingSince.isNull() and
                TracksTable.albumId.isNotNull()
        }
    val artistsViaTracks = TrackArtistsTable
        .select(TrackArtistsTable.artistId)
        .where { TrackArtistsTable.trackId inSubQuery libraryTrackIds }
    val artistsViaAlbumArtists = AlbumArtistsTable
        .select(AlbumArtistsTable.artistId)
        .where { AlbumArtistsTable.albumId inSubQuery libraryAlbumIds }
    val primaryArtistsViaAlbums = AlbumsTable
        .select(AlbumsTable.primaryArtistId)
        .where { (AlbumsTable.id inSubQuery libraryAlbumIds) and AlbumsTable.primaryArtistId.isNotNull() }
    return (ArtistsTable.id inSubQuery artistsViaTracks) or
        (ArtistsTable.id inSubQuery artistsViaAlbumArtists) or
        (ArtistsTable.id inSubQuery primaryArtistsViaAlbums)
}

private fun albumInLibrary(libraryId: String): Op<Boolean> {
    val albumIds = TracksTable.select(TracksTable.albumId).where {
        (TracksTable.libraryId eq libraryId) and TracksTable.missingSince.isNull() and TracksTable.albumId.isNotNull()
    }
    return AlbumsTable.id inSubQuery albumIds
}

private suspend fun likeFallbackPage(
    db: DatabaseManager,
    tokens: List<String>,
    entityType: SearchEntityType?,
    libraryId: String?,
    limit: Int,
    offset: Int,
): List<SearchHit> {
    val patterns = tokens.map { LikePattern("%${escapeLikePattern(it.lowercase())}%", escapeChar = '\\') }
    return db.dbRead {
        fun artistRows(lim: Int, off: Long): List<SearchHit> {
            val predicate = patterns
                .map { pattern ->
                    (ArtistsTable.name.lowerCase() like pattern) or
                        (ArtistsTable.sortName.lowerCase() like pattern) or (ArtistsTable.aliases.lowerCase() like pattern)
                }
                .reduce { acc, op -> acc and op }
            val combined = if (libraryId == null) predicate else predicate and artistInLibrary(libraryId)
            return ArtistsTable.selectAll()
                .where { combined }
                .orderBy(ArtistsTable.sortName to SortOrder.ASC, ArtistsTable.name to SortOrder.ASC, ArtistsTable.id to SortOrder.ASC)
                .limit(lim)
                .offset(off)
                .map { SearchHit(SearchEntityType.ARTIST, it[ArtistsTable.id], it[ArtistsTable.name], "") }
        }
        fun albumRows(lim: Int, off: Long): List<SearchHit> {
            val predicate = patterns
                .map { pattern ->
                    (AlbumsTable.title.lowerCase() like pattern) or
                        (AlbumsTable.sortTitle.lowerCase() like pattern) or
                        (AlbumsTable.displayArtist.lowerCase() like pattern)
                }
                .reduce { acc, op -> acc and op }
            val combined = if (libraryId == null) predicate else predicate and albumInLibrary(libraryId)
            return AlbumsTable.selectAll()
                .where { combined }
                .orderBy(AlbumsTable.sortTitle to SortOrder.ASC, AlbumsTable.title to SortOrder.ASC, AlbumsTable.id to SortOrder.ASC)
                .limit(lim)
                .offset(off)
                .map { SearchHit(SearchEntityType.ALBUM, it[AlbumsTable.id], it[AlbumsTable.title], it[AlbumsTable.displayArtist]) }
        }
        fun trackRows(lim: Int, off: Long): List<SearchHit> {
            val termPredicates = patterns
                .map { pattern ->
                    (TracksTable.title.lowerCase() like pattern) or
                        (TracksTable.sortTitle.lowerCase() like pattern) or
                        (TracksTable.displayArtist.lowerCase() like pattern) or
                        (TracksTable.displayAlbumArtist.lowerCase() like pattern)
                }
                .reduce { acc, op -> acc and op }
            var predicate: Op<Boolean> = TracksTable.missingSince.isNull() and termPredicates
            if (libraryId != null) predicate = predicate and (TracksTable.libraryId eq libraryId)
            return TracksTable.selectAll()
                .where { predicate }
                .orderBy(TracksTable.sortTitle to SortOrder.ASC, TracksTable.title to SortOrder.ASC, TracksTable.id to SortOrder.ASC)
                .limit(lim)
                .offset(off)
                .map { SearchHit(SearchEntityType.TRACK, it[TracksTable.id], it[TracksTable.title], it[TracksTable.displayArtist]) }
        }
        when (entityType) {
            SearchEntityType.ARTIST -> artistRows(limit, offset.toLong())
            SearchEntityType.ALBUM -> albumRows(limit, offset.toLong())
            SearchEntityType.TRACK -> trackRows(limit, offset.toLong())
            null -> {
                val results = mutableListOf<SearchHit>()
                var remaining = limit
                if (remaining > 0) {
                    val rows = artistRows(remaining, 0)
                    results += rows
                    remaining -= rows.size
                }
                if (remaining > 0) {
                    val rows = albumRows(remaining, 0)
                    results += rows
                    remaining -= rows.size
                }
                if (remaining > 0) results += trackRows(remaining, 0)
                results
            }
        }
    }
}
