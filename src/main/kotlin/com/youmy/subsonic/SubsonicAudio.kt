package com.youmy.subsonic

import com.youmy.auth.subsonicParams
import com.youmy.common.ApiException
import com.youmy.media.FfmpegTranscoder
import com.youmy.media.deliverAudio
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall

internal suspend fun ApplicationCall.respondAudio(
    service: SubsonicService,
    transcoder: FfmpegTranscoder,
    download: Boolean,
) {
    val params = subsonicParams()
    val id = params["id"]?.trim()?.takeIf { it.isNotEmpty() }
        ?: throw SubsonicApiException(10, "Required parameter 'id' is missing")
    val source = service.resolveStream(id)
    try {
        deliverAudio(source, service.fileLockManager, transcoder, params, download)
    } catch (error: ApiException) {
        throw SubsonicApiException(if (error.status == HttpStatusCode.BadRequest) 10 else 0, error.message)
    }
}
