import type {
  ArtistSplitConfig,
  CreateLibraryRequest,
  LibraryListResponse,
  LibraryResponse,
  LibraryStatsResponse,
  MessageResponse,
  ScanJobDetailResponse,
  ScanJobListResponse,
  ScanJobResponse,
  TrackPageResponse,
  TriggerScanRequest,
  UpdateLibraryRequest,
} from '@miusk/shared'
import { buildQuery } from './query'
import {
  getJson,
  sendJson,
  type MiuskTransport,
  type RequestOptions,
} from './transport'

export interface ListRecentTracksParams {
  limit?: number
}

export interface ListScanJobsParams {
  libraryId?: string
  limit?: number
}

export function createLibraryApi(transport: MiuskTransport) {
  const libraryPath = (id: string) => `/api/v1/libraries/${encodeURIComponent(id)}`

  return {
    getLibraryStats(options?: RequestOptions): Promise<LibraryStatsResponse> {
      return getJson<LibraryStatsResponse>(transport, '/api/v1/library/stats', options)
    },

    async listLibraries(options?: RequestOptions): Promise<LibraryResponse[]> {
      const response = await getJson<LibraryListResponse>(
        transport,
        '/api/v1/libraries',
        options,
      )
      return response.libraries
    },

    listRecentTracks(
      params: ListRecentTracksParams = {},
      options?: RequestOptions,
    ): Promise<TrackPageResponse> {
      const query = buildQuery({
        sort: 'recent',
        order: 'desc',
        limit: params.limit ?? 8,
      })
      return getJson<TrackPageResponse>(transport, `/api/v1/tracks${query}`, options)
    },

    createLibrary(
      request: CreateLibraryRequest,
      options?: RequestOptions,
    ): Promise<LibraryResponse> {
      return sendJson<LibraryResponse>(
        transport,
        'POST',
        '/api/v1/libraries',
        request,
        options,
      )
    },

    updateLibrary(
      id: string,
      request: UpdateLibraryRequest,
      options?: RequestOptions,
    ): Promise<LibraryResponse> {
      return sendJson<LibraryResponse>(
        transport,
        'PATCH',
        libraryPath(id),
        request,
        options,
      )
    },

    deleteLibrary(id: string, options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'DELETE',
        libraryPath(id),
        undefined,
        options,
      )
    },

    triggerScan(
      libraryId: string,
      request: TriggerScanRequest,
      options?: RequestOptions,
    ): Promise<ScanJobResponse> {
      return sendJson<ScanJobResponse>(
        transport,
        'POST',
        `${libraryPath(libraryId)}/scan`,
        request,
        options,
      )
    },

    cancelScan(libraryId: string, options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'POST',
        `${libraryPath(libraryId)}/scan/cancel`,
        undefined,
        options,
      )
    },

    listScanJobs(
      params: ListScanJobsParams = {},
      options?: RequestOptions,
    ): Promise<ScanJobListResponse> {
      const query = buildQuery({
        libraryId: params.libraryId,
        limit: params.limit,
      })
      return getJson<ScanJobListResponse>(
        transport,
        `/api/v1/libraries/scans${query}`,
        options,
      )
    },

    getScanJobDetail(
      jobId: string,
      options?: RequestOptions,
    ): Promise<ScanJobDetailResponse> {
      return getJson<ScanJobDetailResponse>(
        transport,
        `/api/v1/libraries/scans/${encodeURIComponent(jobId)}?includeIssues=true&issuesLimit=200`,
        options,
      )
    },

    getArtistSplitConfig(options?: RequestOptions): Promise<ArtistSplitConfig> {
      return getJson<ArtistSplitConfig>(
        transport,
        '/api/v1/libraries/settings/artist-split',
        options,
      )
    },

    updateArtistSplitConfig(
      config: ArtistSplitConfig,
      options?: RequestOptions,
    ): Promise<ArtistSplitConfig> {
      return sendJson<ArtistSplitConfig>(
        transport,
        'PUT',
        '/api/v1/libraries/settings/artist-split',
        config,
        options,
      )
    },

    rebuildSearchIndex(options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'POST',
        '/api/v1/library/search/rebuild',
        undefined,
        options,
      )
    },
  }
}

export type LibraryApi = ReturnType<typeof createLibraryApi>
