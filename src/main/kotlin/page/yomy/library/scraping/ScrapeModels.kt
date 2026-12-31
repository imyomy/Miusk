package page.yomy.library.scraping

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
internal data class ProviderInfo(val id: String, val name: String, val version: String, val capabilities: Set<String>)

@Serializable
internal data class ProviderSettings(val enabledIds: Set<String>, val defaultId: String? = null)

@Serializable
internal data class Providers(val sources: List<ProviderInfo>, val settings: ProviderSettings)

@Serializable
internal data class Search(val providerId: String, val keyword: String, val revision: Long, val page: Int = 1)

@Serializable
internal data class Match(val candidateId: String, val tags: JsonObject, val durationMs: Long?, val cover: Boolean = false)

@Serializable
internal data class Resolve(val candidateId: String, val revision: Long)

@Serializable
internal data class Resolved(
    val resultId: String, val tags: JsonObject, val lyrics: String?, val cover: Boolean, val sameCover: Boolean,
    val warnings: Set<String>,
)

@Serializable
internal data class Selection(val revision: Long, val choices: Map<String, String>)

@Serializable
internal data class Preview(val previewId: String, val changes: JsonObject)

@Serializable
internal data class Apply(val revision: Long, val previewId: String)

@Serializable
internal enum class BatchRule { FILL, OVERWRITE }

@Serializable
internal data class BatchRequest(
    val providerId: String, val fields: Map<String, BatchRule>, val filename: Boolean = false,
    val revision: Long? = null,
)

@Serializable
internal enum class BatchStatus { READY, SKIPPED, UNMATCHED, AMBIGUOUS, UNCHANGED, UNAVAILABLE }

@Serializable
internal data class BatchResult(
    val status: BatchStatus,
    val revision: Long,
    val previewId: String? = null,
    val candidate: JsonObject? = null,
    val before: JsonObject = JsonObject(emptyMap()),
    val changes: JsonObject = JsonObject(emptyMap()),
    val lyrics: String? = null,
    val coverDigest: String? = null,
)
