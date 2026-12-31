import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type {
  ArtistSplitConfig,
  CreateLibraryRequest,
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
import { createLibraryApi } from '@miusk/api-client'
import { runAuthed } from './authed-ktor'
import type { ApiResult } from './authed-ktor'
import { webApiTransport } from './api-transport'

const libraryApi = createLibraryApi(webApiTransport)

const idSchema = z.object({
  id: z.string().min(1),
})

const createLibrarySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '请输入曲库名称')
    .max(128, '曲库名称最多 128 个字符'),
  rootUri: z
    .string()
    .trim()
    .min(1, '请输入本地目录路径')
    .max(1024, '目录路径过长'),
  isReadonly: z.boolean(),
  isEnabled: z.boolean(),
})

const updateLibrarySchema = z.object({
  id: z.string().min(1),
  name: z
    .string()
    .trim()
    .min(1, '曲库名称不能为空')
    .max(128, '曲库名称最多 128 个字符')
    .optional(),
  rootUri: z
    .string()
    .trim()
    .min(1, '目录路径不能为空')
    .max(1024, '目录路径过长')
    .optional(),
  isReadonly: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
})

function isValidRelativeSubPath(value: string): boolean {
  if (value.startsWith('/') || value.startsWith('\\')) return false
  if (/^[a-zA-Z]:/.test(value)) return false
  const segments = value.split(/[\\/]+/)
  return !segments.some((segment) => segment === '..')
}

const triggerScanSchema = z
  .object({
    libraryId: z.string().min(1),
    scanType: z.enum(['INCREMENTAL', 'FULL', 'TARGET_PATH']),
    targetSubPath: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.scanType === 'TARGET_PATH') {
      const subPath = data.targetSubPath ?? ''
      if (!subPath) {
        ctx.addIssue({
          code: 'custom',
          path: ['targetSubPath'],
          message: '请输入曲库内的相对子目录路径',
        })
      } else if (!isValidRelativeSubPath(subPath)) {
        ctx.addIssue({
          code: 'custom',
          path: ['targetSubPath'],
          message: '子目录必须是曲库根目录内的相对路径，不能包含 .. 或盘符',
        })
      }
    }
  })

const listScanJobsSchema = z
  .object({
    libraryId: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .optional()

const scanJobDetailSchema = z.object({
  jobId: z.string().min(1),
})

const artistSplitConfigSchema = z.object({
  enabled: z.boolean(),
  separators: z.array(z.string().min(1).max(32)),
  whitelist: z.array(z.string().trim().min(1).max(128)),
  splitBracketedFeatures: z.boolean(),
})

const listRecentTracksSchema = z
  .object({
    limit: z.number().int().min(1).max(50).optional(),
  })
  .optional()

export const getLibraryStatsFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<LibraryStatsResponse>> =>
    runAuthed(() => libraryApi.getLibraryStats()),
)

export const listLibrariesFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<LibraryResponse[]>> =>
    runAuthed(() => libraryApi.listLibraries()),
)

export const createLibraryFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => createLibrarySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<LibraryResponse>> =>
    runAuthed(() => {
      const payload: CreateLibraryRequest = {
        name: data.name,
        sourceType: 'LOCAL_FS',
        rootUri: data.rootUri,
        isReadonly: data.isReadonly,
        isEnabled: data.isEnabled,
      }
      return libraryApi.createLibrary(payload)
    }),
  )

export const updateLibraryFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => updateLibrarySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<LibraryResponse>> =>
    runAuthed(() => {
      const payload: UpdateLibraryRequest = {
        name: data.name,
        rootUri: data.rootUri,
        isReadonly: data.isReadonly,
        isEnabled: data.isEnabled,
      }
      return libraryApi.updateLibrary(data.id, payload)
    }),
  )

export const deleteLibraryFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => libraryApi.deleteLibrary(data.id)),
  )

export const triggerScanFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => triggerScanSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ScanJobResponse>> =>
    runAuthed(() => {
      const payload: TriggerScanRequest = {
        scanType: data.scanType,
        targetSubPath:
          data.scanType === 'TARGET_PATH' ? data.targetSubPath || null : null,
      }
      return libraryApi.triggerScan(data.libraryId, payload)
    }),
  )

export const cancelScanFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => libraryApi.cancelScan(data.id)),
  )

export const listScanJobsFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => listScanJobsSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ScanJobListResponse>> =>
    runAuthed(() => libraryApi.listScanJobs(data)),
  )

export const getScanJobDetailFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => scanJobDetailSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ScanJobDetailResponse>> =>
    runAuthed(() => libraryApi.getScanJobDetail(data.jobId)),
  )

export const getArtistSplitConfigFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<ArtistSplitConfig>> =>
    runAuthed(() => libraryApi.getArtistSplitConfig()),
)

export const updateArtistSplitConfigFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => artistSplitConfigSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<ArtistSplitConfig>> =>
    runAuthed(() => libraryApi.updateArtistSplitConfig(data)),
  )

export const rebuildSearchIndexFn = createServerFn({ method: 'POST' }).handler(
  async (): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => libraryApi.rebuildSearchIndex()),
)

export const listRecentTracksFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => listRecentTracksSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<TrackPageResponse>> =>
    runAuthed(() => libraryApi.listRecentTracks(data)),
  )
