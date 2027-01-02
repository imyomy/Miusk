package page.yomy.collection

import org.jetbrains.exposed.v1.core.SortOrder
import org.jetbrains.exposed.v1.core.and
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.core.inList
import org.jetbrains.exposed.v1.core.isNotNull
import org.jetbrains.exposed.v1.core.isNull
import org.jetbrains.exposed.v1.jdbc.JdbcTransaction
import org.jetbrains.exposed.v1.jdbc.select
import org.jetbrains.exposed.v1.jdbc.selectAll
import page.yomy.auth.UserSessionsTable
import page.yomy.collection.ListeningReportGranularity.*
import page.yomy.common.ValidationException
import page.yomy.library.AlbumsTable
import page.yomy.library.ArtistsTable
import page.yomy.library.TrackArtistsTable
import page.yomy.library.TracksTable
import page.yomy.library.selectTrackRows
import page.yomy.library.toAlbum
import page.yomy.library.toArtist
import page.yomy.library.toResponse
import page.yomy.library.toTrack
import page.yomy.tagger.CreditRole
import java.time.DateTimeException
import java.time.LocalDate
import java.time.format.DateTimeFormatter.ISO_WEEK_DATE

private fun ListeningReportGranularity.key(date: LocalDate) = when (this) {
    WEEK -> date.format(ISO_WEEK_DATE).dropLast(2)
    MONTH -> date.toString().take(7)
    YEAR -> date.toString().take(4)
}

private fun ListeningReportGranularity.start(period: String): LocalDate {
    val date = try {
        when (this) {
            WEEK -> LocalDate.parse("$period-1", ISO_WEEK_DATE)
            MONTH -> LocalDate.parse("$period-01")
            YEAR -> LocalDate.parse("$period-01-01")
        }
    } catch (_: DateTimeException) {
        null
    }
    if (date == null || date.year !in 1..9999 || key(date) != period) {
        throw ValidationException("Invalid $this period")
    }
    return date
}

// Resolve current catalog membership once per distinct track, independently of play counts.
private data class CatalogIds(val albumId: String?, val artistIds: List<String>)

private fun catalogIds(ids: Collection<String>): Map<String, CatalogIds> = buildMap {
    for (chunk in ids.chunked(500)) {
        val artists = with(TrackArtistsTable) {
            select(trackId, artistId).where { (trackId inList chunk) and (role eq CreditRole.ARTIST.name) }
                .withDistinct().orderBy(artistId).groupBy({ it[trackId] }, { it[artistId] })
        }
        with(TracksTable) {
            select(id, albumId).where { (id inList chunk) and missingSince.isNull() }.forEach {
                put(it[id], CatalogIds(it[albumId], artists[it[id]].orEmpty()))
            }
        }
    }
}

internal fun List<PlayHistoryItem>.withCatalogIds(): List<PlayHistoryItem> {
    val ids = catalogIds(map { it.trackId }.distinct())
    return map { play ->
        val track = ids[play.trackId]
        play.copy(albumId = track?.albumId, artistIds = track?.artistIds.orEmpty())
    }
}

private class Totals(var count: Long = 0, var known: Long = 0, var ms: Long = 0) {
    fun merge(other: Totals) {
        count += other.count
        known += other.known
        ms += other.ms
    }
}

private fun Map<String, Totals>.top(limit: Int) = entries.sortedWith(
    compareByDescending<Map.Entry<String, Totals>> { it.value.count }.thenByDescending { it.value.ms }.thenBy { it.key },
).take(limit)

private fun Map<String?, Totals>.breakdown() = entries.sortedWith(
    compareByDescending<Map.Entry<String?, Totals>> { it.value.count }.thenBy(nullsLast()) { it.key },
)

private fun ListeningReportGranularity.buckets(start: LocalDate, end: LocalDate, days: Map<String, Totals>) =
    start.datesUntil(end.plusDays(1)).toList().groupBy {
        if (this == YEAR) MONTH.key(it) else it.toString()
    }.map { (key, dates) ->
        val totals = Totals()
        dates.forEach { days[it.toString()]?.let(totals::merge) }
        ListeningReportBucket(key, dates.first().toString(), dates.last().toString(), totals.count, totals.known, totals.ms)
    }

