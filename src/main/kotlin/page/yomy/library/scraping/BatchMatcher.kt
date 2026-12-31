package page.yomy.library.scraping

import page.yomy.auth.UserPrincipal
import page.yomy.library.*
import page.yomy.library.metadata.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.security.MessageDigest
import java.text.Normalizer
import kotlin.math.abs

private data class BatchInput(
    val state: TrackMetadata, val source: MetadataProvider, val filename: String?, val duration: Long,
    val fields: Set<String>,
)

private data class ImageRef(val key: String, val url: String, val digest: ByteArray)
private data class BatchPlan(
    val provider: String, val tags: JsonObject, val lyrics: String?, val image: ImageRef?, val changes: JsonObject,
)

private val punctuation = Regex("""[\p{Z}\s\p{P}]+""")
private fun String.identity() = Normalizer.normalize(this, Normalizer.Form.NFKC).lowercase().replace(punctuation, "")
private fun JsonObject.artists() = (get("artists") as? JsonArray).orEmpty().map { it.jsonPrimitive.content }
private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)

private fun matches(current: JsonObject, tags: JsonObject, filename: String?, timed: Boolean): Boolean {
    val name = tags.text("title")?.identity().orEmpty()
    if (name.isEmpty()) return false
    val credits = tags.artists().map { it.identity() }.filter { it.isNotEmpty() }
    if (filename == null) {
        return name == current.text("title")?.identity() && current.artists().any { it.identity() in credits }
    }
    val file = filename.identity()
    return (timed && file == name) || credits.any { file == it + name || file == name + it }
}

