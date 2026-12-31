package page.yomy.library.scraping

import page.yomy.common.ValidationException
import kotlinx.coroutines.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

@Serializable
internal data class CatalogRequest(val url: String)

@Serializable
internal data class CatalogPreview(val catalogId: String, val plugins: List<Manifest>)

@Serializable
internal data class InstallRequest(val catalogId: String, val ids: Set<String>)

@Serializable
private data class Envelope(val payload: String, val signature: String? = null)

@Serializable
internal data class PluginBundle(val manifest: Manifest, val source: String) {
    fun provider() = RhinoProvider(manifest, source)
}

@Serializable
internal data class PluginCatalog(val version: Int, val plugins: List<PluginBundle>)

private val publisher by lazy {
    val pem = PluginCatalog::class.java.getResourceAsStream("/plugin-publisher.pub")!!
        .bufferedReader().useLines { lines -> lines.filterNot { it.startsWith("---") }.joinToString("") }
    KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(pem)))
}

internal fun decodeCatalog(bytes: ByteArray, local: Boolean): PluginCatalog {
    val envelope = Json.decodeFromString<Envelope>(bytes.decodeToString(throwOnInvalidSequence = true))
    if (!local || envelope.signature != null) {
        val valid = runCatching {
            val verifier = Signature.getInstance("Ed25519")
            verifier.initVerify(publisher)
            verifier.update(envelope.payload.encodeToByteArray())
            verifier.verify(Base64.getDecoder().decode(requireNotNull(envelope.signature)))
        }.getOrDefault(false)
        if (!valid) throw ValidationException("Untrusted catalog", "CATALOG_UNTRUSTED")
    }
    val catalog = Json.decodeFromString<PluginCatalog>(envelope.payload)
    require(catalog.version == 1 && catalog.plugins.size in 1..32)
    require(catalog.plugins.distinctBy { it.manifest.id }.size == catalog.plugins.size)
    for ((manifest, source) in catalog.plugins) with(manifest) {
        require(id.matches(Regex("[a-z][a-z0-9-]{0,47}")) && id != "none")
        require(name.isNotBlank() && name.length <= 80 && version.matches(Regex("""\d+\.\d+\.\d+""")))
        require(apiVersion == 1 && "track" in capabilities && hosts.size in 1..32)
        require(hosts.all { it.matches(Regex("""[a-z0-9-]+(\.[a-z0-9-]+)+""")) })
        require(source.isNotBlank() && source.length <= 512 * 1024)
    }
    return catalog
}

internal fun catalogHost(url: String): String {
    require(url.length <= 2048)
    val uri = url.toHttpUrl()
    require(uri.isHttps && uri.port == 443 && uri.username.isEmpty() && uri.password.isEmpty())
    require(uri.host == "raw.githubusercontent.com" || uri.host.endsWith(".github.io"))
    require(uri.query == null && uri.fragment == null && uri.pathSegments.last() == "catalog.json")
    return uri.host
}

internal suspend fun readCatalog(url: String, directory: Path): PluginCatalog = runInterruptible(Dispatchers.IO) {
    val local = url == "local://miusk-plugins"
    try {
        val bytes = if (local) {
            // A server operator can stage a build here. The client never supplies a file path.
            val file = directory.resolve("catalog.json")
            require(Files.isRegularFile(file, NOFOLLOW_LINKS))
            Files.newInputStream(file, NOFOLLOW_LINKS).use { it.readNBytes(2_097_153) }.also { require(it.size <= 2_097_152) }
        } else {
            ProviderHttp(setOf(catalogHost(url))).fetch(url)
        }
        decodeCatalog(bytes, local)
    } catch (e: CancellationException) {
        throw e
    } catch (e: ValidationException) {
        throw e
    } catch (_: Exception) {
        throw ValidationException("Cannot read plugin catalog", "CATALOG_INVALID")
    }
}
