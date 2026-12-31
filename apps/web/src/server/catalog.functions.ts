import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type {
  AlbumDetailResponse,
  EntityProfile,
  AlbumPageResponse,
  ArtistAvatarCover,
  ArtistDetailResponse,
  ArtistPageResponse,
  ArtistResponse,
  GenreResponse,
  LyricsListResponse,
  MetadataBatchRequest,
  MetadataBatchResponse,
  SearchResponse,
  TrackDetailResponse,
  TrackMedia,
  WritebackField,
  WritebackRequest,
  WritebackResult,
  TrackPageResponse,
  TrackSelectionPageResponse,
  TrackSelectionResponse,
} from '@miusk/shared'
import {
  createMetadataApi,
  getAlbumDetail,
  getArtistDetail,
  getTrackDetail,
  getTrackLyrics,
  listGenres,
  queryAlbums,
  queryArtists,
  queryTracks,
  searchCatalog,
} from '@miusk/api-client'
import { runAuthed } from './authed-ktor'
import type { ApiResult } from './authed-ktor'
import { webApiTransport } from './api-transport'

const metadataApi = createMetadataApi(webApiTransport)

const idSchema = z.object({
  id: z.string().min(1),
})

const queryAlbumsSchema = z
  .object({
    artistId: z.string().min(1).optional(),
    genreId: z.string().min(1).optional(),
    year: z.number().int().min(1).max(9999).optional(),
    sort: z.enum(['title', 'year', 'artist', 'recent', 'tracks', 'random']).optional(),
    order: z.enum(['asc', 'desc']).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .optional()

const queryArtistsSchema = z
  .object({
    sort: z.enum(['name', 'tracks', 'albums', 'recent']).optional(),
    order: z.enum(['asc', 'desc']).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .optional()

const queryTracksSchema = z
  .object({
    libraryId: z.string().min(1).optional(),
    albumId: z.string().min(1).optional(),
    artistId: z.string().min(1).optional(),
    genreId: z.string().min(1).optional(),
    q: z.string().optional(),
    includeMissing: z.boolean().optional(),
    sort: z
      .enum([
        'title',
        'artist',
        'year',
        'duration',
        'recent',
        'tracknumber',
        'bitrate',
        'random',
      ])
      .optional(),
    order: z.enum(['asc', 'desc']).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .optional()

const searchCatalogSchema = z.object({
  offset: z.number().int().min(0).optional(),
  q: z.string(),
  type: z.enum(['TRACK', 'ALBUM', 'ARTIST']).optional(),
  limit: z.number().int().min(1).max(100).optional(),
})

export const queryAlbumsFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => queryAlbumsSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<AlbumPageResponse>> =>
    runAuthed(() => queryAlbums(webApiTransport, data)),
  )

export const getAlbumDetailFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<AlbumDetailResponse>> =>
    runAuthed(() => getAlbumDetail(webApiTransport, data.id)),
  )

export const queryArtistsFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => queryArtistsSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ArtistPageResponse>> =>
    runAuthed(() => queryArtists(webApiTransport, data)),
  )

export const getArtistDetailFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ArtistDetailResponse>> =>
    runAuthed(() => getArtistDetail(webApiTransport, data.id)),
  )

export const queryTracksFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => queryTracksSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<TrackPageResponse>> =>
    runAuthed(() => queryTracks(webApiTransport, data)),
  )

export const getTrackDetailFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<TrackDetailResponse>> =>
    runAuthed(() => getTrackDetail(webApiTransport, data.id)),
  )

export const getTrackLyricsFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<LyricsListResponse>> =>
    runAuthed(() => getTrackLyrics(webApiTransport, data.id)),
  )

export const listGenresFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<GenreResponse[]>> =>
    runAuthed(() => listGenres(webApiTransport)),
)

export const searchCatalogFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => searchCatalogSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<SearchResponse>> =>
    runAuthed(() => searchCatalog(webApiTransport, data)),
  )

