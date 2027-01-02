import type {
  CreatePlaylistRequest,
  FavoriteEntityType,
  FavoritesResponse,
  ListeningReportGranularity,
  ListeningReportResponse,
  PlayHistoryPage,
  MessageResponse,
  PlayBatchRequest,
  PlayBatchResponse,
  PlayedAlbumPageResponse,
  PlayedTrackPageResponse,
  PlaylistDetailResponse,
  PlaylistListResponse,
  PlaylistResponse,
  ScrobbleRequest,
  UpdatePlaylistRequest,
} from '@miusk/shared'
import { buildQuery } from './query'
import { getJson, sendJson, type MiuskTransport, type RequestOptions } from './transport'

export interface FavoriteTarget {
  entityType: FavoriteEntityType
  entityId: string
}

export interface PlayHistoryQueryParams {
  after?: number
  limit?: number
}

export interface ListeningReportQueryParams {
  granularity: ListeningReportGranularity
  period: string
  limit?: number
}

export interface PlayStatsQueryParams {
  limit?: number
  offset?: number
  libraryId?: string
}

function favoritePath(target: FavoriteTarget): string {
  return `/api/v1/favorites/${encodeURIComponent(target.entityType)}/${encodeURIComponent(target.entityId)}`
}

function playlistPath(id: string): string {
  return `/api/v1/playlists/${encodeURIComponent(id)}`
}

function listPlayStats<T>(
  transport: MiuskTransport,
  path: string,
  params: PlayStatsQueryParams = {},
  options?: RequestOptions,
): Promise<T> {
  const query = buildQuery({
    limit: params.limit,
    offset: params.offset,
    libraryId: params.libraryId,
  })
  return getJson<T>(transport, `${path}${query}`, options)
}

export function getFavorites(
  transport: MiuskTransport,
  options?: RequestOptions,
): Promise<FavoritesResponse> {
  return getJson<FavoritesResponse>(transport, '/api/v1/favorites', options)
}

export function starEntity(
  transport: MiuskTransport,
  target: FavoriteTarget,
  options?: RequestOptions,
): Promise<MessageResponse> {
  return sendJson<MessageResponse>(transport, 'POST', favoritePath(target), undefined, options)
}

export function unstarEntity(
  transport: MiuskTransport,
  target: FavoriteTarget,
  options?: RequestOptions,
): Promise<MessageResponse> {
  return sendJson<MessageResponse>(transport, 'DELETE', favoritePath(target), undefined, options)
}

export function submitPlayBatch(
  transport: MiuskTransport,
  request: PlayBatchRequest,
  options?: RequestOptions,
): Promise<PlayBatchResponse> {
  return sendJson<PlayBatchResponse>(transport, 'POST', '/api/v1/plays/history', request, options)
}

export function scrobble(
  transport: MiuskTransport,
  request: ScrobbleRequest,
  options?: RequestOptions,
): Promise<MessageResponse> {
  return sendJson<MessageResponse>(transport, 'POST', '/api/v1/scrobble', request, options)
}

export function listPlayHistory(
  transport: MiuskTransport,
  params: PlayHistoryQueryParams = {},
  options?: RequestOptions,
): Promise<PlayHistoryPage> {
  const query = buildQuery({ after: params.after, limit: params.limit })
  return getJson<PlayHistoryPage>(transport, `/api/v1/plays/history${query}`, options)
}

export function getListeningReport(
  transport: MiuskTransport,
  params: ListeningReportQueryParams,
  options?: RequestOptions,
): Promise<ListeningReportResponse> {
  const query = buildQuery({ granularity: params.granularity, period: params.period, limit: params.limit })
  return getJson<ListeningReportResponse>(transport, `/api/v1/plays/reports${query}`, options)
}

export function listRecentPlayedTracks(
  transport: MiuskTransport,
  params: PlayStatsQueryParams = {},
  options?: RequestOptions,
): Promise<PlayedTrackPageResponse> {
  return listPlayStats(transport, '/api/v1/plays/recent/tracks', params, options)
}

export function listRecentPlayedAlbums(
  transport: MiuskTransport,
  params: PlayStatsQueryParams = {},
  options?: RequestOptions,
): Promise<PlayedAlbumPageResponse> {
  return listPlayStats(transport, '/api/v1/plays/recent/albums', params, options)
}

