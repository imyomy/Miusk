import { getAlbumDetail, getArtistDetail, getTrackDetail, getTrackLyrics, listGenres, queryAlbums, queryArtists, queryTracks, searchCatalog } from './catalog'
import { createLibraryApi } from './library'
import { createMetadataApi } from './metadata'
import { createPlaylist, deletePlaylist, getFavorites, getPlaylistDetail, listFrequentPlayedAlbums, listFrequentPlayedTracks, listPlaylists, listRecentPlayedAlbums, listRecentPlayedTracks, starEntity, submitPlayBatch, unstarEntity, updatePlaylist } from './collection'
import { type MiuskTransport, type ApiRequest } from './transport'
import { describe, expect, test } from 'bun:test'
import type { AuthResponse, UserProfileResponse } from '@miusk/shared'
import {
  MiuskApiError,
  connectMiuskServer,
  type ProbeFetch,
} from './index'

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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error('condition was not met')
}

describe('domain request builders', () => {
  test('preserve filters, pagination, false/0, encoding and unwrap list responses', async () => {
    const calls: ApiRequest[] = []
    const genres = [{ id: 'genre-1', name: 'Pop', trackCount: 2, albumCount: 1 }]
    const libraries = [
      {
        id: 'lib-1',
        name: 'Default',
        sourceType: 'LOCAL_FS' as const,
        rootUri: '/music',
        isReadonly: false,
        isEnabled: true,
        trackCount: 0,
        isScanning: false,
        createdAt: 1,
        updatedAt: 2,
      },
    ]
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        if (request.path === '/api/v1/genres') return { genres } as T
        if (request.path === '/api/v1/libraries') return { libraries } as T
        return {} as T
      },
    }
    const signal = new AbortController().signal
    const library = createLibraryApi(transport)

    await queryAlbums(transport, {
      artistId: 'artist/a',
      genreId: 'genre b',
      year: 2024,
      sort: 'recent',
      order: 'desc',
      limit: 50,
      offset: 0,
    })
    await queryAlbums(transport, { artistId: '', limit: 0, offset: 0 })
    await queryAlbums(transport)
    await getAlbumDetail(transport, 'album/1?x')
    await queryArtists(transport, { sort: 'tracks', order: 'asc', limit: 25, offset: 5 })
    await getArtistDetail(transport, 'artist 1')
    await queryTracks(
      transport,
      {
        libraryId: 'lib',
        albumId: 'alb',
        artistId: 'art',
        genreId: 'gen',
        q: '  rock  ',
        includeMissing: false,
        sort: 'bitrate',
        order: 'desc',
        limit: 20,
        offset: 0,
      },
      { signal },
    )
    await queryTracks(transport, { q: '   ' })
    await getTrackDetail(transport, 'track/1')
    await getTrackLyrics(transport, 'track/1')
    const returnedGenres = await listGenres(transport)
    const returnedLibraries = await library.listLibraries()
    await searchCatalog(transport, { q: '  jazz & pop ', type: 'ALBUM', offset: 0, limit: 10 })
    await searchCatalog(transport, { q: '   ' })
    await library.getLibraryStats()
    await library.listRecentTracks()
    await library.listRecentTracks({ limit: 3 })

    expect(calls.map((call) => call.path)).toEqual([
      '/api/v1/albums?artistId=artist%2Fa&genreId=genre+b&year=2024&sort=recent&order=desc&limit=50&offset=0',
      '/api/v1/albums?limit=0&offset=0',
      '/api/v1/albums',
      '/api/v1/albums/album%2F1%3Fx',
      '/api/v1/artists?sort=tracks&order=asc&limit=25&offset=5',
      '/api/v1/artists/artist%201',
      '/api/v1/tracks?libraryId=lib&albumId=alb&artistId=art&genreId=gen&q=rock&includeMissing=false&sort=bitrate&order=desc&limit=20&offset=0',
      '/api/v1/tracks',
      '/api/v1/tracks/track%2F1',
      '/api/v1/tracks/track%2F1/lyrics',
      '/api/v1/genres',
      '/api/v1/libraries',
      '/api/v1/search?q=jazz+%26+pop&type=ALBUM&offset=0&limit=10',
      '/api/v1/search?q=',
      '/api/v1/library/stats',
      '/api/v1/tracks?sort=recent&order=desc&limit=8',
      '/api/v1/tracks?sort=recent&order=desc&limit=3',
    ])
    expect(calls.every((call) => call.method === 'GET' && call.body === undefined)).toBe(true)
    expect(calls[6].signal).toBe(signal)
    expect(returnedGenres).toBe(genres)
    expect(returnedLibraries).toBe(libraries)
  })
})

