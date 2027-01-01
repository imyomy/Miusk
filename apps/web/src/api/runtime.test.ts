import { describe, expect, test } from 'bun:test'
import type { AuthResponse, UserProfileResponse } from '@miusk/shared'
import type { ProbeFetch } from '@miusk/api-client'
import { createConnectionRuntime } from './runtime'
import { clearImageUrlStore, getImageUrlStore } from './media'
import {
  getScopedStorageKey,
  readPersistedServerUrl,
  readRefreshSession,
  readServerDeviceId,
  saveRefreshSession,
  type StorageLike,
} from './storage'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function serverInfo(versions = [1]) {
  return { service: 'miusk', nativeApi: { supportedMajorVersions: versions } }
}

function createMemoryStorage() {
  const map = new Map<string, string>()
  const storage: StorageLike = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
  return { storage, map }
}

function userProfile(overrides: Partial<UserProfileResponse> = {}): UserProfileResponse {
  return {
    id: 'user-1',
    username: 'alice',
    displayName: 'alice',
    email: null,
    role: 'USER',
    permissions: ['LIBRARY_READ'],
    isActive: true,
    lastLoginAt: null,
    hasSubsonicPassword: false,
    hasAvatar: false,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
}

function authResponse(): AuthResponse {
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpiresIn: 2592000,
    sessionId: 'session-1',
    user: userProfile(),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error('condition was not met')
}

function createProbeFetch(kinds: Record<string, string> = {}) {
  const requested: string[] = []
  const fetchImpl: ProbeFetch = async (input) => {
    requested.push(input)
    const url = new URL(input)
    if (!url.pathname.endsWith('/api/info')) return json({ code: 'NOT_FOUND' }, 404)
    const kind = kinds[url.host] ?? 'compatible'
    if (kind === 'network') throw new TypeError('fetch failed')
    if (kind === 'redirect') {
      return new Response(null, { status: 302, headers: { Location: 'https://evil.example' } })
    }
    if (kind === 'not-miusk') return json({ service: 'other' })
    if (kind === 'incompatible') return json(serverInfo([2]))
    return json(serverInfo())
  }
  return { fetchImpl, requested }
}

describe('web API connection runtime', () => {
  test('restores a tab session once, persists the rotated token, and clears it on logout', async () => {
    const origin = 'https://music.example.com'
    const local = createMemoryStorage()
    const tab = createMemoryStorage()
    const restoredTokens: string[] = []
    const options = {
      origin,
      storage: local.storage,
      sessionStorage: tab.storage,
      fetch: (async (input, init) => {
        const { pathname } = new URL(input)
        if (pathname === '/api/info') return json(serverInfo())
        if (pathname.endsWith('/login')) return json(authResponse())
        if (pathname.endsWith('/refresh')) {
          restoredTokens.push(JSON.parse(String(init?.body)).refreshToken)
          expect(new Headers(init?.headers).has('authorization')).toBe(false)
          return json({ ...authResponse(), accessToken: 'access-2', refreshToken: 'refresh-2' })
        }
        return json({ message: 'Logged out' })
      }) satisfies ProbeFetch,
    }

    const first = createConnectionRuntime(options)
    const initial = await first.initialize()
    if (initial.status !== 'ready') throw new Error('expected ready')
    await initial.connection.client.login({ username: 'alice', password: 'pw' })
    expect(readRefreshSession(tab.storage, origin)?.refreshToken).toBe('refresh-1')
    expect([...tab.map.values()].join()).not.toContain('access-1')
    expect([...local.map.values()].join()).not.toContain('refresh-1')
    first.dispose()

    const second = createConnectionRuntime(options)
    const [restored, concurrent] = await Promise.all([second.initialize(), second.initialize()])
    if (restored.status !== 'ready') throw new Error('expected ready')
    expect(concurrent).toBe(restored)
    expect(restored.connection.client.currentUser?.id).toBe('user-1')
    expect(restoredTokens).toEqual(['refresh-1'])
    expect(readRefreshSession(tab.storage, origin)?.refreshToken).toBe('refresh-2')
    await second.logout()
    expect(tab.map.size).toBe(0)
    second.dispose()
  })

  test('a temporary restoration failure keeps the retryable session', async () => {
    const tab = createMemoryStorage()
    let unavailable = true
    const options = {
      origin: 'https://music.example.com',
      storage: null,
      sessionStorage: tab.storage,
      fetch: async (url: string) => {
        if (url.endsWith('/info')) return json(serverInfo())
        if (url.endsWith('/refresh') && unavailable) return json({ code: 'RATE_LIMITED' }, 429)
        return json(authResponse())
      },
    }
    const first = createConnectionRuntime(options)
    const state = await first.initialize()
    if (state.status !== 'ready') throw new Error('expected ready')
    await state.connection.client.login({ username: 'alice', password: 'pw' })
    first.dispose()
    const next = createConnectionRuntime(options)
    expect((await next.initialize()).status).toBe('error')
    expect(readRefreshSession(tab.storage)?.refreshToken).toBe('refresh-1')
    unavailable = false
    expect((await next.initialize()).connection?.client.isAuthenticated).toBe(true)
    next.dispose()
  })

  test('a copied tab cannot steal an active Web Lock or leak revision keys into localStorage', async () => {
    const local = createMemoryStorage()
    const tab = createMemoryStorage()
    const copy = createMemoryStorage()
    const origin = 'https://music.example.com'
    const heldLocks = new Set<string>()
    const locks = {
      request: (async (
        name: string,
        optionsOrCallback: LockOptions | LockGrantedCallback,
        maybeCallback?: LockGrantedCallback,
      ) => {
        const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback!
        if (heldLocks.has(name)) return await callback(null)
        heldLocks.add(name)
        try {
          return await callback({ name, mode: 'exclusive' })
        } finally {
          heldLocks.delete(name)
        }
      }) as LockManager['request'],
    }
    let refreshes = 0
    const fetch: ProbeFetch = async (url) => {
      if (url.endsWith('/info')) return json(serverInfo())
      if (url.endsWith('/refresh')) {
        refreshes++
        return json({ ...authResponse(), refreshToken: 'new-token' })
      }
      return json(authResponse())
    }
    const start = (sessionStorage: StorageLike) =>
      createConnectionRuntime({ origin, storage: local.storage, sessionStorage, locks, fetch })

    const first = start(tab.storage)
    const state = await first.initialize()
    if (state.status !== 'ready') throw new Error('expected ready')
    await state.connection.client.login({ username: 'alice', password: 'pw' })
    // Never write session revision keys into localStorage.
    expect(local.map.size).toBe(0)
    for (const [key, value] of tab.map) copy.storage.setItem(key, value)

    // While first tab holds the Web Lock, a copied tab drops its copied session without calling /refresh.
    const copied = start(copy.storage)
    const copiedState = await copied.initialize()
    expect(copiedState.connection?.client.isAuthenticated).toBe(false)
    expect(refreshes).toBe(0)
    expect(copy.map.size).toBe(0)
    copied.dispose()

    // Another tab selecting a different server does not redirect the original tab's saved session.
    const other = start(createMemoryStorage().storage)
    await other.selectServer('https://other.example.com')
    other.dispose()
    first.dispose()

    const restored = start(tab.storage)
    const restoredState = await restored.initialize()
    expect(restoredState.connection?.serverUrl).toBe(origin)
    expect(restoredState.connection?.client.isAuthenticated).toBe(true)
    expect(refreshes).toBe(1)
    restored.dispose()
  })

  test('does not send a saved refresh token to another server and drops rejected sessions', async () => {
    const origin = 'https://music.example.com'
    const tab = createMemoryStorage()
    const refreshRequests: string[] = []
    const fetch: ProbeFetch = async (input) => {
      const { pathname } = new URL(input)
      if (pathname === '/api/info') return json(serverInfo())
      if (pathname.endsWith('/login')) return json(authResponse())
      refreshRequests.push(input)
      return json({ code: 'INVALID_REFRESH_TOKEN' }, 401)
    }
    const options = { origin, storage: null, sessionStorage: tab.storage, fetch }
    const first = createConnectionRuntime(options)
    const initial = await first.initialize()
    if (initial.status !== 'ready') throw new Error('expected ready')
    await initial.connection.client.login({ username: 'alice', password: 'pw' })
    first.dispose()

    const rejected = createConnectionRuntime(options)
    const state = await rejected.initialize()
    if (state.status !== 'ready') throw new Error('expected ready')
    expect(state.connection.client.isAuthenticated).toBe(false)
    expect(tab.map.size).toBe(0)
    expect(refreshRequests).toEqual([`${origin}/api/v1/auth/refresh`])
    await state.connection.client.login({ username: 'alice', password: 'pw' })
    const switched = await rejected.selectServer('https://other.example.com')
    if (switched.status !== 'ready') throw new Error('expected ready')
    expect(switched.connection.client.isAuthenticated).toBe(false)
    expect(refreshRequests).toHaveLength(1)
    expect(tab.map.size).toBe(0)
    rejected.dispose()
  })

  test('uses same-origin by default, VITE config and explicit selection with subpath preserved', async () => {
    const { storage, map } = createMemoryStorage()
    const { fetchImpl } = createProbeFetch()

    const sameOrigin = createConnectionRuntime({
      storage,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
    })
    let snapshot = await sameOrigin.initialize()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://app.example.com')
    expect(snapshot.connection.source).toBe('same-origin')
    expect(readPersistedServerUrl(storage)).toBeNull()
    const deviceId = sameOrigin.getDeviceId()
    expect(readPersistedServerUrl(storage)).toBeNull()
    expect(readServerDeviceId(storage, 'https://app.example.com')).toBe(deviceId)
    sameOrigin.dispose()

    const configured = createConnectionRuntime({
      storage,
      origin: 'https://app.example.com',
      env: { VITE_MIUSK_SERVER_URL: 'https://music.example.com/miusk/' },
      fetch: fetchImpl,
    })
    snapshot = await configured.initialize()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://music.example.com/miusk')
    expect(snapshot.connection.source).toBe('configured')
    expect(readPersistedServerUrl(storage)).toBeNull()
    configured.dispose()

    const selected = createConnectionRuntime({
      storage,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
    })
    snapshot = await selected.selectServer('https://music.example.com/miusk/')
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://music.example.com/miusk')
    expect(snapshot.connection.source).toBe('selected')
    expect(readPersistedServerUrl(storage)).toBe('https://music.example.com/miusk')
    expect([...map.keys()]).not.toContain('query')
    selected.dispose()

    const reloaded = createConnectionRuntime({
      storage,
      origin: 'https://app.example.com',
      env: { VITE_MIUSK_SERVER_URL: 'https://other.example.com/miusk' },
      fetch: fetchImpl,
    })
    snapshot = await reloaded.initialize()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://music.example.com/miusk')
    expect(snapshot.connection.source).toBe('selected')
    snapshot = await reloaded.useDefaultServer()
    expect(readPersistedServerUrl(storage)).toBeNull()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://other.example.com/miusk')
    expect(snapshot.connection.source).toBe('configured')
    reloaded.dispose()
  })

  test('isolates per-server device ids and scoped storage keys without persisting tokens', async () => {
    const { storage, map } = createMemoryStorage()
    const { fetchImpl } = createProbeFetch()
    const ids = [
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]
    const runtime = createConnectionRuntime({
      storage,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
      generateDeviceId: () => {
        const id = ids.shift()
        if (!id) throw new Error('unexpected device id generation')
        return id
      },
    })

    await runtime.selectServer('https://a.example.com/music')
    const idA = runtime.getDeviceId()
    const scopeA1 = runtime.getStorageScope('user-1')!
    const scopeA2 = runtime.getStorageScope('user-2')!
    expect(scopeA1.key('queue')).toBe(
      getScopedStorageKey('https://a.example.com/music', 'user-1', 'queue'),
    )
    expect(scopeA1.key('queue')).not.toBe(scopeA2.key('queue'))

    await runtime.selectServer('https://b.example.com')
    const idB = runtime.getDeviceId()
    expect(idB).not.toBe(idA)
    expect(readServerDeviceId(storage, 'https://a.example.com/music')).toBe(idA)
    expect(readServerDeviceId(storage, 'https://b.example.com')).toBe(idB)
    const scopeB = runtime.getStorageScope('user-1')!
    expect(scopeB.key('queue')).not.toBe(scopeA1.key('queue'))

    await runtime.selectServer('https://a.example.com/music')
    expect(runtime.getDeviceId()).toBe(idA)
    for (const value of map.values()) {
      expect(value).not.toContain('access-')
      expect(value).not.toContain('refresh-')
    }
    runtime.dispose()
  })

  test('reports mixed content, invalid URLs, version mismatch and network errors clearly', async () => {
    const { fetchImpl, requested } = createProbeFetch({
      'incompatible.example.com': 'incompatible',
      'redirect.example.com': 'redirect',
      'not-miusk.example.com': 'not-miusk',
      'down.example.com': 'network',
    })
    const runtime = createConnectionRuntime({
      storage: null,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
    })

    let snapshot = await runtime.selectServer('http://music.example.com')
    expect(snapshot.status).toBe('error')
    if (snapshot.status === 'error') {
      expect(snapshot.error.kind).toBe('mixed-content')
      expect(snapshot.error.message).toContain('HTTPS')
    }
    expect(requested).toHaveLength(0)

    snapshot = await runtime.selectServer('not-a-url')
    expect(snapshot.status).toBe('error')
    if (snapshot.status === 'error') expect(snapshot.error.kind).toBe('invalid-url')

    snapshot = await runtime.selectServer('https://incompatible.example.com')
    expect(snapshot.status).toBe('error')
    if (snapshot.status === 'error') {
      expect(snapshot.error.kind).toBe('incompatible')
      if (snapshot.error.kind === 'incompatible') {
        expect(snapshot.error.supportedClientMajorVersions).toEqual([1])
        expect(snapshot.error.supportedServerMajorVersions).toEqual([2])
        expect(snapshot.error.message).toContain('不兼容')
        expect(snapshot.error.message).not.toContain('原生 API')
      }
    }

    snapshot = await runtime.selectServer('https://redirect.example.com')
    expect(snapshot.status).toBe('error')
    if (snapshot.status === 'error') {
      expect(snapshot.error.kind).toBe('unsupported')
      if (snapshot.error.kind === 'unsupported') expect(snapshot.error.reason).toBe('redirect')
      expect(snapshot.error.message).not.toContain('HTTP ')
    }

    snapshot = await runtime.selectServer('https://not-miusk.example.com')
    expect(snapshot.status).toBe('error')
    if (snapshot.status === 'error' && snapshot.error.kind === 'unsupported') {
      expect(snapshot.error.reason).toBe('not-miusk')
      expect(snapshot.error.message).not.toContain('HTTP ')
    }

    snapshot = await runtime.selectServer('https://down.example.com')
    expect(snapshot.status).toBe('error')
    if (snapshot.status === 'error') {
      expect(snapshot.error.kind).toBe('network-error')
      expect(snapshot.error.message).not.toContain('CORS')
    }

    runtime.dispose()
    await expect(runtime.selectServer('https://app.example.com')).rejects.toThrow('disposed')
  })

  test('discards stale results, disposes old clients and isolates dispose during probes', async () => {
    const gates = new Map<string, ReturnType<typeof deferred<Response>>>()
    const fetchImpl: ProbeFetch = async (input) => {
      const url = new URL(input)
      if (!url.pathname.endsWith('/api/info')) return json({ code: 'NOT_FOUND' }, 404)
      const gate = gates.get(url.host)
      if (gate) return gate.promise
      return json(serverInfo())
    }
    gates.set('a.example.com', deferred<Response>())
    gates.set('b.example.com', deferred<Response>())
    const runtime = createConnectionRuntime({
      storage: null,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
    })

    const first = runtime.selectServer('https://a.example.com')
    const second = runtime.selectServer('https://b.example.com')
    gates.get('b.example.com')!.resolve(json(serverInfo()))
    await second
    let snapshot = runtime.getSnapshot()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://b.example.com')
    const clientB = snapshot.connection.client

    gates.get('a.example.com')!.resolve(json(serverInfo()))
    await first
    snapshot = runtime.getSnapshot()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection.serverUrl).toBe('https://b.example.com')

    gates.set('c.example.com', deferred<Response>())
    const pendingC = runtime.selectServer('https://c.example.com')
    await expect(clientB.me()).rejects.toMatchObject({ code: 'CLIENT_DISPOSED' })
    runtime.dispose()
    gates.get('c.example.com')!.resolve(json(serverInfo()))
    await pendingC
    expect(runtime.getSnapshot().status).toBe('idle')
  })

  test('logout on an old connection cannot clear a newer connection', async () => {
    const logoutGate = deferred<Response>()
    const calls: string[] = []
    const fetchImpl: ProbeFetch = async (input) => {
      const url = new URL(input)
      calls.push(url.pathname)
      if (url.pathname.endsWith('/api/info')) return json(serverInfo())
      if (url.pathname.endsWith('/api/v1/auth/login')) return json(authResponse())
      if (url.pathname.endsWith('/api/v1/auth/logout')) return logoutGate.promise
      return json({ code: 'NOT_FOUND' }, 404)
    }
    const runtime = createConnectionRuntime({
      storage: null,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
    })

    await runtime.selectServer('https://old.example.com')
    const oldConnection = runtime.getSnapshot()
    if (oldConnection.status !== 'ready') throw new Error('expected ready')
    await oldConnection.connection.client.login({
      username: 'alice',
      password: 'pw',
      deviceId: 'device-1',
    })
    const logoutPromise = runtime.logout()
    await waitFor(() => calls.some((path) => path.endsWith('/api/v1/auth/logout')))

    const switched = await runtime.selectServer('https://new.example.com')
    expect(switched.status).toBe('ready')
    if (switched.status !== 'ready') return
    expect(switched.connection.serverUrl).toBe('https://new.example.com')

    logoutGate.resolve(json({ message: 'Logged out' }))
    await logoutPromise
    const snapshot = runtime.getSnapshot()
    expect(snapshot.status).toBe('ready')
    if (snapshot.status !== 'ready') return
    expect(snapshot.connection).toBe(switched.connection)
    expect(snapshot.connection.serverUrl).toBe('https://new.example.com')
    runtime.dispose()
  })

  test('logout clears local state synchronously and a slow remote response cannot clear a same-client re-login', async () => {
    const logoutGate = deferred<Response>()
    const calls: string[] = []
    const fetchImpl: ProbeFetch = async (input, init) => {
      const url = new URL(input)
      calls.push(url.pathname)
      if (url.pathname.endsWith('/api/info')) return json(serverInfo())
      if (url.pathname.endsWith('/api/v1/auth/login')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { username?: string }
        const user = body.username === 'bob'
          ? userProfile({ id: 'user-2', username: 'bob' })
          : userProfile()
        return json({
          ...authResponse(),
          sessionId: body.username === 'bob' ? 'session-2' : 'session-1',
          user,
        })
      }
      if (url.pathname.endsWith('/api/v1/auth/logout')) return logoutGate.promise
      if (url.pathname.includes('/api/v1/artworks/')) {
        return new Response(new Blob(['image'], { type: 'image/png' }), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        })
      }
      return json({ code: 'NOT_FOUND' }, 404)
    }
    const runtime = createConnectionRuntime({
      storage: null,
      origin: 'https://app.example.com',
      env: {},
      fetch: fetchImpl,
    })

    await runtime.selectServer('https://music.example.com')
    const ready = runtime.getSnapshot()
    if (ready.status !== 'ready') throw new Error('expected ready')
    const client = ready.connection.client
    await client.login({ username: 'alice', password: 'pw', deviceId: 'device-1' })
    const oldLease = getImageUrlStore(client.media).artwork('old-cover', 128)
    await oldLease.url

    let emits = 0
    runtime.subscribe(() => {
      emits += 1
    })
    const logoutPromise = runtime.logout()
    expect(emits).toBe(1)

    await client.login({ username: 'bob', password: 'pw', deviceId: 'device-1' })
    expect(client.isAuthenticated).toBe(true)
    expect(client.currentUser?.username).toBe('bob')

    const reacquired = getImageUrlStore(client.media).artwork('old-cover', 128)
    await reacquired.url
    expect(calls.filter((path) => path.includes('/api/v1/artworks/old-cover'))).toHaveLength(2)
    expect(await reacquired.url).not.toBe(await oldLease.url)
    reacquired.release()
    oldLease.release()

    const newLease = getImageUrlStore(client.media).artwork('new-cover', 128)
    await newLease.url
    expect(calls.filter((path) => path.includes('/api/v1/artworks/new-cover'))).toHaveLength(1)

    logoutGate.resolve(json({ message: 'Logged out' }))
    await logoutPromise
    expect(emits).toBe(2)
    expect(client.isAuthenticated).toBe(true)
    expect(client.currentUser?.username).toBe('bob')

    const sharedLease = getImageUrlStore(client.media).artwork('new-cover', 128)
    await sharedLease.url
    expect(calls.filter((path) => path.includes('/api/v1/artworks/new-cover'))).toHaveLength(1)
    expect(await sharedLease.url).toBe(await newLease.url)
    sharedLease.release()
    newLease.release()
    clearImageUrlStore(client.media)
    runtime.dispose()
  })

  test('retry() targets the failed manual server instead of falling back to the default', async () => {
    const { storage } = createMemoryStorage()
    const requested: string[] = []
    let failSecond = true
    const fetchImpl: ProbeFetch = async (input) => {
      requested.push(input)
      const url = new URL(input)
      if (url.host === 'second.example.com' && failSecond) {
        throw new TypeError('fetch failed')
      }
      return json(serverInfo())
    }
    const runtime = createConnectionRuntime({
      storage,
      origin: 'https://default.example.com',
      env: {},
      fetch: fetchImpl,
    })

    const failed = await runtime.selectServer('https://second.example.com')
    expect(failed.status).toBe('error')
    expect(readPersistedServerUrl(storage)).toBeNull()

    failSecond = false
    const retried = await runtime.retry()
    expect(retried.status).toBe('ready')
    if (retried.status === 'ready') {
      expect(retried.connection.serverUrl).toBe('https://second.example.com')
    }
    expect(readPersistedServerUrl(storage)).toBe('https://second.example.com')
    expect(requested).toEqual([
      'https://second.example.com/api/info',
      'https://second.example.com/api/info',
    ])
    runtime.dispose()
  })

  test('retry() preserves saved session restore after an initial transient error', async () => {
    const tab = createMemoryStorage()
    const origin = 'https://music.example.com'
    let failProbe = true
    const fetchImpl: ProbeFetch = async (input) => {
      const { pathname } = new URL(input)
      if (pathname === '/api/info') {
        if (failProbe) throw new TypeError('fetch failed')
        return json(serverInfo())
      }
      if (pathname.endsWith('/login')) return json(authResponse())
      if (pathname.endsWith('/refresh')) {
        return json({ ...authResponse(), accessToken: 'access-2', refreshToken: 'refresh-2' })
      }
      return json({ code: 'NOT_FOUND' }, 404)
    }

    failProbe = false
    const first = createConnectionRuntime({ origin, storage: null, sessionStorage: tab.storage, fetch: fetchImpl })
    const ready = await first.initialize()
    if (ready.status !== 'ready') throw new Error('expected ready')
    await ready.connection.client.login({ username: 'alice', password: 'pw' })
    first.dispose()

    failProbe = true
    const second = createConnectionRuntime({ origin, storage: null, sessionStorage: tab.storage, fetch: fetchImpl })
    const failed = await second.initialize()
    expect(failed.status).toBe('error')
    expect(readRefreshSession(tab.storage, origin)?.refreshToken).toBe('refresh-1')

    failProbe = false
    const retried = await second.retry()
    expect(retried.status).toBe('ready')
    if (retried.status === 'ready') {
      expect(retried.userId).toBe('user-1')
      expect(retried.connection.client.isAuthenticated).toBe(true)
    }
    expect(readRefreshSession(tab.storage, origin)?.refreshToken).toBe('refresh-2')
    second.dispose()
  })
})

