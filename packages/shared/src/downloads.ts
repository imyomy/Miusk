import type { TrackResponse } from './library'

export type DownloadCopyStatus =
  | 'QUEUED'
  | 'DOWNLOADING'
  | 'UNVERIFIED'
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'REMOVED'

export type DownloadSourceStatus =
  | 'AVAILABLE'
  | 'SOURCE_CHANGED'
  | 'SOURCE_MISSING'
  | 'SOURCE_REMOVED'

export type DownloadDeliveryMode = 'original' | 'transcoded'
export type DownloadOutputFormat = 'raw' | 'mp3' | 'opus'
/**
 * Result of applying one item in a sync batch:
 * - `APPLIED`: the copy was created or replaced by a newer version.
 * - `UNCHANGED`: same version and identical content, applied idempotently.
 * - `STALE_IGNORED`: the item's version is older than the stored copy and was ignored.
 */
export type DownloadSyncOutcome = 'APPLIED' | 'UNCHANGED' | 'STALE_IGNORED'

/**
 * A device's reported copy of one track.
 *
 * `clientUpdatedAt` is the copy version scoped to the same user + device + track. It must
 * strictly increase across accepted updates. During sync, an older version is ignored as
 * `STALE_IGNORED`; an equal version with identical content is idempotent (`UNCHANGED`);
 * an equal version with different content rejects the entire sync batch with HTTP 409
 * `DOWNLOAD_VERSION_CONFLICT`. On DELETE, passing an older `clientUpdatedAt` leaves the
 * newer copy untouched and returns the current copy.
 */
export interface DownloadCopyUpsertItem {
  trackId: string
  status: DownloadCopyStatus
  delivery?: DownloadDeliveryMode | null
  outputFormat?: DownloadOutputFormat | null
  bitrateKbps?: number | null
  fileSize?: number | null
  sourceEtag?: string | null
  verifiedSha256?: string | null
  verifiedAt?: number | null
  lastError?: string | null
  clientUpdatedAt: number
}

export interface DownloadSyncRequest {
  expectedUserId?: string | null
  items: DownloadCopyUpsertItem[]
}

/**
 * Current server-side copy of one track on one device. `clientUpdatedAt` is the latest
 * accepted client version; DELETE with an older `clientUpdatedAt` returns this current copy
 * without modifying it.
 */
export interface DownloadCopyResponse {
  sequence: number
  userId: string
  deviceId: string
  trackId: string
  status: DownloadCopyStatus
  available: boolean
  sourceStatus: DownloadSourceStatus
  delivery?: DownloadDeliveryMode | null
  outputFormat?: DownloadOutputFormat | null
  bitrateKbps?: number | null
  fileSize?: number | null
  sourceEtag?: string | null
  verifiedSha256?: string | null
  verifiedAt?: number | null
  lastError?: string | null
  clientUpdatedAt: number
  updatedAt: number
  track: TrackResponse | null
}

export interface DownloadSyncItemResult {
  trackId: string
  outcome: DownloadSyncOutcome
  copy: DownloadCopyResponse
}

export interface DownloadSyncResponse {
  deviceId: string
  items: DownloadSyncItemResult[]
}

export interface DownloadCopyPageResponse {
  items: DownloadCopyResponse[]
  total: number
  limit: number
  offset: number
}

/**
 * Incremental change feed ordered by `sequence`. Includes copy updates as well as source
 * changes (for example `sourceStatus` transitions such as `SOURCE_CHANGED`, `SOURCE_MISSING`
 * or `SOURCE_REMOVED`) and deletions marked `REMOVED`.
 */
export interface DownloadChangesPageResponse {
  items: DownloadCopyResponse[]
  nextAfter: number
  hasMore: boolean
}

export interface DownloadDeviceSummaryResponse {
  deviceId: string
  lastUserAgent?: string | null
  verifiedCount: number
  pendingCount: number
  failedCount: number
  sourceInvalidCount: number
  totalFileSizeBytes: number
  lastUpdatedAt: number
}

export interface DownloadDeviceListResponse {
  devices: DownloadDeviceSummaryResponse[]
}