describe('library management request builders', () => {
  test('build fixed admin, scan, split config and index requests', async () => {
    const calls: ApiRequest[] = []
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return {} as T
      },
    }
    const signal = new AbortController().signal
    const library = createLibraryApi(transport)
    const config = {
      enabled: true,
      separators: ['/', '&'],
      whitelist: ['AC/DC'],
      splitBracketedFeatures: false,
    }

    await library.createLibrary({
      name: 'Music',
      sourceType: 'LOCAL_FS',
      rootUri: '/music',
      isReadonly: false,
      isEnabled: true,
    })
    await library.updateLibrary('lib/1 ?', { name: 'Renamed', isEnabled: false })
    await library.deleteLibrary('lib/1')
    await library.triggerScan('lib/1', {
      scanType: 'TARGET_PATH',
      targetSubPath: 'Artist/Album',
    })
    await library.cancelScan('lib/1')
    await library.listScanJobs({ libraryId: 'lib/1', limit: 5 })
    await library.listScanJobs()
    await library.getScanJobDetail('job/1 ?', { signal })
    await library.getArtistSplitConfig()
    await library.updateArtistSplitConfig(config)
    await library.rebuildSearchIndex()

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/v1/libraries',
      'PATCH /api/v1/libraries/lib%2F1%20%3F',
      'DELETE /api/v1/libraries/lib%2F1',
      'POST /api/v1/libraries/lib%2F1/scan',
      'POST /api/v1/libraries/lib%2F1/scan/cancel',
      'GET /api/v1/libraries/scans?libraryId=lib%2F1&limit=5',
      'GET /api/v1/libraries/scans',
      'GET /api/v1/libraries/scans/job%2F1%20%3F?includeIssues=true&issuesLimit=200',
      'GET /api/v1/libraries/settings/artist-split',
      'PUT /api/v1/libraries/settings/artist-split',
      'POST /api/v1/library/search/rebuild',
    ])
    expect(calls[0].body).toEqual({
      name: 'Music',
      sourceType: 'LOCAL_FS',
      rootUri: '/music',
      isReadonly: false,
      isEnabled: true,
    })
    expect(calls[1].body).toEqual({ name: 'Renamed', isEnabled: false })
    expect(calls[3].body).toEqual({
      scanType: 'TARGET_PATH',
      targetSubPath: 'Artist/Album',
    })
    expect(calls[7].signal).toBe(signal)
    expect(calls[9].body).toEqual(config)
  })
})

