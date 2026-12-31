import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type {
  BatchMatchRequest,
  MetadataProviders,
  BatchMatchResult,
  PluginCatalogPreview,
  TrackMatch,
  ResolvedMatch,
  MatchPreview,
  TrackMetadata,
} from '@miusk/shared'
import { createScrapeApi } from '@miusk/api-client'
import { runAuthed, type ApiResult } from './authed-ktor'
import { webApiTransport } from './api-transport'

const target = z.object({ id: z.string().uuid(), revision: z.number().int() })
const scrapeApi = createScrapeApi(webApiTransport)

export const listProvidersFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => z.object({ manage: z.boolean() }).parse(input))
  .handler(async ({ data }): Promise<ApiResult<MetadataProviders>> =>
    runAuthed(() => scrapeApi.listProviders(data.manage)),
  )

export const readPluginCatalogFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => z.object({ url: z.string().trim().min(1).max(2048) }).parse(input))
  .handler(async ({ data }): Promise<ApiResult<PluginCatalogPreview>> =>
    runAuthed(() => scrapeApi.readPluginCatalog(data)),
  )

export const installPluginsFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z
      .object({ catalogId: z.string().uuid(), ids: z.array(z.string()).min(1).max(32) })
      .parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<MetadataProviders>> =>
    runAuthed(() => scrapeApi.installPlugins(data)),
  )

export const configureProvidersFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    z.object({ enabledIds: z.array(z.string()), defaultId: z.string().nullable() }).parse(input),
  )
  .handler(async ({ data }): Promise<ApiResult<MetadataProviders>> =>
    runAuthed(() => scrapeApi.configureProviders(data)),
  )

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
    runAuthed(() => scrapeApi.searchSource(id, body)),
  )

export const resolveMatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => target.extend({ candidateId: z.string().uuid() }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<ResolvedMatch>> =>
    runAuthed(() => scrapeApi.resolveMatch(id, body)),
  )

export const previewMatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) =>
    target.extend({ choices: z.record(z.string(), z.string().uuid()) }).parse(input),
  )
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<MatchPreview>> =>
    runAuthed(() => scrapeApi.previewMatch(id, body)),
  )

export const applyMatchFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => target.extend({ previewId: z.string().uuid() }).parse(input))
  .handler(async ({ data: { id, ...body } }): Promise<ApiResult<TrackMetadata>> =>
    runAuthed(() => scrapeApi.applyMatch(id, body)),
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
    runAuthed(() => {
      const payload: BatchMatchRequest = {
        providerId: body.providerId,
        fields: body.fields,
        filename: body.filename,
        revision: body.revision,
      }
      return scrapeApi.batchPreview(id, payload)
    }),
  )