describe('desktop connection runtime', () => {
  const options = {
    env: {},
    origin: 'miusk://app',
    isDesktop: true,
    storage: null,
    sessionStorage: null,
  }
  const saved = {
    serverUrl: 'https://saved.example',
    sessionId: 'session-1',
    userId: 'user-1',
    refreshToken: 'refresh-1',
  }

  test('first launch and returning to an unconfigured default stay idle without probing', async () => {
    for (const config of [options, { ...options, origin: 'http://localhost' }, { ...options, isDesktop: false }]) {
      const { fetchImpl, requested } = createProbeFetch()
      const runtime = createConnectionRuntime({ ...config, fetch: fetchImpl })
      const idle = { status: 'idle', connection: null, targetUrl: null, error: null }
      expect(await runtime.initialize()).toEqual(idle)
      expect(requested).toEqual([])
      await runtime.selectServer(saved.serverUrl)
      expect(await runtime.useDefaultServer()).toEqual(idle)
      expect(requested).toEqual([saved.serverUrl + '/api/info'])
      runtime.dispose()
    }
  })

  test('automatically connects to the desktop default', async () => {
    const { fetchImpl, requested } = createProbeFetch()
    const runtime = createConnectionRuntime({
      ...options, defaultServerUrl: '  https://music.example  ', fetch: fetchImpl,
    })
    expect((await runtime.initialize()).connection?.source).toBe('configured')
    expect(requested).toEqual(['https://music.example/api/info'])
    runtime.dispose()
  })

  test('desktop discards legacy tab credentials and uses only its own store', async () => {
    const tab = createMemoryStorage()
    saveRefreshSession(tab.storage, saved.serverUrl, saved)
    let loaded = false
    const runtime = createConnectionRuntime({
      ...options,
      sessionStorage: tab.storage,
      desktopSession: {
        async load() {
          loaded = true
          return null
        },
        async save() { return true },
        async clear() {},
      },
      fetch: async (url) => json(url.endsWith('/info') ? serverInfo() : authResponse()),
    })
    expect((await runtime.initialize()).status).toBe('idle')
    expect(loaded).toBe(true)
    expect(readRefreshSession(tab.storage)).toBeNull()
    runtime.dispose()
  })

  for (const action of ['logout', 'switch', 'invalid'] as const) {
    test(`restores once and clears desktop credentials on ${action}`, async () => {
      const tab = createMemoryStorage()
      const writes: unknown[] = []
      const requests: string[] = []
      let loads = 0
      const runtime = createConnectionRuntime({
        ...options,
        defaultServerUrl: 'https://other.example',
        sessionStorage: action === 'switch' ? null : tab.storage,
        desktopSession: {
          async load() {
            loads++
            return { ...saved, serverUrl: saved.serverUrl + '/' }
          },
          async save(value) { writes.push(value); return true },
          async clear() { writes.push(null) },
        },
        async fetch(url, init) {
          if (url.endsWith('/info')) return json(serverInfo())
          if (url.endsWith('/refresh')) {
            requests.push(new URL(url).origin, JSON.parse(String(init?.body)).refreshToken)
            if (action === 'invalid') return json({ code: 'INVALID_REFRESH_TOKEN' }, 401)
            return json({ ...authResponse(), refreshToken: 'rotated' })
          }
          return json({ message: 'Logged out' })
        },
      })
      const [result, concurrent] = await Promise.all([runtime.initialize(), runtime.initialize()])
      expect(concurrent).toBe(result)
      expect(loads).toBe(1)
      expect(requests).toEqual([saved.serverUrl, saved.refreshToken])
      expect(result.connection?.client.isAuthenticated).toBe(action !== 'invalid')
      if (action !== 'invalid') {
        expect(writes).toEqual([{ ...saved, refreshToken: 'rotated' }])
        if (action === 'logout') {
          expect(readRefreshSession(tab.storage)).toBeNull()
          await runtime.logout()
        } else {
          await runtime.selectServer('https://other.example')
        }
      }
      expect(writes.at(-1)).toBeNull()
      expect(readRefreshSession(tab.storage)).toBeNull()
      runtime.dispose()
    })
  }

  test('logout waits for local removal and reports failure even after a save warning', async () => {
    const removal = deferred<void>()
    const warnings: string[] = []
    const runtime = createConnectionRuntime({
      ...options,
      onSessionWarning: message => warnings.push(message),
      desktopSession: {
        async load() { return saved },
        async save() { throw Error('disk full') },
        async clear() {
          await removal.promise
          throw Error('read only')
        },
      },
      async fetch(url) {
        if (url.endsWith('/info')) return json(serverInfo())
        if (url.endsWith('/refresh')) return json(authResponse())
        return json({ message: 'offline' }, 503)
      },
    })
    const { connection } = await runtime.initialize()
    expect(connection?.client.isAuthenticated).toBe(true)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('无法安全保存')
    let finished = false
    const logout = runtime.logout().finally(() => { finished = true })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(connection?.client.isAuthenticated).toBe(false)
    expect(finished).toBe(false)
    removal.resolve()
    expect((await logout).remoteLogout).toBe('failed')
    expect(warnings).toHaveLength(2)
    expect(warnings[1]).toContain('无法清除')
    runtime.dispose()
  })

  test('unreadable desktop credentials warn without blocking server initialization', async () => {
    const warnings: string[] = []
    const runtime = createConnectionRuntime({
      ...options,
      defaultServerUrl: saved.serverUrl,
      onSessionWarning: message => warnings.push(message),
      desktopSession: {
        async load() { throw Error(saved.refreshToken) },
        async save() { return true },
        async clear() {},
      },
      fetch: createProbeFetch().fetchImpl,
    })
    const result = await runtime.initialize()
    expect(result.connection?.client.isAuthenticated).toBe(false)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('无法读取')
    expect(warnings[0]).not.toContain(saved.refreshToken)
    runtime.dispose()
  })

  test('a late desktop load cannot override a manual server selection', async () => {
    const loading = deferred<typeof saved>()
    const { fetchImpl, requested } = createProbeFetch()
    const runtime = createConnectionRuntime({
      ...options,
      desktopSession: {
        load: () => loading.promise,
        async save() { return true },
        async clear() {},
      },
      fetch: fetchImpl,
    })
    const pending = runtime.initialize()
    const selected = await runtime.selectServer('https://other.example')
    loading.resolve(saved)
    expect(await pending).toBe(selected)
    expect(requested).toEqual(['https://other.example/api/info'])
    runtime.dispose()
  })
})
