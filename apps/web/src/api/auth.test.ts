import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AuthResponse, UserProfileResponse } from '@miusk/shared'
import { getAuthStatus, getCurrentUser } from './auth'
import { getApiClient } from './client'
import { getConnectionRuntime } from './runtime'

const user: UserProfileResponse = {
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
}

function authResponse(accessToken = 'access-1'): AuthResponse {
  return {
    accessToken,
    refreshToken: 'refresh-1',
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpiresIn: 2592000,
    sessionId: 'session-1',
    user,
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

type MeMode = 'ok' | 'network' | 'terminal'

let meMode: MeMode = 'ok'
let meCalls = 0
let refreshCalls = 0
const originalFetch = globalThis.fetch

beforeAll(() => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.pathname.endsWith('/api/info')) {
      return json({ service: 'miusk', nativeApi: { supportedMajorVersions: [1] } })
    }
    if (url.pathname.endsWith('/api/v1/auth/login')) {
      return json(authResponse())
    }
    if (url.pathname.endsWith('/api/v1/auth/refresh')) {
      refreshCalls += 1
      return json(authResponse('access-2'))
    }
    if (url.pathname.endsWith('/api/v1/auth/me')) {
      meCalls += 1
      if (meMode === 'network') throw new TypeError('offline')
      if (meMode === 'terminal') {
        return json(
          { code: 'UNAUTHORIZED', message: 'Revoked', requestId: 'req-terminal' },
          401,
        )
      }
      return json(user)
    }
    return json({ code: 'NOT_FOUND', message: 'Not found' }, 404)
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = originalFetch
  getConnectionRuntime().dispose()
})

test('unconfigured clients stay idle and let the login page request a server', async () => {
  await expect(getCurrentUser()).resolves.toBeNull()
  await expect(getAuthStatus()).resolves.toEqual({
    status: null,
    backendUnavailable: true,
    error: '请先连接服务器',
  })
  expect(getConnectionRuntime().getSnapshot().status).toBe('idle')
})

test('connected but unauthenticated client resolves to null without calling /me', async () => {
  const runtime = getConnectionRuntime()
  await runtime.selectServer('https://music.example.com')
  meCalls = 0

  await expect(getCurrentUser()).resolves.toBeNull()
  expect(meCalls).toBe(0)
})

test('logged-in network errors stay errors while terminal 401 clears the session', async () => {
  const runtime = getConnectionRuntime()
  await runtime.selectServer('https://music.example.com')
  const client = await getApiClient()
  await client.login({ username: 'alice', password: 'secret', deviceId: runtime.getDeviceId() })
  const snapshot = runtime.getSnapshot()
  expect(snapshot.status).toBe('ready')
  if (snapshot.status !== 'ready') return
  expect(snapshot.connection.client.isAuthenticated).toBe(true)

  meMode = 'network'
  await expect(getCurrentUser()).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  expect(snapshot.connection.client.isAuthenticated).toBe(true)

  meMode = 'ok'
  await expect(getCurrentUser()).resolves.toEqual(user)

  meMode = 'terminal'
  refreshCalls = 0
  meCalls = 0
  await expect(getCurrentUser()).resolves.toBeNull()
  expect(refreshCalls).toBe(1)
  expect(snapshot.connection.client.isAuthenticated).toBe(false)
})
