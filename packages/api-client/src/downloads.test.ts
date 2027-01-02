import { describe, expect, test } from 'bun:test'
import {
  formatLibraryError,
  type AuthResponse,
  type DownloadCopyResponse,
  type DownloadDeviceSummaryResponse,
  type ScanIssueResponse,
  type UserProfileResponse,
} from '@miusk/shared'
import { createAuthApi } from './auth'
import { queryAlbums, queryArtists, queryTracks } from './catalog'
import { createCollectionApi, scrobble } from './collection'
import {
  MiuskApiError,
  connectMiuskServer,
  type ProbeFetch,
} from './index'
import { createLibraryApi } from './library'
import {
  listDownloadChanges,
  listDownloadDevices,
  listDownloads,
  removeDownload,
  syncDownloads,
} from './downloads'
import { createMetadataApi } from './metadata'
import type { ApiRequest, MiuskTransport } from './transport'

interface RecordedCall {
  url: string
  path: string
  method: string
  headers: Record<string, string>
  authorization: string | null
  body: unknown
  init: RequestInit
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function serverInfo() {
  return { service: 'miusk', nativeApi: { supportedMajorVersions: [1] } }
}

function userProfile(id = 'user-1', username = 'alice'): UserProfileResponse {
  return {
    id,
    username,
    displayName: username,
    email: null,
    role: 'USER',
    permissions: ['LIBRARY_READ'],
    isActive: true,
    lastLoginAt: null,
    hasSubsonicPassword: false,
    hasAvatar: false,
    createdAt: 1,
    updatedAt: 2,
  }
}

function authResponse(overrides: Partial<AuthResponse> = {}): AuthResponse {
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpiresIn: 2592000,
    sessionId: 'session-1',
    user: userProfile(),
    ...overrides,
  }
}

function unauthorized(code = 'UNAUTHORIZED'): Response {
  return jsonResponse({ code, message: 'Unauthorized', requestId: 'req-401' }, 401)
}

function downloadCopy(overrides: Partial<DownloadCopyResponse> = {}): DownloadCopyResponse {
  return {
    sequence: 1,
    userId: 'user-1',
    deviceId: 'device-1',
    trackId: 'track-1',
    status: 'VERIFIED',
    available: true,
    sourceStatus: 'AVAILABLE',
    clientUpdatedAt: 10,
    updatedAt: 20,
    track: null,
    ...overrides,
  }
}

function recordCall(url: string, init: RequestInit): RecordedCall {
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
    headers[key.toLowerCase()] = value
  }
  let body: unknown
  if (typeof init.body === 'string') {
    try {
      body = JSON.parse(init.body)
    } catch {
      body = init.body
    }
  }
  const parsed = new URL(url)
  return {
    url,
    path: `${parsed.pathname}${parsed.search}`,
    method: init.method ?? 'GET',
    headers,
    authorization: headers.authorization ?? null,
    body,
    init,
  }
}

type Handler = (call: RecordedCall) => Response | Promise<Response>

async function connectFake(
  handler: Handler,
  now: () => number = Date.now,
): Promise<{
  client: Extract<Awaited<ReturnType<typeof connectMiuskServer>>, { status: 'connected' }>['client']
  calls: RecordedCall[]
}> {
  const calls: RecordedCall[] = []
  const fetchImpl: ProbeFetch = async (url, init) => {
    const call = recordCall(url, init)
    calls.push(call)
    if (call.path.endsWith('/api/info')) return jsonResponse(serverInfo())
    return await handler(call)
  }
  const result = await connectMiuskServer('https://music.example.com/miusk/', {
    fetch: fetchImpl,
    now,
  })
  if (result.status !== 'connected') throw new Error(`expected connected, got ${result.status}`)
  calls.length = 0
  return { client: result.client, calls }
}

describe('download error messages', () => {
  test('maps DOWNLOAD_VERSION_CONFLICT to a Chinese message', () => {
    expect(
      formatLibraryError({
        code: 'DOWNLOAD_VERSION_CONFLICT',
        message: 'Download copy version conflict',
        requestId: 'req-conflict',
      }),
    ).toBe('下载副本版本冲突，请刷新后重试')
  })
})