describe('collection request builders', () => {
  test('reads history and reports with exact query parameters and propagates validation errors', async () => {
    const history = { items: [{ sequence: 4, localDate: null, listenedMs: 0 }], nextAfter: 4, hasMore: true }
    const report = { period: '2026-W53', buckets: [], unattributedPlayCount: 1, availablePeriods: ['2026-W53'] }
    const { client, calls } = await connectFake(({ path }) => {
      if (path.endsWith('/auth/login')) return jsonResponse(authResponse())
      if (path.includes('limit=0') || path.includes('2025-W53')) {
        return jsonResponse({ code: 'VALIDATION_ERROR', message: 'invalid', requestId: 'req-report' }, 400)
      }
      return jsonResponse(path.includes('/history') ? history : report)
    })
    await client.login({ username: 'alice', password: 'secret' })
    calls.length = 0
    const api = client.collection
    await expect(api.listPlayHistory()).resolves.toEqual(history)
    await expect(api.listPlayHistory({ after: 0, limit: 1 })).resolves.toEqual(history)
    await expect(api.getListeningReport({ granularity: 'WEEK', period: '2026-W53', limit: 5 })).resolves.toEqual(report)
    const error = { status: 400, code: 'VALIDATION_ERROR', requestId: 'req-report' }
    await expect(api.getListeningReport({ granularity: 'WEEK', period: '2025-W53' })).rejects.toMatchObject(error)
    await expect(api.listPlayHistory({ after: 4, limit: 0 })).rejects.toMatchObject(error)
    expect(calls.map(({ method, path }) => method + ' ' + path)).toEqual([
      'GET /miusk/api/v1/plays/history',
      'GET /miusk/api/v1/plays/history?after=0&limit=1',
      'GET /miusk/api/v1/plays/reports?granularity=WEEK&period=2026-W53&limit=5',
      'GET /miusk/api/v1/plays/reports?granularity=WEEK&period=2025-W53',
      'GET /miusk/api/v1/plays/history?after=4&limit=0',
    ])
  })

  test('build fixed collection paths, bodies and preserve optional values', async () => {
    const calls: ApiRequest[] = []
    const playlists = [{ id: 'playlist-1' }]
    const favorites = { artists: [], albums: [], tracks: [] }
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        if (request.path === '/api/v1/favorites') return favorites as T
        if (request.path === '/api/v1/playlists' && request.method === 'GET') {
          return { playlists } as T
        }
        return {} as T
      },
    }
    const signal = new AbortController().signal
    const createRequest = {
      name: 'Mix',
      comment: null,
      isPublic: false,
      trackIds: ['track-1'],
    }
    const playRequest = {
      source: 'WEB' as const,
      expectedUserId: 'user-1',
      events: [
        {
          eventId: 'event-1',
          trackId: 'track-1',
          playedAtMs: 123,
          timeZone: 'Asia/Shanghai',
        },
      ],
    }

    const returnedFavorites = await getFavorites(transport, { signal })
    await starEntity(transport, { entityType: 'TRACK', entityId: 'track/1 ?' })
    await unstarEntity(transport, { entityType: 'ALBUM', entityId: 'album 2' })
    await submitPlayBatch(transport, playRequest)
    await submitPlayBatch(transport, {
      expectedUserId: null,
      events: [{ eventId: 'event-2', trackId: 'track-2', playedAtMs: 0 }],
    })
    await listRecentPlayedTracks(transport, { limit: 6 })
    await listRecentPlayedAlbums(transport, {
      limit: 0,
      offset: 0,
      libraryId: 'lib/1',
    })
    await listFrequentPlayedTracks(transport, { offset: 0, libraryId: 'lib 1' })
    await listFrequentPlayedAlbums(transport)
    const returnedPlaylists = await listPlaylists(transport)
    await createPlaylist(transport, createRequest)
    await getPlaylistDetail(transport, 'playlist/1 ?')
    await updatePlaylist(transport, 'playlist/1', {
      name: 'Renamed',
      comment: null,
      isPublic: true,
      addTrackIds: ['track-2'],
      removePositions: [0],
    })
    await updatePlaylist(transport, 'playlist/1', {})
    await deletePlaylist(transport, 'playlist/1')

    expect(
      calls.map((call) => `${call.method} ${call.path}`),
    ).toEqual([
      'GET /api/v1/favorites',
      'POST /api/v1/favorites/TRACK/track%2F1%20%3F',
      'DELETE /api/v1/favorites/ALBUM/album%202',
      'POST /api/v1/plays/history',
      'POST /api/v1/plays/history',
      'GET /api/v1/plays/recent/tracks?limit=6',
      'GET /api/v1/plays/recent/albums?limit=0&offset=0&libraryId=lib%2F1',
      'GET /api/v1/plays/frequent/tracks?offset=0&libraryId=lib+1',
      'GET /api/v1/plays/frequent/albums',
      'GET /api/v1/playlists',
      'POST /api/v1/playlists',
      'GET /api/v1/playlists/playlist%2F1%20%3F',
      'PATCH /api/v1/playlists/playlist%2F1',
      'PATCH /api/v1/playlists/playlist%2F1',
      'DELETE /api/v1/playlists/playlist%2F1',
    ])
    expect(calls[0].signal).toBe(signal)
    expect(calls[3].body).toEqual(playRequest)
    expect(calls[4].body).toEqual({
      expectedUserId: null,
      events: [{ eventId: 'event-2', trackId: 'track-2', playedAtMs: 0 }],
    })
    expect(calls[10].body).toEqual(createRequest)
    expect(calls[12].body?.comment).toBeNull()
    expect(calls[13].body).toEqual({})
    expect(returnedFavorites).toBe(favorites)
    expect(returnedPlaylists).toBe(playlists)
  })
})

