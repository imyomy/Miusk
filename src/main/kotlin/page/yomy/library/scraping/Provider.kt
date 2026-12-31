package page.yomy.library.scraping

import page.yomy.common.ApiException
import page.yomy.common.ValidationException
import page.yomy.library.metadata.checkedValue
import io.ktor.http.HttpStatusCode
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable
internal data class Manifest(
    val id: String, val name: String, val apiVersion: Int, val version: String,
    val capabilities: Set<String>, val hosts: Set<String>,
)

@Serializable
internal data class Query(val keyword: String, val page: Int, val pageSize: Int)

@Serializable
internal data class Candidate(
    val id: String,
    val tags: JsonObject,
    val durationMs: Long? = null,
    val ref: Map<String, String> = emptyMap(),
    val coverUrl: String? = null,
)

@Serializable
internal data class Details(val tags: JsonObject, val coverUrl: String? = null)

internal interface MetadataProvider {
    val manifest: Manifest
    suspend fun search(query: Query): List<Candidate>
    suspend fun resolve(song: Candidate): Details
    suspend fun lyrics(song: Candidate): String?
    suspend fun cover(url: String): ByteArray
}

internal fun providerFailure(code: String = "PROVIDER_FAILED"): Nothing =
    throw ApiException(HttpStatusCode.BadGateway, code, "Metadata source unavailable")

// Only the host decides which track fields a plugin can supply.
internal val accepted = setOf("title", "artists", "albumTitle", "albumArtists", "trackNumber",
    "discNumber", "genres", "releaseDate", "comment")

internal fun normalize(tags: JsonObject): JsonObject = buildJsonObject {
    for ((key, value) in tags) {
        if (key !in accepted) continue
        try {
            put(key, checkedValue(key, value))
        } catch (_: ValidationException) {
            // Incomplete platform records often use zero for unknown track/disc numbers.
        }
    }
}