describe('downloads request builders', () => {
  test('serialize filters, false/0, encoding and unwrap devices', async () => {
    const calls: ApiRequest[] = []
    const devices: DownloadDeviceSummaryResponse[] = [
      {
        deviceId: 'device-1',
        lastUserAgent: 'Miusk Web',
        verifiedCount: 2,
        pendingCount: 1,
        failedCount: 0,
        sourceInvalidCount: 0,
        totalFileSizeBytes: 1234,
        lastUpdatedAt: 99,
      },
    ]
    const copy = downloadCopy()
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        if (request.path === '/api/v1/downloads/devices') return { devices } as T
        return {} as T
      },
    }
    const signal = new AbortController().signal

    await listDownloads(transport, {
      deviceId: 'device/1',
      status: 'VERIFIED',
      libraryId: 'lib 1',
      trackId: 'track/1?',
      includeRemoved: false,
      limit: 0,
      offset: 0,
    }, { signal })
    await listDownloads(transport)
    const returnedDevices = await listDownloadDevices(transport)
    await listDownloadChanges(transport, { after: 0, limit: 0, deviceId: 'device/1' })
    await listDownloadChanges(transport)
    const syncRequest = {
      expectedUserId: null,
      items: [
        {
          trackId: 'track/1',
          status: 'VERIFIED' as const,
          delivery: null,
          outputFormat: null,
          bitrateKbps: 0,
          fileSize: 0,
          sourceEtag: null,
          verifiedSha256: null,
          verifiedAt: 0,
          lastError: null,
          clientUpdatedAt: 0,
        },
      ],
    }
    await syncDownloads(transport, syncRequest)
    await removeDownload(transport, 'track/1 ?', { clientUpdatedAt: 0 })
    await removeDownload(transport, 'track-2')

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/downloads?deviceId=device%2F1&status=VERIFIED&libraryId=lib+1&trackId=track%2F1%3F&includeRemoved=false&limit=0&offset=0',
      'GET /api/v1/downloads',
      'GET /api/v1/downloads/devices',
      'GET /api/v1/downloads/changes?after=0&limit=0&deviceId=device%2F1',
      'GET /api/v1/downloads/changes',
      'POST /api/v1/downloads/sync',
      'DELETE /api/v1/downloads/track%2F1%20%3F?clientUpdatedAt=0',
      'DELETE /api/v1/downloads/track-2',
    ])
    expect(calls[0].signal).toBe(signal)
    expect(calls[5].body).toEqual(syncRequest)
    expect(calls[2].body).toBeUndefined()
    expect(returnedDevices).toBe(devices)
  })
})