describe('metadata request builders', () => {
  test('build fixed selection, metadata, profile, media, avatar and writeback requests', async () => {
    const calls: ApiRequest[] = []
    const transport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        calls.push(request)
        return {} as T
      },
    }
    const metadata = createMetadataApi(transport)
    const signal = new AbortController().signal
    const selection = {
      libraryId: 'lib/1',
      q: 'rock',
      includeMissing: false,
      excludeIds: ['track-0'],
    }
    const pageRequest = { selectionId: 'sel/1', offset: 10, limit: 5 }
    const profileEdit = {
      revision: 3,
      preview: 'a'.repeat(64),
      changes: { sortTitle: 'Renamed' },
      restore: [],
    }
    const coverEdit = {
      revision: 4,
      albumRevisions: { 'track/1': 4 },
      remove: false,
      useCurrent: true,
    }
    const writeback = { revision: 5, fields: ['title', 'lyrics'] }

    await metadata.createTrackSelection(selection)
    await metadata.loadTrackSelectionPage(pageRequest)
    await metadata.loadTagBatch({ ids: ['track/1', 'track/2'] })
    await metadata.saveTagBatch({
      patches: { 'track/1': { revision: 1, changes: { comment: 'Hi' }, clear: [], lock: [], unlock: [], restore: [] } },
    })
    await metadata.loadProfile('albums', 'album/1 ?')
    await metadata.saveProfile('artists', 'artist 1', profileEdit)
    await metadata.loadMedia('track/1 ?', { signal })
    await metadata.saveCover('track/1', coverEdit)
    await metadata.listArtistAvatarCovers('artist 1')
    await metadata.saveArtistAvatar('artist 1', { artworkId: 'art-1' })
    await metadata.saveLyrics('track/1', { revision: 6, content: 'lyrics' })
    await metadata.writeTags('track/1', writeback)
    await metadata.writeTags('track/1', writeback, { timeoutMs: 1_000 })

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/v1/tracks/selection',
      'POST /api/v1/tracks/selection/page',
      'POST /api/v1/tracks/metadata/batch',
      'PATCH /api/v1/tracks/metadata/batch',
      'GET /api/v1/albums/album%2F1%20%3F/profile',
      'PATCH /api/v1/artists/artist%201/profile',
      'GET /api/v1/tracks/track%2F1%20%3F/media',
      'PUT /api/v1/tracks/track%2F1/cover',
      'GET /api/v1/artists/artist%201/avatar/covers',
      'PUT /api/v1/artists/artist%201/avatar',
      'PUT /api/v1/tracks/track%2F1/lyrics',
      'POST /api/v1/tracks/track%2F1/writeback',
      'POST /api/v1/tracks/track%2F1/writeback',
    ])
    expect(calls[0].body).toEqual(selection)
    expect(calls[1].body).toEqual(pageRequest)
    expect(calls[2].body).toEqual({ ids: ['track/1', 'track/2'] })
    expect(calls[3].body).toEqual({
      patches: {
        'track/1': {
          revision: 1,
          changes: { comment: 'Hi' },
          clear: [],
          lock: [],
          unlock: [],
          restore: [],
        },
      },
    })
    expect(calls[5].body).toEqual(profileEdit)
    expect(calls[6].signal).toBe(signal)
    expect(calls[7].body).toEqual(coverEdit)
    expect(calls[9].body).toEqual({ artworkId: 'art-1' })
    expect(calls[10].body).toEqual({ revision: 6, content: 'lyrics' })
    expect(calls[11].body).toEqual(writeback)
    expect(calls[11].timeoutMs).toBe(300_000)
    expect(calls[12].timeoutMs).toBe(1_000)
  })
})

