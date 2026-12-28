package com.youmy.library.scraping

import com.youmy.auth.UserPrincipal
import com.youmy.common.ValidationException
import com.youmy.library.LibrarySettingsTable
import com.youmy.library.metadata.MetadataService
import com.youmy.library.metadata.invalid
import kotlinx.coroutines.*
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.v1.core.eq
import org.jetbrains.exposed.v1.jdbc.*
import java.nio.file.Path

private const val SETTINGS = "metadata_providers"
private const val INSTALLED = "metadata_plugins"

internal class ProviderRegistry(
    private val metadata: MetadataService, providers: List<MetadataProvider>,
    private val directory: Path, private val cache: ScrapeCache, private val plans: ScrapeCache,
) {
    private val native = providers.associateBy { it.manifest.id }
    private data class Snapshot(val encoded: String, val sources: Map<String, MetadataProvider>)
    private var snapshot = Snapshot("[]", native)

    private fun read(key: String) = LibrarySettingsTable.selectAll().where { LibrarySettingsTable.key eq key }
        .singleOrNull()?.get(LibrarySettingsTable.valueJson)

    private fun write(name: String, json: String) {
        LibrarySettingsTable.upsert {
            it[key] = name
            it[valueJson] = json
            it[updatedAt] = System.currentTimeMillis()
        }
    }

    // Reuse compiled scripts while the transaction sees the same installed bundles.
    @Synchronized private fun sources(): Map<String, MetadataProvider> {
        val encoded = read(INSTALLED) ?: "[]"
        if (snapshot.encoded != encoded) {
            val installed = Json.decodeFromString<List<PluginBundle>>(encoded)
            snapshot = Snapshot(encoded, native + installed.associate { it.manifest.id to it.provider() })
        }
        return snapshot.sources
    }

    private fun settings(ids: Set<String>): ProviderSettings {
        val saved = read(SETTINGS)?.let { Json.decodeFromString<ProviderSettings>(it) } ?: return ProviderSettings(ids)
        val enabled = saved.enabledIds.intersect(ids)
        return ProviderSettings(enabled, saved.defaultId?.takeIf { it in enabled })
    }

    fun active(id: String): MetadataProvider {
        val sources = sources()
        if (id !in settings(sources.keys).enabledIds) expired()
        return sources[id] ?: expired()
    }

    suspend fun providers(all: Boolean) = metadata.db.dbRead {
        val sources = sources()
        val current = settings(sources.keys)
        Providers(sources.values.map { it.manifest }.filter { all || it.id in current.enabledIds }
            .map { ProviderInfo(it.id, it.name, it.version, it.capabilities) }, current)
    }

    suspend fun configure(value: ProviderSettings, actor: UserPrincipal): Providers {
        metadata.db.dbWrite {
            if (!sources().keys.containsAll(value.enabledIds) || value.defaultId != null && value.defaultId !in value.enabledIds)
                invalid("Invalid source selection")
            write(SETTINGS, Json.encodeToString(value))
            metadata.audit(actor, "METADATA_PROVIDERS_UPDATED", value.enabledIds.joinToString())
            cache.clear()
            plans.clear()
        }
        return providers(true)
    }

    private fun owner(actor: UserPrincipal) = Owner(actor.userId, "catalog", 0)

    suspend fun catalog(request: CatalogRequest, actor: UserPrincipal): CatalogPreview {
        val catalog = readCatalog(request.url.trim(), directory)
        val id = cache.put(owner(actor), catalog, Json.encodeToString(catalog).length * 2)
        return CatalogPreview(id, catalog.plugins.map { it.manifest })
    }

    suspend fun install(request: InstallRequest, actor: UserPrincipal): Providers {
        val catalog = cache.get(owner(actor), request.catalogId) as? PluginCatalog ?: expired()
        val selected = catalog.plugins.filter { it.manifest.id in request.ids }
        if (selected.isEmpty() || selected.size != request.ids.size || request.ids.any { it in native })
            invalid("Invalid plugin selection")
        withContext(Dispatchers.Default) {
            for (bundle in selected) {
                try {
                    bundle.provider().validate()
                } catch (_: Exception) {
                    throw ValidationException("Invalid plugin", "CATALOG_INVALID")
                } catch (_: StackOverflowError) {
                    throw ValidationException("Invalid plugin", "CATALOG_INVALID")
                }
            }
        }
        metadata.db.dbWrite {
            cache.get(owner(actor), request.catalogId)
            val previous = sources().keys
            val current = settings(previous)
            val installed = Json.decodeFromString<List<PluginBundle>>(read(INSTALLED) ?: "[]")
            val merged = installed.filterNot { it.manifest.id in request.ids } + selected
            val encoded = Json.encodeToString(merged)
            if (merged.size > 32 || encoded.length > 2_097_152) invalid("Too many plugins")
            write(INSTALLED, encoded)
            val enabled = current.enabledIds + (request.ids - previous)
            write(SETTINGS, Json.encodeToString(current.copy(enabledIds = enabled)))
            metadata.audit(actor, "METADATA_PLUGINS_INSTALLED", selected.joinToString { "${it.manifest.id}@${it.manifest.version}" })
            cache.clear()
            plans.clear()
        }
        return providers(true)
    }
}
