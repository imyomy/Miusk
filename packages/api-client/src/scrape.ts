import type {
  BatchMatchRequest,
  BatchMatchResult,
  MatchPreview,
  MetadataProviders,
  PluginCatalogPreview,
  PluginCatalogRequest,
  PluginInstallRequest,
  ProviderSettings,
  ResolvedMatch,
  ScrapeApplyRequest,
  ScrapePreviewRequest,
  ScrapeResolveRequest,
  ScrapeSearchRequest,
  TrackMatch,
  TrackMetadata,
} from '@miusk/shared'
import {
  getJson,
  sendJson,
  type MiuskTransport,
  type RequestOptions,
} from './transport'

const SETTINGS_PATH = '/api/v1/libraries/settings/metadata-providers'
const CATALOG_TIMEOUT_MS = 12_000
const ACTION_TIMEOUT_MS = 22_000
const BATCH_TIMEOUT_MS = 32_000

function withDefaultTimeout(options: RequestOptions | undefined, timeoutMs: number): RequestOptions {
  return { ...options, timeoutMs: options?.timeoutMs ?? timeoutMs }
}

export function createScrapeApi(transport: MiuskTransport) {
  const actionPath = (trackId: string, action: string) =>
    `/api/v1/tracks/${encodeURIComponent(trackId)}/scrape/${action}`

  return {
    listProviders(
      manage: boolean,
      options?: RequestOptions,
    ): Promise<MetadataProviders> {
      return getJson<MetadataProviders>(
        transport,
        manage ? SETTINGS_PATH : '/api/v1/metadata/providers',
        options,
      )
    },

    readPluginCatalog(
      request: PluginCatalogRequest,
      options?: RequestOptions,
    ): Promise<PluginCatalogPreview> {
      return sendJson<PluginCatalogPreview>(
        transport,
        'POST',
        `${SETTINGS_PATH}/catalog`,
        request,
        withDefaultTimeout(options, CATALOG_TIMEOUT_MS),
      )
    },

    installPlugins(
      request: PluginInstallRequest,
      options?: RequestOptions,
    ): Promise<MetadataProviders> {
      return sendJson<MetadataProviders>(
        transport,
        'POST',
        `${SETTINGS_PATH}/install`,
        request,
        options,
      )
    },

    configureProviders(
      settings: ProviderSettings,
      options?: RequestOptions,
    ): Promise<MetadataProviders> {
      return sendJson<MetadataProviders>(
        transport,
        'PUT',
        SETTINGS_PATH,
        settings,
        options,
      )
    },

    searchSource(
      trackId: string,
      request: ScrapeSearchRequest,
      options?: RequestOptions,
    ): Promise<TrackMatch[]> {
      return sendJson<TrackMatch[]>(
        transport,
        'POST',
        actionPath(trackId, 'search'),
        request,
        withDefaultTimeout(options, ACTION_TIMEOUT_MS),
      )
    },

    resolveMatch(
      trackId: string,
      request: ScrapeResolveRequest,
      options?: RequestOptions,
    ): Promise<ResolvedMatch> {
      return sendJson<ResolvedMatch>(
        transport,
        'POST',
        actionPath(trackId, 'resolve'),
        request,
        withDefaultTimeout(options, ACTION_TIMEOUT_MS),
      )
    },

    previewMatch(
      trackId: string,
      request: ScrapePreviewRequest,
      options?: RequestOptions,
    ): Promise<MatchPreview> {
      return sendJson<MatchPreview>(
        transport,
        'POST',
        actionPath(trackId, 'preview'),
        request,
        withDefaultTimeout(options, ACTION_TIMEOUT_MS),
      )
    },

    applyMatch(
      trackId: string,
      request: ScrapeApplyRequest,
      options?: RequestOptions,
    ): Promise<TrackMetadata> {
      return sendJson<TrackMetadata>(
        transport,
        'POST',
        actionPath(trackId, 'apply'),
        request,
        withDefaultTimeout(options, ACTION_TIMEOUT_MS),
      )
    },

    batchPreview(
      trackId: string,
      request: BatchMatchRequest,
      options?: RequestOptions,
    ): Promise<BatchMatchResult> {
      return sendJson<BatchMatchResult>(
        transport,
        'POST',
        actionPath(trackId, 'batch-preview'),
        request,
        withDefaultTimeout(options, BATCH_TIMEOUT_MS),
      )
    },
  }
}

export type ScrapeApi = ReturnType<typeof createScrapeApi>