const trackSelectionSchema = z.object({
  libraryId: z.string().min(1).optional(),
  albumId: z.string().min(1).optional(),
  artistId: z.string().min(1).optional(),
  genreId: z.string().min(1).optional(),
  q: z.string().optional(),
  includeMissing: z.boolean().optional(),
  excludeIds: z.array(z.string().min(1)).optional(),
})

export const createTrackSelectionFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => trackSelectionSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<TrackSelectionResponse>> =>
    runAuthed(() => metadataApi.createTrackSelection(data)),
  )

export const loadTrackSelectionPageFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z
      .object({
        selectionId: z.string().min(1),
        offset: z.number().int().min(0),
        limit: z.number().int().min(1).max(500),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<TrackSelectionPageResponse>> =>
    runAuthed(() => metadataApi.loadTrackSelectionPage(data)),
  )

const metadataPatchSchema = z.object({
  targetAlbumId: z.string().optional(),
  revision: z.number().int(),
  changes: z.record(z.string(), z.union([z.string(), z.number().int(), z.array(z.string())])),
  clear: z.array(z.string()),
  lock: z.array(z.string()),
  unlock: z.array(z.string()),
  restore: z.array(z.string()),
})

export const loadTagBatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z.object({ ids: z.array(z.string()).min(1).max(500) }).parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<MetadataBatchResponse>> =>
    runAuthed(() => metadataApi.loadTagBatch(data)),
  )

export const saveTagBatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z
      .object({
        patches: z.record(z.string(), metadataPatchSchema),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<MetadataBatchResponse>> =>
    runAuthed(() => {
      const payload: MetadataBatchRequest = {
        patches: data.patches as MetadataBatchRequest['patches'],
      }
      return metadataApi.saveTagBatch(payload)
    }),
  )

const profileSchema = idSchema.extend({ kind: z.enum(['albums', 'artists']) })

export const loadProfileFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => profileSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<EntityProfile>> =>
    runAuthed(() => metadataApi.loadProfile(data.kind, data.id)),
  )

export const saveProfileFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => profileSchema.extend({
    revision: z.number().int(), preview: z.string().length(64),
    changes: z.record(z.string(), z.string().max(16384)), restore: z.array(z.string()),
  }).parse(input))
  .handler(async ({ data: { id, kind, ...body } }): Promise<ApiResult<EntityProfile>> =>
    runAuthed(() => metadataApi.saveProfile(kind, id, body)),
  )

export const loadMediaFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<TrackMedia>> =>
    runAuthed(() => metadataApi.loadMedia(data.id)),
  )

export const saveCoverFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.extend({
    revision: z.number().int(),
    albumRevisions: z.record(z.string(), z.number()).optional(),
    image: z.string().max(11184812).optional(),
    remove: z.boolean(),
    useCurrent: z.boolean(),
  }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<TrackMedia>> =>
    runAuthed(() => metadataApi.saveCover(id, body)),
  )

export const listArtistAvatarCoversFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ArtistAvatarCover[]>> =>
    runAuthed(() => metadataApi.listArtistAvatarCovers(data.id)),
  )

export const saveArtistAvatarFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.extend({
    image: z.string().max(11184812).optional(),
    artworkId: z.string().min(1).max(36).optional(),
    reset: z.boolean().optional(),
  }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<ArtistResponse>> =>
    runAuthed(() => metadataApi.saveArtistAvatar(id, body)),
  )

export const saveLyricsFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.extend({
    revision: z.number().int(), content: z.string().max(1048576), restore: z.boolean().optional(),
  }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<TrackMedia>> =>
    runAuthed(() => metadataApi.saveLyrics(id, body)),
  )

export const writeTagsFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.extend({
    revision: z.number().int(),
    fields: z.array(z.string()).min(1).max(20),
  }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<WritebackResult>> =>
    runAuthed(() => {
      const payload: WritebackRequest = {
        revision: body.revision,
        fields: body.fields as WritebackField[],
      }
      return metadataApi.writeTags(id, payload)
    }),
  )
