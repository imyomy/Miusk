package page.yomy.downloads

import page.yomy.auth.UserPrincipal
import page.yomy.common.ForbiddenException
import page.yomy.common.ValidationException

private const val MAX_TIME_MS = 253402300799999L
private val sha256 = Regex("[0-9a-f]{64}")

class DownloadsService(private val repository: ExposedDownloadsRepository) {
    suspend fun list(
        userId: String, deviceId: String?, status: DownloadCopyStatus?, libraryId: String?,
        trackId: String?, includeRemoved: Boolean, limit: Int, offset: Long,
    ) = repository.list(userId, deviceId, status, libraryId, trackId, includeRemoved, limit, offset)

    suspend fun devices(userId: String) = repository.devices(userId)

    suspend fun changes(userId: String, deviceId: String?, after: Long, limit: Int) =
        repository.changes(userId, deviceId, after, limit)

    suspend fun sync(principal: UserPrincipal, request: DownloadSyncRequest): DownloadSyncResponse {
        val deviceId = principal.requireDevice()
        if (request.expectedUserId != null && request.expectedUserId != principal.userId) {
            throw ForbiddenException("Download sync belongs to a different account")
        }
        if (request.items.size !in 1..200) throw ValidationException("Expected 1 to 200 download items")
        val seen = mutableSetOf<String>()
        val items = request.items.map {
            if (!seen.add(it.trackId)) throw ValidationException("Duplicate trackId in sync batch")
            it.normalized()
        }
        return repository.syncBatch(principal.userId, deviceId, items)
    }

    suspend fun remove(principal: UserPrincipal, trackId: String, clientUpdatedAt: Long?): DownloadCopyResponse {
        val deviceId = principal.requireDevice()
        validateTrackId(trackId)
        if (clientUpdatedAt != null && clientUpdatedAt !in 1..MAX_TIME_MS) throw ValidationException("Invalid clientUpdatedAt")
        return repository.remove(principal.userId, deviceId, trackId, clientUpdatedAt)
    }
}

private fun UserPrincipal.requireDevice() = deviceId
    ?: throw ValidationException("A session deviceId is required to manage device downloads", "DEVICE_ID_REQUIRED")

private fun validateTrackId(id: String) {
    if (id.isBlank() || id.length > 36) throw ValidationException("Invalid trackId")
}

private fun DownloadCopyUpsertItem.normalized(): DownloadCopyUpsertItem {
    validateTrackId(trackId)
    if (clientUpdatedAt !in 1..MAX_TIME_MS) throw ValidationException("Invalid clientUpdatedAt")
    if (delivery != null && delivery != "original" && delivery != "transcoded") throw ValidationException("Invalid delivery")
    if (outputFormat != null && outputFormat !in listOf("raw", "mp3", "opus")) throw ValidationException("Invalid outputFormat")
    if (bitrateKbps != null && bitrateKbps !in 1..10000) throw ValidationException("Invalid bitrateKbps")
    if (fileSize != null && fileSize < 0) throw ValidationException("Invalid fileSize")
    if (sourceEtag != null && sourceEtag.length > 128) throw ValidationException("Invalid sourceEtag")
    if (lastError != null && lastError.length > 255) throw ValidationException("Invalid lastError")
    if (status != DownloadCopyStatus.VERIFIED) return copy(verifiedSha256 = null, verifiedAt = null)
    if (verifiedSha256 == null || !sha256.matches(verifiedSha256)) throw ValidationException("Invalid verifiedSha256")
    if (verifiedAt != null && verifiedAt !in 1..MAX_TIME_MS) throw ValidationException("Invalid verifiedAt")
    return copy(verifiedAt = verifiedAt ?: clientUpdatedAt, lastError = null)
}
