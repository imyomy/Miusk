import { createScrapeApi } from './scrape'
import { type MiuskTransport, type ApiRequest } from './transport'
import { describe, expect, test } from 'bun:test'
import type { AuthResponse, UserProfileResponse } from '@miusk/shared'
import {
  connectMiuskServer,
  type ProbeFetch,
} from './index'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function authResponse(): AuthResponse {
  const user: UserProfileResponse = {
    id: 'user-1',
    username: 'alice',
    displayName: 'alice',
    email: null,
    role: 'ADMIN',
    permissions: ['LIBRARY_READ', 'METADATA_EDIT', 'PLUGINS_MANAGE'],
    isActive: true,
    lastLoginAt: null,
    hasSubsonicPassword: false,
    hasAvatar: false,
    createdAt: 1,
    updatedAt: 2,
  }
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpiresIn: 2592000,
    sessionId: 'session-1',
    user,
  }
}

interface RecordedCall {
  url: string
  path: string
  method: string
  authorization: string | null
  body: unknown
}

async function connectScrapeFake(
  handler: (call: RecordedCall, init: RequestInit) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = []
  const fetchImpl: ProbeFetch = async (url, init) => {
    const parsed = new URL(url)
    const headers = (init.headers ?? {}) as Record<string, string>
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init.method ?? 'GET',
      authorization: headers.Authorization ?? headers.authorization ?? null,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    if (call.path.endsWith('/api/info')) {
      return jsonResponse({ service: 'miusk', nativeApi: { supportedMajorVersions: [1] } })
    }
    if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
    return await handler(call, init)
  }
  const result = await connectMiuskServer('https://music.example.com/miusk', { fetch: fetchImpl })
  if (result.status !== 'connected') throw new Error(`expected connected, got ${result.status}`)
  calls.length = 0
  return { client: result.client, calls }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error('condition was not met')
}

describe('scrape request builders', () => {
  test('build fixed admin, source and scrape action paths with preserved timeouts', async () => {
    const calls: ApiRequest[] = []
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return {} as T
      },
    }
    const scrape = createScrapeApi(transport)
    const signal = new AbortController().signal
    const catalogRequest = { url: 'local://miusk-plugins' }
    const installRequest = { catalogId: 'catalog-1', ids: ['provider-a'] }
    const settings = { enabledIds: ['provider-a'], defaultId: 'provider-a' }
    const searchRequest = {
      revision: 2,
      providerId: 'provider-a',
      keyword: 'rock',
      page: 1,
    }
    const resolveRequest = { revision: 2, candidateId: 'candidate-1' }
    const previewRequest = { revision: 2, choices: { title: 'result-1' } }
    const applyRequest = { revision: 2, previewId: 'preview-1' }
    const batchRequest = {
      providerId: 'provider-a',
      fields: { title: 'FILL' as const },
      filename: true,
      revision: 2,
    }

    await scrape.listProviders(true)
    await scrape.listProviders(false, { signal })
    await scrape.readPluginCatalog(catalogRequest)
    await scrape.installPlugins(installRequest)
    await scrape.configureProviders(settings)
    await scrape.searchSource('track/1', searchRequest)
    await scrape.resolveMatch('track/1', resolveRequest)
    await scrape.previewMatch('track/1', previewRequest)
    await scrape.applyMatch('track/1', applyRequest)
    await scrape.batchPreview('track/1', batchRequest)
    await scrape.searchSource('track/1', searchRequest, { timeoutMs: 1_000 })

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/libraries/settings/metadata-providers',
      'GET /api/v1/metadata/providers',
      'POST /api/v1/libraries/settings/metadata-providers/catalog',
      'POST /api/v1/libraries/settings/metadata-providers/install',
      'PUT /api/v1/libraries/settings/metadata-providers',
      'POST /api/v1/tracks/track%2F1/scrape/search',
      'POST /api/v1/tracks/track%2F1/scrape/resolve',
      'POST /api/v1/tracks/track%2F1/scrape/preview',
      'POST /api/v1/tracks/track%2F1/scrape/apply',
      'POST /api/v1/tracks/track%2F1/scrape/batch-preview',
      'POST /api/v1/tracks/track%2F1/scrape/search',
    ])
    expect(calls[1].signal).toBe(signal)
    expect(calls[2].body).toEqual(catalogRequest)
    expect(calls[2].timeoutMs).toBe(12_000)
    expect(calls[3].body).toEqual(installRequest)
    expect(calls[3].timeoutMs).toBeUndefined()
    expect(calls[4].body).toEqual(settings)
    expect(calls[5].body).toEqual(searchRequest)
    expect(calls[5].timeoutMs).toBe(22_000)
    expect(calls[6].body).toEqual(resolveRequest)
    expect(calls[6].timeoutMs).toBe(22_000)
    expect(calls[7].body).toEqual(previewRequest)
    expect(calls[7].timeoutMs).toBe(22_000)
    expect(calls[8].body).toEqual(applyRequest)
    expect(calls[8].timeoutMs).toBe(22_000)
    expect(calls[9].body).toEqual(batchRequest)
    expect(calls[9].timeoutMs).toBe(32_000)
    expect(calls[10].timeoutMs).toBe(1_000)
  })
})

describe('MiuskClient scrape methods', () => {
  test('use the authenticated fixed endpoint transport and honor timeout and abort', async () => {
    const { client, calls } = await connectScrapeFake((call, init) => {
      if (call.path.endsWith('/api/v1/libraries/settings/metadata-providers/catalog')) {
        return jsonResponse({ catalogId: 'catalog-1', plugins: [] })
      }
      if (
        call.path.endsWith('/scrape/search') ||
        call.path.endsWith('/scrape/resolve')
      ) {
        return new Promise<Response>((_, reject) => {
          const signal = init.signal
          if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await expect(client.scrape.listProviders(false)).rejects.toMatchObject({
      status: 0,
      code: 'NOT_AUTHENTICATED',
    })
    await client.login({ username: 'alice', password: 'pw', deviceId: 'device-1' })
    calls.length = 0

    await expect(
      client.scrape.readPluginCatalog({ url: 'local://miusk-plugins' }),
    ).resolves.toEqual({ catalogId: 'catalog-1', plugins: [] })
    const catalogCall = calls[calls.length - 1]!
    expect(catalogCall.url).toBe(
      'https://music.example.com/miusk/api/v1/libraries/settings/metadata-providers/catalog',
    )
    expect(catalogCall.authorization).toBe('Bearer access-1')
    expect(catalogCall.body).toEqual({ url: 'local://miusk-plugins' })

    await expect(
      client.scrape.searchSource(
        't1',
        { revision: 1, providerId: 'provider-a', keyword: 'rock', page: 1 },
        { timeoutMs: 5 },
      ),
    ).rejects.toMatchObject({ status: 0, code: 'TIMEOUT' })
    expect(calls.filter((call) => call.path.endsWith('/scrape/search'))).toHaveLength(1)
    expect(calls.some((call) => call.path.endsWith('/api/v1/auth/refresh'))).toBe(false)

    const controller = new AbortController()
    const pending = client.scrape.resolveMatch(
      't1',
      { revision: 1, candidateId: 'candidate-1' },
      { timeoutMs: 1_000, signal: controller.signal },
    )
    await waitFor(() => calls.some((call) => call.path.endsWith('/scrape/resolve')))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' })
    expect(calls.filter((call) => call.path.endsWith('/scrape/resolve'))).toHaveLength(1)
  })
})
