package com.youmy.library.scraping

import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.Proxy
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

// Only trusted manifests can grant hosts. Validate the same addresses OkHttp connects to.
private val client by lazy {
    OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(4, TimeUnit.SECONDS)
        .dns(object : Dns {
            override fun lookup(hostname: String) = Dns.SYSTEM.lookup(hostname).also { addresses ->
                if (addresses.any { ip ->
                    ip.isLoopbackAddress || ip.isAnyLocalAddress || ip.isLinkLocalAddress ||
                        ip.isMulticastAddress || ip.isSiteLocalAddress ||
                        (ip.address.size == 16 && ip.address[0].toInt() and 254 == 252) ||
                        (ip.address.size == 4 && ip.address[0].toInt() == 100 && ip.address[1].toInt() in 64..127)
                }) throw UnknownHostException("Non-public address")
            }
        }).build()
}

internal class ProviderHttp(private val hosts: Set<String>) {
    private val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8)
    private var count = 0

    fun checkTime() {
        if (Thread.currentThread().isInterrupted || System.nanoTime() >= deadline) providerFailure("PROVIDER_TIMEOUT")
    }

    fun fetch(url: String, body: String = "", type: String = "", referer: String = "", image: Boolean = false): ByteArray {
        checkTime()
        require(++count <= 3 && url.length <= 4096 && body.length <= 16384)
        val uri = url.toHttpUrl()
        require(uri.isHttps && uri.port == 443 && uri.host in hosts && uri.username.isEmpty() && uri.password.isEmpty())
        val request = Request.Builder().url(uri).apply {
            if (referer.isNotEmpty()) header("Referer", referer)
            if (body.isNotEmpty()) post(body.toRequestBody(type.toMediaType()))
        }.build()
        val call = client.newCall(request)
        call.timeout().deadlineNanoTime(deadline)
        return call.execute().use { response ->
            when (response.code) {
                429 -> providerFailure("PROVIDER_LIMITED")
                401, 403 -> providerFailure("PROVIDER_DENIED")
            }
            if (!response.isSuccessful) providerFailure()
            val limit = (if (image) 8 else 2) * 1024 * 1024
            val data = response.body!!.byteStream().readNBytes(limit + 1)
            require(data.size <= limit)
            data
        }
    }
}