// One request per track and source. The web queue can stop, retry or fall back without holding a write lock.
internal class BatchMatcher(
    private val metadata: MetadataService, private val store: ArtworkStore, private val registry: ProviderRegistry,
    private val plans: ScrapeCache, private val images: ScrapeCache,
) {
    private suspend fun input(id: String, request: BatchRequest) = metadata.db.dbRead {
        val keys = request.fields.keys
        if (keys.isEmpty() || !(accepted.containsAll(keys) || keys == setOf("lyrics") || keys == setOf("artworkId")))
            invalid("Invalid batch fields")
        val row = metadata.load(id)
        val state = metadata.snapshot(row)
        if (request.revision != null) checkRevision(state.revision == request.revision)
        val filename = if (request.filename) row[TracksTable.relativePath].substringAfterLast('/')
            .substringBeforeLast('.').replaceFirst(Regex("""^\d{1,3}[ ._-]+"""), "").trim() else null
        val fields = keys.filterTo(mutableSetOf()) { key ->
            key !in state.lockedFields && (request.fields[key] == BatchRule.OVERWRITE ||
                if (key == "lyrics") lyricVariants(id).isEmpty() else state.values[key].emptyValue())
        }
        BatchInput(state, registry.active(request.providerId), filename, row[TracksTable.durationMs], fields)
    }

    suspend fun preview(user: String, id: String, request: BatchRequest): BatchResult {
        val (state, source, filename, duration, fields) = input(id, request)
        val owner = Owner(user, id, state.revision)
        fun skip(status: BatchStatus) = BatchResult(status, owner.revision)
        if (fields.isEmpty()) return skip(BatchStatus.SKIPPED)
        val coverOnly = "artworkId" in fields
        val lyricsOnly = "lyrics" in fields
        val capabilities = source.manifest.capabilities
        if ((coverOnly && "cover" !in capabilities) || (lyricsOnly && "lyrics" !in capabilities))
            return skip(BatchStatus.UNAVAILABLE)
        val current = state.values
        val keyword = filename ?: (listOfNotNull(current.text("title")) + current.artists()).joinToString(" ")
        if (keyword.isBlank()) return skip(BatchStatus.UNMATCHED)
        val hits = source.search(Query(keyword.take(256), 1, 10)).take(10).distinctBy { it.id }.filter { song ->
            val time = song.durationMs?.takeIf { it > 0 }
            song.id.isNotBlank() && (duration <= 0 || time == null || abs(time - duration) <= 4000) &&
                matches(current, normalize(song.tags), filename, time != null && duration > 0)
        }
        if (hits.isEmpty()) return skip(BatchStatus.UNMATCHED)
        val album = current.text("albumTitle")?.identity()
        val song = hits.singleOrNull() ?: hits.singleOrNull {
            filename == null && !album.isNullOrEmpty() && normalize(it.tags).text("albumTitle")?.identity() == album
        } ?: return skip(BatchStatus.AMBIGUOUS)
        val details = if (lyricsOnly) null else source.resolve(song)
        val tags = JsonObject(normalize(song.tags) + normalize(details?.tags ?: JsonObject(emptyMap())))
        if (!matches(current, tags, filename, (song.durationMs ?: 0) > 0 && duration > 0))
            return skip(BatchStatus.UNMATCHED)
        val lyrics = if (lyricsOnly) source.lyrics(song)?.takeIf { it.isNotBlank() }
            ?.let { LyricsEdit(owner.revision, it).checkedText() } ?: return skip(BatchStatus.UNAVAILABLE) else null
        val image = if (coverOnly) {
            val url = details?.coverUrl ?: song.coverUrl ?: return skip(BatchStatus.UNAVAILABLE)
            val bytes = source.cover(url)
            val checked = withContext(Dispatchers.IO) { checkedCover(bytes) }
            if (current.text("artworkId")?.let { store.matches(it, bytes) } == true) return skip(BatchStatus.UNCHANGED)
            ImageRef(images.put(owner, checked, bytes.size), url, digest(bytes))
        } else null
        val selected = buildJsonObject {
            for (key in fields) {
                val value = tags[key] ?: continue
                // A date also updates year. Do not overwrite an existing year in fill mode.
                if (key == "releaseDate" && current.number("year") != null &&
                    current.number("year") != value.jsonPrimitive.content.take(4).toInt() &&
                    ("year" in state.lockedFields || request.fields[key] == BatchRule.FILL)) continue
                put(key, value)
            }
            if (image != null) put("artworkId", image.key)
        }
        if (selected.isEmpty() && lyrics == null) return skip(BatchStatus.UNAVAILABLE)
        return metadata.db.dbRead {
            if (registry.active(request.providerId) !== source) expired()
            val changes = metadata.previewOnline(id, owner.revision, selected, lyrics)
            if (changes.isEmpty()) return@dbRead skip(BatchStatus.UNCHANGED)
            if (changes.keys.any { it in state.lockedFields }) return@dbRead skip(BatchStatus.SKIPPED)
            val plan = BatchPlan(request.providerId, selected, lyrics, image, changes)
            val size = 1024 + 2 * (selected.toString().length + changes.toString().length +
                (lyrics?.length ?: 0) + (image?.url?.length ?: 0))
            val key = plans.put(owner, plan, size)
            BatchResult(BatchStatus.READY, owner.revision, key, tags,
                JsonObject(current.filterKeys { it in changes }), changes, lyrics, image?.digest?.toHexString())
        }
    }

    private fun plan(owner: Owner, key: String): BatchPlan {
        val plan = plans.get(owner, key) as? BatchPlan ?: expired()
        registry.active(plan.provider)
        val row = metadata.load(owner.track)
        val state = MetadataState(row)
        checkRevision(state.revision == owner.revision && plan.changes.keys.none { it in state.locks })
        return plan
    }

    suspend fun image(owner: Owner, key: String): CheckedCover {
        val (image, source) = metadata.db.dbRead {
            val plan = plan(owner, key)
            (plan.image ?: expired()) to registry.active(plan.provider)
        }
        // Large batches may evict the bytes. Only accept another download of the exact preview.
        (images.find(owner, image.key) as? CheckedCover)?.let { return it }
        val bytes = source.cover(image.url)
        if (!digest(bytes).contentEquals(image.digest)) expired()
        return withContext(Dispatchers.IO) { checkedCover(bytes) }
    }

    suspend fun apply(owner: Owner, key: String, actor: UserPrincipal): TrackMetadata {
        val pending = metadata.db.dbRead { plan(owner, key) }
        val cover = pending.image?.let { image(owner, key).save(store) }
        fun JsonObject.materialize() = if (cover == null) this else JsonObject(this + ("artworkId" to JsonPrimitive(cover)))
        return metadata.db.dbWrite {
            val selected = plan(owner, key)
            val transaction = this
            with(metadata) {
                transaction.applyOnline(owner.track, owner.revision, selected.tags.materialize(),
                    selected.lyrics, selected.changes.materialize(), actor)
            }
        }
    }
}
