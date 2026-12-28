package com.youmy.library.scraping

import com.youmy.auth.UserPrincipal
import com.youmy.common.ApiException
import com.youmy.library.*
import com.youmy.library.metadata.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.*
import java.nio.file.Path

private data class Hit(val provider: String, val song: Candidate)
private data class Result(
    val provider: String, val tags: JsonObject, val lyrics: String?, val cover: CheckedCover?,
)
private data class Plan(val selection: Selection, val changes: JsonObject)
private data class Edits(val tags: JsonObject, val lyrics: String?, val cover: CheckedCover?)

internal class ScrapingService(
    private val metadata: MetadataService, private val store: ArtworkStore,
    providers: List<MetadataProvider> = emptyList(),
    pluginsDir: Path,
) {
    private val thumbnails = Semaphore(2)
    private val cache = ScrapeCache()
    private val plans = ScrapeCache(ttl = 1_800_000, maxEntries = 8192)
    val registry = ProviderRegistry(metadata, providers, pluginsDir, cache, plans)
    val batch = BatchMatcher(metadata, store, registry, plans, cache)

    private suspend fun provider(owner: Owner, id: String) = metadata.db.dbRead {
        checkRevision(metadata.load(owner.track)[TracksTable.metadataRevision] == owner.revision)
        registry.active(id)
    }

    suspend fun search(owner: Owner, request: Search): List<Match> {
        val keyword = request.keyword.trim()
        if (keyword.length !in 1..256 || request.page !in 1..100) invalid("Invalid query")
        val source = provider(owner, request.providerId)
        return source.search(Query(keyword, request.page, 10)).distinctBy { it.id }.take(10).mapNotNull { song ->
            val tags = normalize(song.tags)
            if (song.id.isBlank() || "title" !in tags) return@mapNotNull null
            val key = cache.put(owner, Hit(request.providerId, song), Json.encodeToString(song).length * 2)
            Match(key, tags, song.durationMs?.takeIf { it > 0 },
                song.coverUrl != null && "cover" in source.manifest.capabilities)
        }
    }

    suspend fun resolve(owner: Owner, id: String): Resolved = coroutineScope {
        val hit = cache.get(owner, id) as? Hit ?: expired()
        val source = provider(owner, hit.provider)
        val capabilities = source.manifest.capabilities
        val warnings = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
        suspend fun <T> optional(field: String, block: suspend () -> T): T? = try {
            block()
        } catch (_: ApiException) {
            warnings.add(field)
            null
        }
        val lyricTask = async {
            if ("lyrics" !in capabilities) return@async null
            optional("lyrics") {
                source.lyrics(hit.song)?.takeIf { it.isNotBlank() }?.let { LyricsEdit(owner.revision, it).checkedText() }
            }
        }
        val details = optional("details") { source.resolve(hit.song) }
        val tags = JsonObject(normalize(hit.song.tags) + normalize(details?.tags ?: JsonObject(emptyMap())))
        val image = (details?.coverUrl ?: hit.song.coverUrl)?.takeIf { "cover" in capabilities }?.let { url ->
            optional("artworkId") {
                val bytes = source.cover(url)
                withContext(Dispatchers.IO) { checkedCover(bytes) }
            }
        }
        val existing = metadata.db.dbRead { metadata.load(owner.track)[TracksTable.artworkId] }
        val sameCover = image != null && existing != null && store.matches(existing, image.bytes)
        val lyrics = lyricTask.await()
        val key = cache.put(owner, Result(hit.provider, tags, lyrics, image.takeUnless { sameCover }),
            tags.toString().length * 2 + (image?.bytes?.size ?: 0) + (lyrics?.length ?: 0) * 2)
        Resolved(key, tags, lyrics, image != null, sameCover, warnings)
    }

    suspend fun image(owner: Owner, key: String): CheckedCover {
        return when (val item = cache.find(owner, key)) {
            is Result -> {
                provider(owner, item.provider)
                item.cover ?: expired()
            }
            is Hit -> thumbnails.withPermit {
                val source = provider(owner, item.provider)
                if ("cover" !in source.manifest.capabilities) expired()
                val bytes = source.cover(item.song.coverUrl ?: expired())
                withContext(Dispatchers.IO) { checkedCover(bytes, thumbnail = true) }
            }
            else -> batch.image(owner, key)
        }
    }

    private fun edits(owner: Owner, selection: Selection): Edits {
        if (selection.choices.size !in 1..16) invalid("Invalid selection")
        val results = selection.choices.values.distinct().associateWith { cache.get(owner, it) as? Result ?: expired() }
        if (results.values.distinctBy { it.provider }.size != results.size) invalid("Mixed versions")
        results.values.forEach { registry.active(it.provider) }
        var lyrics: String? = null
        var image: CheckedCover? = null
        val tags = buildJsonObject {
            selection.choices.forEach { (field, key) ->
                val result = results.getValue(key)
                when (field) {
                    "lyrics" -> lyrics = result.lyrics ?: expired()
                    "artworkId" -> {
                        image = result.cover ?: expired()
                        put(field, key)
                    }
                    else -> put(field, result.tags[field] ?: expired())
                }
            }
        }
        return Edits(tags, lyrics, image)
    }

    suspend fun preview(owner: Owner, selection: Selection) = metadata.db.dbRead {
        val edits = edits(owner, selection)
        val delta = metadata.previewOnline(owner.track, owner.revision, edits.tags, edits.lyrics)
        val id = cache.put(owner, Plan(selection, delta), delta.toString().length * 2 + 1024)
        Preview(id, delta)
    }

    suspend fun apply(owner: Owner, key: String, actor: UserPrincipal): TrackMetadata {
        val plan = cache.find(owner, key) as? Plan ?: return batch.apply(owner, key, actor)
        val pending = metadata.db.dbRead {
            checkRevision(metadata.load(owner.track)[TracksTable.metadataRevision] == owner.revision)
            edits(owner, plan.selection)
        }
        val coverId = pending.cover?.save(store)
        fun JsonObject.materialize() = if (coverId == null) this else JsonObject(this + ("artworkId" to JsonPrimitive(coverId)))
        return metadata.db.dbWrite {
            cache.get(owner, key)
            val selected = edits(owner, plan.selection)
            val transaction = this
            with(metadata) {
                transaction.applyOnline(owner.track, owner.revision, selected.tags.materialize(),
                    selected.lyrics, plan.changes.materialize(), actor)
            }
        }
    }
}
