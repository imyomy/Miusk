package page.yomy.downloads

import kotlinx.serialization.Serializable
import page.yomy.library.TrackResponse

@Serializable
enum class DownloadCopyStatus { QUEUED, DOWNLOADING, UNVERIFIED, VERIFIED, VERIFICATION_FAILED, REMOVED }

@Serializable
enum class DownloadSourceStatus { AVAILABLE, SOURCE_CHANGED, SOURCE_MISSING, SOURCE_REMOVED }

@Serializable
enum class DownloadSyncOutcome { APPLIED, UNCHANGED, STALE_IGNORED }

@Serializable
data class DownloadCopyUpsertItem(
    val trackId: String,
    val status: DownloadCopyStatus,
    val delivery: String? = null,
    val outputFormat: String? = null,
    val bitrateKbps: Int? = null,
    val fileSize: Long? = null,
    val sourceEtag: String? = null,
    val verifiedSha256: String? = null,
    val verifiedAt: Long? = null,
    val lastError: String? = null,
    val clientUpdatedAt: Long,
)

@Serializable
data class DownloadSyncRequest(
    val expectedUserId: String? = null,
    val items: List<DownloadCopyUpsertItem>,
)

@Serializable
data class DownloadCopyResponse(
    val sequence: Long,
    val userId: String,
    val deviceId: String,
    val trackId: String,
    val status: DownloadCopyStatus,
    val available: Boolean,
    val sourceStatus: DownloadSourceStatus,
    val delivery: String? = null,
    val outputFormat: String? = null,
    val bitrateKbps: Int? = null,
    val fileSize: Long? = null,
    val sourceEtag: String? = null,
    val verifiedSha256: String? = null,
    val verifiedAt: Long? = null,
    val lastError: String? = null,
    val clientUpdatedAt: Long,
    val updatedAt: Long,
    val track: TrackResponse? = null,
)

@Serializable
data class DownloadSyncItemResult(
    val trackId: String,
    val outcome: DownloadSyncOutcome,
    val copy: DownloadCopyResponse,
)

@Serializable
data class DownloadSyncResponse(
    val deviceId: String,
    val items: List<DownloadSyncItemResult>,
)

@Serializable
data class DownloadCopyPageResponse(
    val items: List<DownloadCopyResponse>,
    val total: Long,
    val limit: Int,
    val offset: Long,
)

@Serializable
data class DownloadChangesPageResponse(
    val items: List<DownloadCopyResponse>,
    val nextAfter: Long,
    val hasMore: Boolean,
)

@Serializable
data class DownloadDeviceSummaryResponse(
    val deviceId: String,
    val lastUserAgent: String? = null,
    val verifiedCount: Long,
    val pendingCount: Long,
    val failedCount: Long,
    val sourceInvalidCount: Long,
    val totalFileSizeBytes: Long,
    val lastUpdatedAt: Long,
)

@Serializable
data class DownloadDeviceListResponse(
    val devices: List<DownloadDeviceSummaryResponse>,
)
