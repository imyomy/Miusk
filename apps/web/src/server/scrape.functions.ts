import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type {
  MetadataProviders,
  BatchMatchResult,
  PluginCatalogPreview,
  TrackMatch,
  ResolvedMatch,
  MatchPreview,
  TrackMetadata,
} from '@miusk/shared'
import { authenticatedKtorFetch, runAuthed, type ApiResult } from './authed-ktor'

const target = z.object({ id: z.string().uuid(), revision: z.number().int() })
const settings = '/api/v1/libraries/settings/metadata-providers'

export const listProvidersFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => z.object({ manage: z.boolean() }).parse(input))
  .handler(async ({ data }): Promise<ApiResult<MetadataProviders>> =>
    runAuthed(() =>
      authenticatedKtorFetch<MetadataProviders>(
        data.manage ? settings : '/api/v1/metadata/providers',
      ),
    ),
  )

export const readPluginCatalogFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => z.object({ url: z.string().trim().min(1).max(2048) }).parse(input))
  .handler(async ({ data }): Promise<ApiResult<PluginCatalogPreview>> =>
    runAuthed(() =>
      authenticatedKtorFetch<PluginCatalogPreview>(`${settings}/catalog`, {
        method: 'POST',
        body: data,
        timeoutMs: 12000,
      }),
    ),
  )

export const installPluginsFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z
      .object({ catalogId: z.string().uuid(), ids: z.array(z.string()).min(1).max(32) })
      .parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<MetadataProviders>> =>
    runAuthed(() =>
      authenticatedKtorFetch<MetadataProviders>(`${settings}/install`, {
        method: 'POST',
        body: data,
      }),
    ),
  )

export const configureProvidersFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z.object({ enabledIds: z.array(z.string()), defaultId: z.string().nullable() }).parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<MetadataProviders>> =>
    runAuthed(() =>
      authenticatedKtorFetch<MetadataProviders>(settings, { method: 'PUT', body: data }),
    ),
  )

function post<T>(id: string, action: string, body: object) {
  return runAuthed(() =>
    authenticatedKtorFetch<T>(`/api/v1/tracks/${id}/scrape/${action}`, {
      method: 'POST',
      body,
      timeoutMs: action === 'batch-preview' ? 32000 : 22000,
    }),
  )
}

export const searchSourceFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    target
      .extend({
        providerId: z.string(),
        keyword: z.string().trim().min(1).max(256),
        page: z.number().int(),
      })
      .parse(input),
  )
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<TrackMatch[]>> =>
    post(id, 'search', body),
  )

export const resolveMatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => target.extend({ candidateId: z.string().uuid() }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<ResolvedMatch>> =>
    post(id, 'resolve', body),
  )

export const previewMatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    target.extend({ choices: z.record(z.string(), z.string().uuid()) }).parse(input),
  )
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<MatchPreview>> =>
    post(id, 'preview', body),
  )

export const applyMatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => target.extend({ previewId: z.string().uuid() }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<TrackMetadata>> =>
    post(id, 'apply', body),
  )

export const batchPreviewFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        providerId: z.string(),
        fields: z.record(z.string(), z.enum(['FILL', 'OVERWRITE'])),
        filename: z.boolean(),
        revision: z.number().int().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<BatchMatchResult>> =>
    post(id, 'batch-preview', body),
  )
