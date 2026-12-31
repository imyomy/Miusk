package page.yomy.subsonic

import page.yomy.auth.subsonicParams
import page.yomy.common.ApiException
import page.yomy.media.FfmpegTranscoder
import page.yomy.media.deliverAudio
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
