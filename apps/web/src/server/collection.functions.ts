import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type {
  CreatePlaylistRequest,
  FavoritesResponse,
  MessageResponse,
  PlayedAlbumPageResponse,
  PlayedTrackPageResponse,
  PlaylistDetailResponse,
  PlaylistResponse,
  PlayBatchRequest,
  PlayBatchResponse,
  UpdatePlaylistRequest,
} from '@miusk/shared'
import {
  createPlaylist,
  deletePlaylist,
  getFavorites,
  getPlaylistDetail,
  listFrequentPlayedAlbums,
  listFrequentPlayedTracks,
  listPlaylists,
  listRecentPlayedAlbums,
  listRecentPlayedTracks,
  starEntity,
  submitPlayBatch,
  unstarEntity,
  updatePlaylist,
} from '@miusk/api-client'
import { runAuthed } from './authed-ktor'
import type { ApiResult } from './authed-ktor'
import { webApiTransport } from './api-transport'

const idSchema = z.object({
  id: z.string().min(1),
})

const favoriteTargetSchema = z.object({
  entityType: z.enum(['TRACK', 'ALBUM', 'ARTIST']),
  entityId: z.string().min(1),
})

const scrobbleSchema = z.object({
  expectedUserId: z.string().min(1),
  eventId: z.string().min(1),
  trackId: z.string().min(1),
  playedAtMs: z.number().int(),
  timeZone: z.string().optional(),
})

const playStatsQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional(),
    libraryId: z.string().min(1).optional(),
  })
  .optional()

const createPlaylistSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '请输入歌单名称')
    .max(255, '歌单名称最多 255 个字符'),
  comment: z.string().trim().max(1000, '简介最多 1000 个字符').optional(),
  isPublic: z.boolean().optional(),
  trackIds: z.array(z.string().min(1)).optional(),
})

const updatePlaylistSchema = z.object({
  id: z.string().min(1),
  name: z
    .string()
    .trim()
    .min(1, '歌单名称不能为空')
    .max(255, '歌单名称最多 255 个字符')
    .optional(),
  comment: z.string().trim().max(1000, '简介最多 1000 个字符').optional(),
  isPublic: z.boolean().optional(),
  addTrackIds: z.array(z.string().min(1)).optional(),
  removePositions: z.array(z.number().int().min(0)).optional(),
})

export const getFavoritesFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<FavoritesResponse>> =>
    runAuthed(() => getFavorites(webApiTransport)),
)

export const starEntityFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => favoriteTargetSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => starEntity(webApiTransport, data)),
  )

export const unstarEntityFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => favoriteTargetSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => unstarEntity(webApiTransport, data)),
  )

export const scrobbleTrackFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => scrobbleSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlayBatchResponse>> =>
    runAuthed(() => {
      const { expectedUserId, ...event } = data
      const payload: PlayBatchRequest = { source: 'WEB', expectedUserId, events: [event] }
      return submitPlayBatch(webApiTransport, payload)
    }),
  )

export const listRecentPlayedTracksFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => playStatsQuerySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlayedTrackPageResponse>> =>
    runAuthed(() => listRecentPlayedTracks(webApiTransport, data)),
  )

export const listRecentPlayedAlbumsFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => playStatsQuerySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlayedAlbumPageResponse>> =>
    runAuthed(() => listRecentPlayedAlbums(webApiTransport, data)),
  )

export const listFrequentPlayedTracksFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => playStatsQuerySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlayedTrackPageResponse>> =>
    runAuthed(() => listFrequentPlayedTracks(webApiTransport, data)),
  )

export const listFrequentPlayedAlbumsFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => playStatsQuerySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlayedAlbumPageResponse>> =>
    runAuthed(() => listFrequentPlayedAlbums(webApiTransport, data)),
  )

export const listPlaylistsFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<PlaylistResponse[]>> =>
    runAuthed(() => listPlaylists(webApiTransport)),
)

export const createPlaylistFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => createPlaylistSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlaylistDetailResponse>> =>
    runAuthed(() => {
      const payload: CreatePlaylistRequest = {
        name: data.name,
        comment: data.comment || null,
        isPublic: data.isPublic ?? false,
        trackIds: data.trackIds ?? [],
      }
      return createPlaylist(webApiTransport, payload)
    }),
  )

export const getPlaylistDetailFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlaylistDetailResponse>> =>
    runAuthed(() => getPlaylistDetail(webApiTransport, data.id)),
  )

export const updatePlaylistFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => updatePlaylistSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<PlaylistDetailResponse>> =>
    runAuthed(() => {
      const payload: UpdatePlaylistRequest = {
        name: data.name,
        comment: data.comment,
        isPublic: data.isPublic,
        addTrackIds: data.addTrackIds,
        removePositions: data.removePositions,
      }
      return updatePlaylist(webApiTransport, data.id, payload)
    }),
  )

export const deletePlaylistFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => deletePlaylist(webApiTransport, data.id)),
  )
