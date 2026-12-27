package com.youmy.library.scraping

import com.youmy.common.ApiException
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.Json
import org.mozilla.javascript.*
import java.io.InterruptedIOException
import java.util.Base64
import java.util.concurrent.TimeUnit

internal class RhinoProvider(
    override val manifest: Manifest, source: String,
) : MetadataProvider {
    private val slots = Semaphore(2)
    @Volatile private var resumeAt = System.nanoTime()
    private val script by lazy {
        context(ProviderHttp(emptySet())).use { it.compileString(source, manifest.id, 1, null) }
    }

    private fun context(http: ProviderHttp): Context = object : ContextFactory() {
        override fun observeInstructionCount(cx: Context, instructionCount: Int) = http.checkTime()
    }.enterContext().apply {
        languageVersion = Context.VERSION_ECMASCRIPT
        isInterpretedMode = true
        setClassShutter { false }
        instructionObserverThreshold = 10000
    }

    private suspend fun <T> execute(action: (ProviderHttp) -> T): T {
        return withTimeoutOrNull(8500) {
            slots.withPermit {
                if (System.nanoTime() < resumeAt) providerFailure("PROVIDER_LIMITED")
                try {
                    runInterruptible(Dispatchers.IO) { action(ProviderHttp(manifest.hosts)) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: ApiException) {
                    if (e.code == "PROVIDER_LIMITED") resumeAt = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
                    throw e
                } catch (_: InterruptedIOException) {
                    providerFailure("PROVIDER_TIMEOUT")
                } catch (_: Exception) {
                    providerFailure()
                } catch (_: StackOverflowError) {
                    providerFailure()
                }
            }
        } ?: providerFailure("PROVIDER_TIMEOUT")
    }

    fun validate() {
        val compiled = script
        context(ProviderHttp(emptySet())).use { cx ->
            val scope = cx.initSafeStandardObjects()
            compiled.exec(cx, scope, scope)
            require(ScriptableObject.getProperty(scope, "invoke") is org.mozilla.javascript.Function)
        }
    }

    private suspend fun invoke(method: String, input: String): String = execute { http ->
        val compiled = script
        context(http).use { cx ->
            val scope = cx.initSafeStandardObjects()
            fun expose(name: String, fn: (List<String>) -> String) {
                ScriptableObject.putProperty(scope, name, object : BaseFunction(scope, ScriptableObject.getFunctionPrototype(scope)) {
                    override fun call(cx: Context, scope: Scriptable, self: Scriptable?, args: Array<out Any?>): Any =
                        fn(args.map { it.toString() })
                })
            }
            expose("requestText") { http.fetch(it[0], it[1], it[2], it[3]).decodeToString() }
            expose("decodeText") { Base64.getDecoder().decode(it.single()).decodeToString(throwOnInvalidSequence = true) }
            compiled.exec(cx, scope, scope)
            val invoke = ScriptableObject.getProperty(scope, "invoke") as org.mozilla.javascript.Function
            Context.toString(invoke.call(cx, scope, scope, arrayOf(method, input))).also { require(it.length <= 2_097_152) }
        }
    }

    private suspend inline fun <reified T> decode(method: String, input: String): T {
        val output = invoke(method, input)
        return try { Json.decodeFromString<T>(output) } catch (_: IllegalArgumentException) { providerFailure() }
    }

    override suspend fun search(query: Query) = decode<List<Candidate>>("search", Json.encodeToString(query))
    override suspend fun resolve(song: Candidate) = decode<Details>("resolve", Json.encodeToString(song))
    override suspend fun lyrics(song: Candidate) = decode<String?>("lyrics", Json.encodeToString(song))
    override suspend fun cover(url: String) = execute { it.fetch(url, image = true) }
}