describe('MiuskClient downloads methods', () => {
  test('use the authenticated fixed-endpoint transport and preserve optional values', async () => {
    const copy = downloadCopy()
    const devices: DownloadDeviceSummaryResponse[] = [
      {
        deviceId: 'device-1',
        verifiedCount: 1,
        pendingCount: 0,
        failedCount: 0,
        sourceInvalidCount: 0,
        totalFileSizeBytes: 100,
        lastUpdatedAt: 20,
      },
    ]
    const page = { items: [copy], total: 1, limit: 10, offset: 0 }
    const changes = { items: [copy], nextAfter: 4, hasMore: false }
    const syncResponse = {
      deviceId: 'device-1',
      items: [{ trackId: 'track-1', outcome: 'APPLIED' as const, copy }],
    }
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/api/v1/downloads/devices')) return jsonResponse({ devices })
      if (call.path.includes('/api/v1/downloads/changes')) return jsonResponse(changes)
      if (call.path.endsWith('/api/v1/downloads/sync') && call.method === 'POST') {
        return jsonResponse(syncResponse)
      }
      if (call.path.includes('/api/v1/downloads/') && call.method === 'DELETE') {
        return jsonResponse(copy)
      }
      if (call.path.includes('/api/v1/downloads')) return jsonResponse(page)
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await expect(client.downloads.listDownloads()).rejects.toMatchObject({
      status: 0,
      code: 'NOT_AUTHENTICATED',
    })
    expect(calls).toHaveLength(0)

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    const aborted = new AbortController()
    aborted.abort()
    await expect(
      client.downloads.listDownloads({}, { signal: aborted.signal }),
    ).rejects.toMatchObject({ code: 'ABORTED' })
    expect(calls).toHaveLength(0)

    await expect(
      client.downloads.listDownloads({
        deviceId: 'device/1',
        status: 'VERIFIED',
        libraryId: 'lib 1',
        trackId: 'track/1?',
        includeRemoved: false,
        limit: 0,
        offset: 0,
      }),
    ).resolves.toEqual(page)
    await expect(client.downloads.listDownloads()).resolves.toEqual(page)
    await expect(client.downloads.listDownloadDevices()).resolves.toEqual(devices)
    await expect(
      client.downloads.listDownloadChanges({ after: 0, limit: 0, deviceId: 'device/1' }),
    ).resolves.toEqual(changes)
    await expect(client.downloads.listDownloadChanges()).resolves.toEqual(changes)

    const syncRequest = {
      expectedUserId: null,
      items: [
        {
          trackId: 'track/1',
          status: 'VERIFIED' as const,
          delivery: null,
          outputFormat: null,
          bitrateKbps: 0,
          fileSize: 0,
          sourceEtag: null,
          verifiedSha256: null,
          verifiedAt: 0,
          lastError: null,
          clientUpdatedAt: 0,
        },
      ],
    }
    await expect(client.downloads.syncDownloads(syncRequest)).resolves.toEqual(syncResponse)
    await expect(
      client.downloads.removeDownload('track/1 ?', { clientUpdatedAt: 0 }),
    ).resolves.toEqual(copy)
    await expect(client.downloads.removeDownload('track-2')).resolves.toEqual(copy)

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /miusk/api/v1/downloads?deviceId=device%2F1&status=VERIFIED&libraryId=lib+1&trackId=track%2F1%3F&includeRemoved=false&limit=0&offset=0',
      'GET /miusk/api/v1/downloads',
      'GET /miusk/api/v1/downloads/devices',
      'GET /miusk/api/v1/downloads/changes?after=0&limit=0&deviceId=device%2F1',
      'GET /miusk/api/v1/downloads/changes',
      'POST /miusk/api/v1/downloads/sync',
      'DELETE /miusk/api/v1/downloads/track%2F1%20%3F?clientUpdatedAt=0',
      'DELETE /miusk/api/v1/downloads/track-2',
    ])
    expect(calls[5].body).toEqual(syncRequest)
    expect(calls[6].body).toBeUndefined()
    expect(calls.every((call) => call.authorization === 'Bearer access-1')).toBe(true)
    expect(calls[0].init.credentials).toBe('omit')
    expect(calls[0].init.redirect).toBe('manual')
    expect('request' in client.downloads).toBe(false)
  })

  test('refresh once on 401 and map download API errors', async () => {
    const copy = downloadCopy()
    const page = { items: [copy], total: 1, limit: 10, offset: 0 }
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/api/v1/auth/refresh')) {
        return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
      }
      if (call.path.includes('/api/v1/downloads/missing') && call.method === 'DELETE') {
        return jsonResponse(
          { code: 'DOWNLOAD_NOT_FOUND', message: 'Download not found', requestId: 'req-download' },
          404,
        )
      }
      if (call.path.endsWith('/api/v1/downloads/sync') && call.method === 'POST') {
        return jsonResponse(
          {
            code: 'DOWNLOAD_VERSION_CONFLICT',
            message: 'Download copy version conflict',
            requestId: 'req-conflict',
          },
          409,
        )
      }
      if (call.path.includes('/api/v1/downloads')) {
        if (call.authorization === 'Bearer access-1') return unauthorized()
        return jsonResponse(page)
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    await expect(client.downloads.listDownloads({ deviceId: 'device-1' })).resolves.toEqual(page)
    const downloadCalls = calls.filter((call) => call.path.includes('/api/v1/downloads'))
    expect(downloadCalls.map((call) => call.authorization)).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])
    expect(calls.filter((call) => call.path.endsWith('/api/v1/auth/refresh'))).toHaveLength(1)

    let error: unknown
    try {
      await client.downloads.removeDownload('missing')
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(MiuskApiError)
    expect(error).toMatchObject({
      status: 404,
      code: 'DOWNLOAD_NOT_FOUND',
      requestId: 'req-download',
    })

    await expect(
      client.downloads.syncDownloads({
        items: [{ trackId: 'track-1', status: 'VERIFIED', clientUpdatedAt: 10 }],
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'DOWNLOAD_VERSION_CONFLICT',
      requestId: 'req-conflict',
    })
  })
})