describe('MiuskClient business methods', () => {
  test('use the authenticated fixed-endpoint transport and map API errors', async () => {
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/api/v1/albums?limit=10&offset=0')) {
        return jsonResponse({ items: [], total: 0, limit: 10, offset: 0 })
      }
      if (call.path.endsWith('/api/v1/albums/missing')) {
        return jsonResponse(
          { code: 'ALBUM_NOT_FOUND', message: 'Album not found', requestId: 'req-album' },
          404,
        )
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await expect(client.catalog.listGenres()).rejects.toMatchObject({
      status: 0,
      code: 'NOT_AUTHENTICATED',
    })
    expect(calls).toHaveLength(0)

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    const page = await client.catalog.queryAlbums({ limit: 10, offset: 0 })
    expect(page).toEqual({ items: [], total: 0, limit: 10, offset: 0 })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://music.example.com/miusk/api/v1/albums?limit=10&offset=0')
    expect(calls[0].authorization).toBe('Bearer access-1')
    expect(calls[0].init.credentials).toBe('omit')
    expect(calls[0].init.redirect).toBe('manual')

    let detailError: unknown
    try {
      await client.catalog.getAlbumDetail('missing')
    } catch (error) {
      detailError = error
    }
    expect(detailError).toBeInstanceOf(MiuskApiError)
    expect(detailError).toMatchObject({
      status: 404,
      code: 'ALBUM_NOT_FOUND',
      requestId: 'req-album',
    })

    expect('request' in client).toBe(false)
    expect('requestJson' in client).toBe(false)
  })

  test('single-flight refresh on 401 retries business requests once', async () => {
    const refreshGate = deferred<Response>()
    let albumCalls = 0
    let unauthorizedCalls = 0
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/api/v1/auth/refresh')) return refreshGate.promise
      if (/\/api\/v1\/albums\?/.test(call.path)) {
        albumCalls += 1
        if (call.authorization === 'Bearer access-1') {
          unauthorizedCalls += 1
          return unauthorized()
        }
        return jsonResponse({ items: [], total: 0, limit: 10, offset: 0 })
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    const first = client.catalog.queryAlbums({ limit: 10 })
    const second = client.catalog.queryAlbums({ limit: 10, offset: 0 })
    await waitFor(
      () =>
        unauthorizedCalls === 2 &&
        calls.some((call) => call.path.endsWith('/api/v1/auth/refresh')),
    )
    refreshGate.resolve(
      jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
    )

    await expect(first).resolves.toEqual({ items: [], total: 0, limit: 10, offset: 0 })
    await expect(second).resolves.toEqual({ items: [], total: 0, limit: 10, offset: 0 })
    expect(calls.filter((call) => call.path.endsWith('/api/v1/auth/refresh'))).toHaveLength(1)
    expect(albumCalls).toBe(4)
    expect(
      calls
        .filter((call) => /\/api\/v1\/albums\?/.test(call.path))
        .slice(-2)
        .every((call) => call.authorization === 'Bearer access-2'),
    ).toBe(true)
  })

  test('exposes collection operations on client.collection with 401 write retry only', async () => {
    let playCalls = 0
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/api/v1/auth/refresh')) {
        return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
      }
      if (call.path.endsWith('/api/v1/plays/history')) {
        playCalls += 1
        if (call.authorization === 'Bearer access-1') return unauthorized()
        return jsonResponse({ items: [] })
      }
      if (call.path.endsWith('/api/v1/playlists') && call.method === 'POST') {
        return jsonResponse({ code: 'INTERNAL_SERVER_ERROR', message: 'boom' }, 500)
      }
      if (call.path.endsWith('/api/v1/playlists/missing')) {
        return jsonResponse(
          { code: 'PLAYLIST_NOT_FOUND', message: 'Playlist not found', requestId: 'req-playlist' },
          404,
        )
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await expect(client.collection.getFavorites()).rejects.toMatchObject({
      status: 0,
      code: 'NOT_AUTHENTICATED',
    })
    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    const aborted = new AbortController()
    aborted.abort()
    await expect(
      client.collection.getFavorites({ signal: aborted.signal }),
    ).rejects.toMatchObject({ code: 'ABORTED' })
    expect(calls).toHaveLength(0)

    const request = {
      source: 'WEB' as const,
      expectedUserId: 'user-1',
      events: [{ eventId: 'event-1', trackId: 'track-1', playedAtMs: 1 }],
    }
    await expect(client.collection.submitPlayBatch(request)).resolves.toEqual({ items: [] })
    expect(playCalls).toBe(2)
    expect(calls.filter((call) => call.path.endsWith('/api/v1/auth/refresh'))).toHaveLength(1)
    const playRequests = calls.filter((call) => call.path.endsWith('/api/v1/plays/history'))
    expect(playRequests.map((call) => call.authorization)).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])
    expect(playRequests.every((call) => JSON.stringify(call.body) === JSON.stringify(request))).toBe(
      true,
    )

    calls.length = 0
    await expect(client.collection.createPlaylist({ name: 'Mix' })).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_SERVER_ERROR',
    })
    expect(calls.filter((call) => call.path.endsWith('/api/v1/playlists'))).toHaveLength(1)
    expect(calls.some((call) => call.path.endsWith('/api/v1/auth/refresh'))).toBe(false)

    await expect(client.collection.getPlaylistDetail('missing')).rejects.toMatchObject({
      status: 404,
      code: 'PLAYLIST_NOT_FOUND',
      requestId: 'req-playlist',
    })
    expect('request' in client.collection).toBe(false)
  })

  test('metadata writeback honors timeout and abort without automatic retry', async () => {
    let writeCalls = 0
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/api/v1/tracks/t1/writeback')) {
        writeCalls += 1
        return new Promise<Response>((_, reject) => {
          const signal = call.init.signal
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

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    await expect(
      client.metadata.writeTags(
        't1',
        { revision: 1, fields: ['title'] },
        { timeoutMs: 5 },
      ),
    ).rejects.toMatchObject({ status: 0, code: 'TIMEOUT' })
    expect(writeCalls).toBe(1)
    expect(calls.some((call) => call.path.endsWith('/api/v1/auth/refresh'))).toBe(false)

    const controller = new AbortController()
    const blocked = client.metadata.writeTags(
      't1',
      { revision: 1, fields: ['title'] },
      { timeoutMs: 1_000, signal: controller.signal },
    )
    await waitFor(() => writeCalls === 2)
    controller.abort()
    await expect(blocked).rejects.toMatchObject({ code: 'ABORTED' })
    expect(writeCalls).toBe(2)
  })

  test('rejects stale results after account switch and honors abort signals', async () => {
    const genresGate = deferred<Response>()
    const librariesGate = deferred<Response>()
    const favoritesGate = deferred<Response>()
    let loginCount = 0
    const { client, calls } = await connectFake((call) => {
      if (call.path.endsWith('/api/v1/auth/login')) {
        loginCount += 1
        return jsonResponse(
          loginCount === 1
            ? authResponse()
            : authResponse({
                accessToken: 'access-2',
                refreshToken: 'refresh-2',
                sessionId: 'session-2',
                user: userProfile('user-2', 'bob'),
              }),
        )
      }
      if (call.path.endsWith('/api/v1/genres')) return genresGate.promise
      if (call.path.endsWith('/api/v1/libraries')) return librariesGate.promise
      if (call.path.endsWith('/api/v1/favorites')) return favoritesGate.promise
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    const pendingGenres = client.catalog.listGenres()
    const pendingFavorites = client.collection.getFavorites()
    await waitFor(
      () =>
        calls.some((call) => call.path.endsWith('/api/v1/genres')) &&
        calls.some((call) => call.path.endsWith('/api/v1/favorites')),
    )
    await client.login({ username: 'bob', password: 'secret', deviceId: 'device-2' })
    genresGate.resolve(jsonResponse({ genres: [] }))
    favoritesGate.resolve(jsonResponse({ artists: [], albums: [], tracks: [] }))
    await expect(pendingGenres).rejects.toMatchObject({ code: 'STALE_SESSION' })
    await expect(pendingFavorites).rejects.toMatchObject({ code: 'STALE_SESSION' })

    const controller = new AbortController()
    const pendingLibraries = client.library.listLibraries({ signal: controller.signal })
    await waitFor(() => calls.some((call) => call.path.endsWith('/api/v1/libraries')))
    controller.abort()
    librariesGate.reject(new DOMException('Aborted', 'AbortError'))
    await expect(pendingLibraries).rejects.toMatchObject({ code: 'ABORTED' })
  })
})