internal fun JdbcTransaction.buildListeningReport(
    account: String, granularity: ListeningReportGranularity, period: String, limit: Int,
): ListeningReportResponse {
    val start = granularity.start(period)
    val end = when (granularity) {
        WEEK -> start.plusDays(6)
        MONTH -> start.plusMonths(1).minusDays(1)
        YEAR -> start.plusYears(1).minusDays(1)
    }
    val total = Totals()
    val days = mutableMapOf<String, Totals>()
    val tracks = mutableMapOf<String, Totals>()
    val sources = mutableMapOf<String?, Totals>()
    val devices = mutableMapOf<String?, Totals>()
    val history = PlayHistoryTable
    val mine = history.userId eq account
    val dated = mine and history.localDate.isNotNull()
    val unattributed = history.select(history.id).where { mine and history.localDate.isNull() }.count()
    val available = history.select(history.localDate).where { dated }.withDistinct()
        .map { granularity.key(LocalDate.parse(it[history.localDate])) }.distinct().sortedDescending()

    // Group before resolving credits so multi-artist tracks never multiply plays.
    val jdbc = connection.connection as java.sql.Connection
    fun aggregate(column: String, accept: (String?, Totals) -> Unit) {
        val sql = """
            SELECT $column, COUNT(*), COUNT(listened_ms), COALESCE(SUM(listened_ms), 0)
            FROM play_history
            WHERE user_id = ? AND local_date BETWEEN ? AND ?
            GROUP BY $column
        """.trimIndent()
        jdbc.prepareStatement(sql).use { statement ->
            statement.setString(1, account)
            statement.setString(2, start.toString())
            statement.setString(3, minOf(end, LAST_DATE).toString())
            statement.executeQuery().use { rows ->
                while (rows.next()) {
                    accept(rows.getString(1), Totals(rows.getLong(2), rows.getLong(3), rows.getLong(4)))
                }
            }
        }
    }
    aggregate(history.localDate.name) { date, totals ->
        days[date!!] = totals
        total.merge(totals)
    }
    if (days.isNotEmpty()) {
        aggregate(history.trackId.name) { id, totals -> tracks[id!!] = totals }
        aggregate(history.playSource.name) { source, totals -> sources[source] = totals }
        aggregate(history.deviceId.name) { device, totals -> devices[device] = totals }
    }

    val albums = mutableMapOf<String, Totals>()
    val artists = mutableMapOf<String, Totals>()
    for ((id, track) in catalogIds(tracks.keys)) {
        val plays = tracks.getValue(id)
        track.albumId?.let { albums.getOrPut(it) { Totals() }.merge(plays) }
        track.artistIds.forEach { artists.getOrPut(it) { Totals() }.merge(plays) }
    }
    val topTracks = tracks.top(limit)
    val topAlbums = albums.top(limit)
    val topArtists = artists.top(limit)
    val trackDetails = if (topTracks.isEmpty()) emptyMap() else with(TracksTable) {
        selectTrackRows().where { (id inList topTracks.map { it.key }) and missingSince.isNull() }
            .associate { it[id] to it.toTrack().toResponse() }
    }
    val albumIds = topAlbums.map { it.key }
    val albumDetails = if (topAlbums.isEmpty()) emptyMap() else with(AlbumsTable) {
        selectAll().where { id inList albumIds }.associate { it[id] to it.toAlbum().toResponse() }
    }
    val artistDetails = if (topArtists.isEmpty()) emptyMap() else with(ArtistsTable) {
        selectAll().where { id inList topArtists.map { it.key } }.associate { it[id] to it.toArtist().toResponse() }
    }
    val agents = if (devices.isEmpty()) emptyMap() else with(UserSessionsTable) {
        select(deviceId, userAgent).where { (userId eq account) and deviceId.isNotNull() }
            .orderBy(lastUsedAt to SortOrder.ASC, id to SortOrder.ASC)
            .associate { it[deviceId] to it[userAgent] }
    }
    return ListeningReportResponse(
        granularity, period, start.toString(), end.toString(),
        summary = ListeningReportSummary(
            total.count, total.known, total.count - total.known, total.ms,
            days.size, tracks.size, albums.size, artists.size,
        ),
        buckets = granularity.buckets(start, end, days),
        topTracks = topTracks.map { (id, t) ->
            val track = trackDetails[id]
            ListeningReportTrackEntry(id, track, track?.albumTitle, t.count, t.known, t.ms)
        },
        topAlbums = topAlbums.mapNotNull { (id, t) ->
            albumDetails[id]?.let { ListeningReportAlbumEntry(it, t.count, t.known, t.ms) }
        },
        topArtists = topArtists.mapNotNull { (id, t) ->
            artistDetails[id]?.let { ListeningReportArtistEntry(it, t.count, t.known, t.ms) }
        },
        sources = sources.breakdown().map { (source, t) ->
            ListeningReportSourceEntry(source?.let(PlaySource::valueOf), t.count, t.known, t.ms)
        },
        devices = devices.breakdown().map { (device, t) ->
            ListeningReportDeviceEntry(device, agents[device], t.count, t.known, t.ms)
        },
        unattributedPlayCount = unattributed,
        availablePeriods = available,
    )
}

private val LAST_DATE = LocalDate.of(9999, 12, 31)
