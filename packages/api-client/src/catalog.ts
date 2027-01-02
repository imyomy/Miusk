import type {
  AlbumDetailResponse,
  AlbumPageResponse,
  ArtistDetailResponse,
  ArtistPageResponse,
  GenreListResponse,
  GenreResponse,
  LyricsListResponse,
  SearchEntityType,
  SearchResponse,
  TrackDetailResponse,
  TrackPageResponse,
} from '@miusk/shared'
import { buildQuery } from './query'
import { getJson, type MiuskTransport, type RequestOptions } from './transport'

export type AlbumSort = 'title' | 'year' | 'artist' | 'recent' | 'tracks' | 'random'
export type ArtistSort = 'name' | 'tracks' | 'albums' | 'recent'
export type TrackSort =
  | 'title'
  | 'artist'
  | 'year'
  | 'duration'
  | 'recent'
  | 'tracknumber'
  | 'bitrate'
  | 'random'
export type SortOrder = 'asc' | 'desc'

export interface QueryAlbumsParams {
  artistId?: string
  genreId?: string
  libraryId?: string
  year?: number
  fromYear?: number
  toYear?: number
  sort?: AlbumSort
  order?: SortOrder
  limit?: number
  offset?: number
}

export interface QueryArtistsParams {
  libraryId?: string
  sort?: ArtistSort
  order?: SortOrder
  limit?: number
  offset?: number
}

export interface QueryTracksParams {
  libraryId?: string
  albumId?: string
  artistId?: string
  genreId?: string
  q?: string
  includeMissing?: boolean
  fromYear?: number
  toYear?: number
  sort?: TrackSort
  order?: SortOrder
  limit?: number
  offset?: number
}

export interface SearchCatalogParams {
  q: string
  type?: SearchEntityType
  offset?: number
  limit?: number
}

export function queryAlbums(
  transport: MiuskTransport,
  params: QueryAlbumsParams = {},
  options?: RequestOptions,
): Promise<AlbumPageResponse> {
  const query = buildQuery({
    artistId: params.artistId,
    genreId: params.genreId,
    libraryId: params.libraryId,
    year: params.year,
    fromYear: params.fromYear,
    toYear: params.toYear,
    sort: params.sort,
    order: params.order,
    limit: params.limit,
    offset: params.offset,
  })
  return getJson<AlbumPageResponse>(transport, `/api/v1/albums${query}`, options)
}

export function getAlbumDetail(
  transport: MiuskTransport,
  id: string,
  options?: RequestOptions,
): Promise<AlbumDetailResponse> {
  return getJson<AlbumDetailResponse>(
    transport,
    `/api/v1/albums/${encodeURIComponent(id)}`,
    options,
  )
}

export function queryArtists(
  transport: MiuskTransport,
  params: QueryArtistsParams = {},
  options?: RequestOptions,
): Promise<ArtistPageResponse> {
  const query = buildQuery({
    libraryId: params.libraryId,
    sort: params.sort,
    order: params.order,
    limit: params.limit,
    offset: params.offset,
  })
  return getJson<ArtistPageResponse>(transport, `/api/v1/artists${query}`, options)
}

export function getArtistDetail(
  transport: MiuskTransport,
  id: string,
  options?: RequestOptions,
): Promise<ArtistDetailResponse> {
  return getJson<ArtistDetailResponse>(
    transport,
    `/api/v1/artists/${encodeURIComponent(id)}`,
    options,
  )
}

export function queryTracks(
  transport: MiuskTransport,
  params: QueryTracksParams = {},
  options?: RequestOptions,
): Promise<TrackPageResponse> {
  const query = buildQuery({
    libraryId: params.libraryId,
    albumId: params.albumId,
    artistId: params.artistId,
    genreId: params.genreId,
    q: params.q?.trim(),
    includeMissing: params.includeMissing,
    fromYear: params.fromYear,
    toYear: params.toYear,
    sort: params.sort,
    order: params.order,
    limit: params.limit,
    offset: params.offset,
  })
  return getJson<TrackPageResponse>(transport, `/api/v1/tracks${query}`, options)
}

export function getTrackDetail(
  transport: MiuskTransport,
  id: string,
  options?: RequestOptions,
): Promise<TrackDetailResponse> {
  return getJson<TrackDetailResponse>(
    transport,
    `/api/v1/tracks/${encodeURIComponent(id)}`,
    options,
  )
}

export function getTrackLyrics(
  transport: MiuskTransport,
  id: string,
  options?: RequestOptions,
): Promise<LyricsListResponse> {
  return getJson<LyricsListResponse>(
    transport,
    `/api/v1/tracks/${encodeURIComponent(id)}/lyrics`,
    options,
  )
}

export async function listGenres(
  transport: MiuskTransport,
  options?: RequestOptions,
): Promise<GenreResponse[]> {
  const response = await getJson<GenreListResponse>(transport, '/api/v1/genres', options)
  return response.genres
}

export function searchCatalog(
  transport: MiuskTransport,
  params: SearchCatalogParams,
  options?: RequestOptions,
): Promise<SearchResponse> {
  const query = buildQuery(
    {
      q: params.q.trim(),
      type: params.type,
      offset: params.offset,
      limit: params.limit,
    },
    { keepEmpty: true },
  )
  return getJson<SearchResponse>(transport, `/api/v1/search${query}`, options)
}

export function createCatalogApi(transport: MiuskTransport) {
  return {
    queryAlbums: (params?: QueryAlbumsParams, options?: RequestOptions) =>
      queryAlbums(transport, params, options),
    getAlbumDetail: (id: string, options?: RequestOptions) =>
      getAlbumDetail(transport, id, options),
    queryArtists: (params?: QueryArtistsParams, options?: RequestOptions) =>
      queryArtists(transport, params, options),
    getArtistDetail: (id: string, options?: RequestOptions) =>
      getArtistDetail(transport, id, options),
    queryTracks: (params?: QueryTracksParams, options?: RequestOptions) =>
      queryTracks(transport, params, options),
    getTrackDetail: (id: string, options?: RequestOptions) =>
      getTrackDetail(transport, id, options),
    getTrackLyrics: (id: string, options?: RequestOptions) =>
      getTrackLyrics(transport, id, options),
    listGenres: (options?: RequestOptions) =>
      listGenres(transport, options),
    searchCatalog: (params: SearchCatalogParams, options?: RequestOptions) =>
      searchCatalog(transport, params, options),
  }
}

export type CatalogApi = ReturnType<typeof createCatalogApi>
