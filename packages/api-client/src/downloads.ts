import type {
  DownloadChangesPageResponse,
  DownloadCopyPageResponse,
  DownloadCopyResponse,
  DownloadCopyStatus,
  DownloadDeviceListResponse,
  DownloadDeviceSummaryResponse,
  DownloadSyncRequest,
  DownloadSyncResponse,
} from '@miusk/shared'
import { buildQuery } from './query'
import { getJson, sendJson, type MiuskTransport, type RequestOptions } from './transport'

export interface ListDownloadsParams {
  deviceId?: string
  status?: DownloadCopyStatus
  libraryId?: string
  trackId?: string
  includeRemoved?: boolean
  limit?: number
  offset?: number
}

export interface ListDownloadChangesParams {
  after?: number
  limit?: number
  deviceId?: string
}

export interface RemoveDownloadParams {
  clientUpdatedAt?: number
}

export function listDownloads(
  transport: MiuskTransport,
  params: ListDownloadsParams = {},
  options?: RequestOptions,
): Promise<DownloadCopyPageResponse> {
  const query = buildQuery({
    deviceId: params.deviceId,
    status: params.status,
    libraryId: params.libraryId,
    trackId: params.trackId,
    includeRemoved: params.includeRemoved,
    limit: params.limit,
    offset: params.offset,
  })
  return getJson<DownloadCopyPageResponse>(transport, `/api/v1/downloads${query}`, options)
}

export async function listDownloadDevices(
  transport: MiuskTransport,
  options?: RequestOptions,
): Promise<DownloadDeviceSummaryResponse[]> {
  const response = await getJson<DownloadDeviceListResponse>(
    transport,
    '/api/v1/downloads/devices',
    options,
  )
  return response.devices
}

export function listDownloadChanges(
  transport: MiuskTransport,
  params: ListDownloadChangesParams = {},
  options?: RequestOptions,
): Promise<DownloadChangesPageResponse> {
  const query = buildQuery({
    after: params.after,
    limit: params.limit,
    deviceId: params.deviceId,
  })
  return getJson<DownloadChangesPageResponse>(
    transport,
    `/api/v1/downloads/changes${query}`,
    options,
  )
}

export function syncDownloads(
  transport: MiuskTransport,
  request: DownloadSyncRequest,
  options?: RequestOptions,
): Promise<DownloadSyncResponse> {
  return sendJson<DownloadSyncResponse>(
    transport,
    'POST',
    '/api/v1/downloads/sync',
    request,
    options,
  )
}

export function removeDownload(
  transport: MiuskTransport,
  trackId: string,
  params: RemoveDownloadParams = {},
  options?: RequestOptions,
): Promise<DownloadCopyResponse> {
  const query = buildQuery({ clientUpdatedAt: params.clientUpdatedAt })
  return sendJson<DownloadCopyResponse>(
    transport,
    'DELETE',
    `/api/v1/downloads/${encodeURIComponent(trackId)}${query}`,
    undefined,
    options,
  )
}

export function createDownloadsApi(transport: MiuskTransport) {
  return {
    listDownloads: (params?: ListDownloadsParams, options?: RequestOptions) =>
      listDownloads(transport, params, options),
    listDownloadDevices: (options?: RequestOptions) =>
      listDownloadDevices(transport, options),
    listDownloadChanges: (params?: ListDownloadChangesParams, options?: RequestOptions) =>
      listDownloadChanges(transport, params, options),
    syncDownloads: (request: DownloadSyncRequest, options?: RequestOptions) =>
      syncDownloads(transport, request, options),
    removeDownload: (trackId: string, params?: RemoveDownloadParams, options?: RequestOptions) =>
      removeDownload(transport, trackId, params, options),
  }
}

export type DownloadsApi = ReturnType<typeof createDownloadsApi>