export function listFrequentPlayedTracks(
  transport: MiuskTransport,
  params: PlayStatsQueryParams = {},
  options?: RequestOptions,
): Promise<PlayedTrackPageResponse> {
  return listPlayStats(transport, '/api/v1/plays/frequent/tracks', params, options)
}

export function listFrequentPlayedAlbums(
  transport: MiuskTransport,
  params: PlayStatsQueryParams = {},
  options?: RequestOptions,
): Promise<PlayedAlbumPageResponse> {
  return listPlayStats(transport, '/api/v1/plays/frequent/albums', params, options)
}

export async function listPlaylists(
  transport: MiuskTransport,
  options?: RequestOptions,
): Promise<PlaylistResponse[]> {
  const response = await getJson<PlaylistListResponse>(transport, '/api/v1/playlists', options)
  return response.playlists
}

export function createPlaylist(
  transport: MiuskTransport,
  request: CreatePlaylistRequest,
  options?: RequestOptions,
): Promise<PlaylistDetailResponse> {
  return sendJson<PlaylistDetailResponse>(transport, 'POST', '/api/v1/playlists', request, options)
}

export function getPlaylistDetail(
  transport: MiuskTransport,
  id: string,
  options?: RequestOptions,
): Promise<PlaylistDetailResponse> {
  return getJson<PlaylistDetailResponse>(transport, playlistPath(id), options)
}

export function updatePlaylist(
  transport: MiuskTransport,
  id: string,
  request: UpdatePlaylistRequest,
  options?: RequestOptions,
): Promise<PlaylistDetailResponse> {
  return sendJson<PlaylistDetailResponse>(transport, 'PATCH', playlistPath(id), request, options)
}

export function deletePlaylist(
  transport: MiuskTransport,
  id: string,
  options?: RequestOptions,
): Promise<MessageResponse> {
  return sendJson<MessageResponse>(transport, 'DELETE', playlistPath(id), undefined, options)
}

export function createCollectionApi(transport: MiuskTransport) {
  return {
    getFavorites: (options?: RequestOptions) => getFavorites(transport, options),
    starEntity: (target: FavoriteTarget, options?: RequestOptions) =>
      starEntity(transport, target, options),
    unstarEntity: (target: FavoriteTarget, options?: RequestOptions) =>
      unstarEntity(transport, target, options),
    submitPlayBatch: (request: PlayBatchRequest, options?: RequestOptions) =>
      submitPlayBatch(transport, request, options),
    scrobble: (request: ScrobbleRequest, options?: RequestOptions) =>
      scrobble(transport, request, options),
    listPlayHistory: (params?: PlayHistoryQueryParams, options?: RequestOptions) =>
      listPlayHistory(transport, params, options),
    getListeningReport: (params: ListeningReportQueryParams, options?: RequestOptions) =>
      getListeningReport(transport, params, options),
    listRecentPlayedTracks: (params?: PlayStatsQueryParams, options?: RequestOptions) =>
      listRecentPlayedTracks(transport, params, options),
    listRecentPlayedAlbums: (params?: PlayStatsQueryParams, options?: RequestOptions) =>
      listRecentPlayedAlbums(transport, params, options),
    listFrequentPlayedTracks: (params?: PlayStatsQueryParams, options?: RequestOptions) =>
      listFrequentPlayedTracks(transport, params, options),
    listFrequentPlayedAlbums: (params?: PlayStatsQueryParams, options?: RequestOptions) =>
      listFrequentPlayedAlbums(transport, params, options),
    listPlaylists: (options?: RequestOptions) => listPlaylists(transport, options),
    createPlaylist: (request: CreatePlaylistRequest, options?: RequestOptions) =>
      createPlaylist(transport, request, options),
    getPlaylistDetail: (id: string, options?: RequestOptions) =>
      getPlaylistDetail(transport, id, options),
    updatePlaylist: (id: string, request: UpdatePlaylistRequest, options?: RequestOptions) =>
      updatePlaylist(transport, id, request, options),
    deletePlaylist: (id: string, options?: RequestOptions) =>
      deletePlaylist(transport, id, options),
  }
}

export type CollectionApi = ReturnType<typeof createCollectionApi>