describe('new existing-endpoint wrappers', () => {
  test('catalog queries forward libraryId and year ranges', async () => {
    const calls: ApiRequest[] = []
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return {} as T
      },
    }

    await queryAlbums(transport, {
      libraryId: 'lib/1',
      fromYear: 1990,
      toYear: 0,
      year: 2000,
      limit: 0,
      offset: 0,
    })
    await queryArtists(transport, { libraryId: 'lib 1', limit: 10 })
    await queryTracks(transport, { fromYear: 0, toYear: 2024, limit: 0, offset: 0 })

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/albums?libraryId=lib%2F1&year=2000&fromYear=1990&toYear=0&limit=0&offset=0',
      'GET /api/v1/artists?libraryId=lib+1&limit=10',
      'GET /api/v1/tracks?fromYear=0&toYear=2024&limit=0&offset=0',
    ])
  })

  test('scan detail params remain backward compatible and listScanIssues unwraps issues', async () => {
    const calls: ApiRequest[] = []
    const issues: ScanIssueResponse[] = [
      {
        id: 'issue-1',
        scanJobId: 'job/1',
        libraryId: 'lib-1',
        relativePath: 'a/b.mp3',
        severity: 'WARN',
        code: 'TAG_MISSING',
        message: 'Missing tag',
        createdAt: 1,
      },
    ]
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        if (request.path.includes('/issues')) return { issues } as T
        return {} as T
      },
    }
    const library = createLibraryApi(transport)
    const signal = new AbortController().signal

    await library.getScanJobDetail('job/1 ?', { signal })
    await library.getScanJobDetail('job/1', { includeIssues: false, issuesLimit: 0 })
    await library.getScanJobDetail('job/1', undefined, { signal })
    await library.getScanJobDetail('job/1', { issuesLimit: 50 }, { signal })
    const returnedIssues = await library.listScanIssues('job/1 ?', { limit: 0, offset: 0 })
    const emptyIssues = await library.listScanIssues('job/1')

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/libraries/scans/job%2F1%20%3F?includeIssues=true&issuesLimit=200',
      'GET /api/v1/libraries/scans/job%2F1?includeIssues=false&issuesLimit=0',
      'GET /api/v1/libraries/scans/job%2F1?includeIssues=true&issuesLimit=200',
      'GET /api/v1/libraries/scans/job%2F1?includeIssues=true&issuesLimit=50',
      'GET /api/v1/libraries/scans/job%2F1%20%3F/issues?limit=0&offset=0',
      'GET /api/v1/libraries/scans/job%2F1/issues',
    ])
    expect(calls[0].signal).toBe(signal)
    expect(calls[2].signal).toBe(signal)
    expect(calls[3].signal).toBe(signal)
    expect(returnedIssues).toBe(issues)
    expect(emptyIssues).toBe(issues)
  })

  test('metadata track metadata and scraping policy builders use fixed paths', async () => {
    const calls: ApiRequest[] = []
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return {} as T
      },
    }
    const metadata = createMetadataApi(transport)
    const signal = new AbortController().signal
    const patch = {
      revision: 2,
      changes: { title: 'Renamed', year: 2024 },
      clear: [],
      lock: ['title' as const],
      unlock: [],
      restore: [],
    }
    const policy = {
      mode: 'FILL_MISSING' as const,
      fields: { title: 'PREFER_ONLINE' as const },
    }

    await metadata.loadTrackMetadata('track/1 ?', { signal })
    await metadata.saveTrackMetadata('track/1', patch)
    await metadata.getScrapingPolicy()
    await metadata.updateScrapingPolicy(policy)

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/tracks/track%2F1%20%3F/metadata',
      'PATCH /api/v1/tracks/track%2F1/metadata',
      'GET /api/v1/libraries/settings/scraping-policy',
      'PUT /api/v1/libraries/settings/scraping-policy',
    ])
    expect(calls[0].signal).toBe(signal)
    expect(calls[1].body).toEqual(patch)
    expect(calls[3].body).toEqual(policy)
  })

  test('scrobble posts the request body on the fixed endpoint', async () => {
    const calls: ApiRequest[] = []
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return { message: 'ok' } as T
      },
    }
    const collection = createCollectionApi(transport)
    const signal = new AbortController().signal
    const request = { trackId: 'track/1', playedAtMs: 0, submission: false }

    await expect(collection.scrobble(request, { signal })).resolves.toEqual({ message: 'ok' })
    await scrobble(transport, { trackId: 'track-2' })

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/v1/scrobble',
      'POST /api/v1/scrobble',
    ])
    expect(calls[0].signal).toBe(signal)
    expect(calls[0].body).toEqual(request)
    expect(calls[1].body).toEqual({ trackId: 'track-2' })
  })

  test('listAuditLogs supports custom params and preserves legacy signatures', async () => {
    const calls: ApiRequest[] = []
    const logs = [
      {
        id: 'log-1',
        eventType: 'LOGIN_SUCCESS',
        success: true,
        createdAt: 1,
      },
    ]
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return { logs } as T
      },
    }
    const publicTransport: MiuskTransport = {
      async request<T>(): Promise<T> {
        return {} as T
      },
    }
    const api = createAuthApi(transport, publicTransport)
    const signal = new AbortController().signal

    await expect(api.listAuditLogs()).resolves.toBe(logs)
    await expect(api.listAuditLogs({ signal })).resolves.toBe(logs)
    await expect(api.listAuditLogs({ limit: 25 })).resolves.toBe(logs)
    await expect(
      api.listAuditLogs({ limit: 0, includeTokenRefresh: true }, { signal }),
    ).resolves.toBe(logs)

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/admin/audit-logs?limit=100&includeTokenRefresh=false',
      'GET /api/v1/admin/audit-logs?limit=100&includeTokenRefresh=false',
      'GET /api/v1/admin/audit-logs?limit=25&includeTokenRefresh=false',
      'GET /api/v1/admin/audit-logs?limit=0&includeTokenRefresh=true',
    ])
    expect(calls[0].signal).toBeUndefined()
    expect(calls[1].signal).toBe(signal)
    expect(calls[3].signal).toBe(signal)
  })
})
