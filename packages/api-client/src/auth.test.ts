import { createAuthApi } from './auth'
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

function userProfile(overrides: Partial<UserProfileResponse> = {}): UserProfileResponse {
  return {
    id: 'user-1',
    username: 'alice',
    displayName: 'alice',
    email: null,
    role: 'ADMIN',
    permissions: ['LIBRARY_READ', 'USERS_MANAGE'],
    isActive: true,
    lastLoginAt: null,
    hasSubsonicPassword: false,
    hasAvatar: false,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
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

interface RecordedCall {
  url: string
  path: string
  method: string
  authorization: string | null
  body: unknown
}

async function connectAuthFake(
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
    return await handler(call, init)
  }
  const result = await connectMiuskServer('https://music.example.com/miusk', { fetch: fetchImpl })
  if (result.status !== 'connected') throw new Error(`expected connected, got ${result.status}`)
  calls.length = 0
  return { client: result.client, calls }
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

describe('auth request builders', () => {
  test('build fixed public and authenticated paths, bodies and unwrapped lists', async () => {
    const publicCalls: ApiRequest[] = []
    const authCalls: ApiRequest[] = []
    const status = { initialized: true, registrationEnabled: false }
    const auth = authResponse()
    const profile = userProfile()
    const sessions = [{ id: 'session-1', isCurrent: true, createdAt: 1, lastUsedAt: 2, expiresAt: 3 }]
    const apiKeys = [{ id: 'key-1', name: 'key', keyPrefix: 'mk_', createdAt: 1 }]
    const auditLogs = [
      {
        id: 'log-1',
        eventType: 'LOGIN_SUCCESS',
        success: true,
        createdAt: 1,
      },
    ]
    const publicTransport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        publicCalls.push(request)
        if (request.path.endsWith('/auth/status')) return status as T
        return auth as T
      },
    }
    const authTransport: MiuskTransport = {
      async request<T>(request: ApiRequest): Promise<T> {
        authCalls.push(request)
        if (request.path.endsWith('/auth/sessions')) return { sessions } as T
        if (request.path.endsWith('/auth/api-keys')) return { apiKeys } as T
        if (request.path.endsWith('/admin/users')) return { users: [profile] } as T
        if (request.path.includes('/admin/audit-logs?')) return { logs: auditLogs } as T
        if (request.path.endsWith('/auth/me')) return profile as T
        return {} as T
      },
    }
    const api = createAuthApi(authTransport, publicTransport)
    const signal = new AbortController().signal
    const adminCreate = {
      username: 'bob',
      password: 'secret-password',
      displayName: null,
      email: null,
      role: 'USER' as const,
      isActive: true,
    }
    const adminUpdate = { displayName: 'Bob', email: null, role: 'USER' as const, isActive: false }

    await api.getStatus({ signal })
    await api.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    await api.register({
      deviceId: 'device-1',
      username: 'alice',
      password: 'secret',
      displayName: null,
      email: null,
    })
    await api.getCurrentUser()
    await api.updateProfile({ displayName: 'Alice', email: null })
    await api.changePassword({ currentPassword: 'old-password', newPassword: 'new-password' })
    await api.logout()
    const returnedSessions = await api.listSessions()
    await api.revokeSession('session/1')
    await api.revokeOtherSessions()
    await api.getSubsonicStatus()
    await api.setSubsonicPassword({ password: null })
    await api.clearSubsonicPassword()
    const returnedKeys = await api.listApiKeys()
    await api.createApiKey({ name: 'key', expiresInDays: null })
    await api.revokeApiKey('key/1')
    const returnedUsers = await api.listAdminUsers()
    await api.adminCreateUser(adminCreate)
    await api.adminUpdateUser('user/1', adminUpdate)
    await api.adminResetPassword('user/1', { newPassword: 'newer-password' })
    await api.adminDeleteUser('user/1')
    const returnedLogs = await api.listAuditLogs()

    expect(publicCalls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/auth/status',
      'POST /api/v1/auth/login',
      'POST /api/v1/auth/register',
    ])
    expect(publicCalls[0].signal).toBe(signal)
    expect(publicCalls[1].body).toEqual({
      username: 'alice',
      password: 'secret',
      deviceId: 'device-1',
    })
    expect(authCalls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/v1/auth/me',
      'PATCH /api/v1/auth/me',
      'POST /api/v1/auth/change-password',
      'POST /api/v1/auth/logout',
      'GET /api/v1/auth/sessions',
      'DELETE /api/v1/auth/sessions/session%2F1',
      'POST /api/v1/auth/sessions/revoke-others',
      'GET /api/v1/auth/subsonic/status',
      'POST /api/v1/auth/subsonic/password',
      'DELETE /api/v1/auth/subsonic/password',
      'GET /api/v1/auth/api-keys',
      'POST /api/v1/auth/api-keys',
      'DELETE /api/v1/auth/api-keys/key%2F1',
      'GET /api/v1/admin/users',
      'POST /api/v1/admin/users',
      'PATCH /api/v1/admin/users/user%2F1',
      'POST /api/v1/admin/users/user%2F1/reset-password',
      'DELETE /api/v1/admin/users/user%2F1',
      'GET /api/v1/admin/audit-logs?limit=100&includeTokenRefresh=false',
    ])
    expect(authCalls[1].body).toEqual({ displayName: 'Alice', email: null })
    expect(returnedSessions).toBe(sessions)
    expect(returnedKeys).toBe(apiKeys)
    expect(returnedUsers).toEqual([profile])
    expect(returnedLogs).toBe(auditLogs)
  })
})

describe('MiuskClient auth methods', () => {
  test('keeps token-returning endpoints private and exposes only safe account methods', async () => {
    const { client, calls } = await connectAuthFake((call) => {
      if (call.path.endsWith('/auth/status')) {
        return jsonResponse({ initialized: true, registrationEnabled: true })
      }
      if (call.path.endsWith('/auth/register')) {
        return jsonResponse(authResponse({ user: userProfile({ id: 'user-2', username: 'new' }) }), 201)
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    expect('login' in client.auth).toBe(false)
    expect('register' in client.auth).toBe(false)
    expect('changePassword' in client.auth).toBe(false)
    await expect(client.auth.getStatus()).resolves.toEqual({
      initialized: true,
      registrationEnabled: true,
    })
    expect(calls[0].authorization).toBeNull()

    const registered = await client.register({
      deviceId: 'device-1',
      username: 'new',
      password: 'secret-password',
      displayName: null,
      email: null,
    })
    expect(registered.username).toBe('new')
    expect('accessToken' in registered).toBe(false)
    expect(client.isAuthenticated).toBe(true)
    expect(client.currentUser?.id).toBe('user-2')
    const registerCall = calls[calls.length - 1]!
    expect(registerCall.authorization).toBeNull()
    expect(registerCall.body).toEqual({
      deviceId: 'device-1',
      username: 'new',
      password: 'secret-password',
      displayName: null,
      email: null,
    })
  })

  test('changePassword keeps the session on business 401 and rotates tokens on success', async () => {
    const oldMeGate = deferred<Response>()
    let holdOldMe = false
    const { client, calls } = await connectAuthFake((call) => {
      if (call.path.endsWith('/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/auth/change-password')) {
        const body = call.body as { currentPassword?: string }
        if (call.authorization === 'Bearer access-1' && body?.currentPassword === 'old-password') {
          return jsonResponse(
            authResponse({
              accessToken: 'access-2',
              refreshToken: 'refresh-2',
              sessionId: 'session-2',
              user: userProfile({ displayName: 'Alice New' }),
            }),
          )
        }
        return jsonResponse(
          { code: 'INVALID_CREDENTIALS', message: 'Current password is incorrect', requestId: 'req-pw' },
          401,
        )
      }
      if (call.path.endsWith('/auth/me')) {
        if (call.authorization === 'Bearer access-1' && holdOldMe) {
          return oldMeGate.promise
        }
        return jsonResponse(
          call.authorization === 'Bearer access-2'
            ? userProfile({ displayName: 'Alice New' })
            : userProfile(),
        )
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0
    const losses: string[] = []
    client.onSessionLost((reason) => losses.push(reason))

    await expect(
      client.changePassword({ currentPassword: 'wrong-password', newPassword: 'new-password' }),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS', requestId: 'req-pw' })
    expect(calls.filter((call) => call.path.endsWith('/change-password'))).toHaveLength(1)
    expect(calls.some((call) => call.path.endsWith('/auth/refresh'))).toBe(false)
    expect(losses).toEqual([])
    expect(client.isAuthenticated).toBe(true)
    await expect(client.me()).resolves.toEqual(userProfile())

    calls.length = 0
    holdOldMe = true
    const oldMe = client.me()
    await waitFor(() => calls.some((call) => call.path.endsWith('/auth/me')))
    const changed = await client.changePassword({
      currentPassword: 'old-password',
      newPassword: 'new-password',
    })
    expect(changed.displayName).toBe('Alice New')
    expect('accessToken' in changed).toBe(false)
    expect(client.currentUser?.displayName).toBe('Alice New')
    expect(client.isAuthenticated).toBe(true)
    expect(losses).toEqual([])

    oldMeGate.resolve(jsonResponse(userProfile()))
    await expect(oldMe).rejects.toMatchObject({ code: 'STALE_SESSION' })

    calls.length = 0
    await expect(client.me()).resolves.toEqual(userProfile({ displayName: 'Alice New' }))
    expect(calls.find((call) => call.path.endsWith('/auth/me'))?.authorization).toBe('Bearer access-2')
  })

  test('updateProfile refreshes currentUser and revoking the current session clears local state', async () => {
    const { client, calls } = await connectAuthFake((call) => {
      if (call.path.endsWith('/auth/login')) return jsonResponse(authResponse())
      if (call.path.endsWith('/auth/me') && call.method === 'PATCH') {
        const body = call.body as { displayName?: string }
        return jsonResponse(userProfile({ displayName: body.displayName }))
      }
      if (call.path.endsWith('/auth/sessions')) {
        return jsonResponse({
          sessions: [
            { id: 'session-1', deviceId: 'd1', createdAt: 1, lastUsedAt: 2, expiresAt: 3, isCurrent: true },
            { id: 'session-2', deviceId: 'd2', createdAt: 1, lastUsedAt: 2, expiresAt: 3, isCurrent: false },
          ],
        })
      }
      if (call.path.endsWith('/auth/sessions/session-1') || call.path.endsWith('/auth/sessions/session-2')) {
        return jsonResponse({ message: 'Session revoked' })
      }
      if (call.path.endsWith('/auth/sessions/revoke-others')) {
        return jsonResponse({ revokedCount: 1 })
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    calls.length = 0

    const updated = await client.updateProfile({ displayName: 'Alice Updated' })
    expect(updated.displayName).toBe('Alice Updated')
    expect(client.currentUser?.displayName).toBe('Alice Updated')
    updated.displayName = 'detached'
    expect(client.currentUser?.displayName).toBe('Alice Updated')
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      displayName: 'Alice Updated',
    })

    const sessions = await client.auth.listSessions()
    expect(sessions).toHaveLength(2)
    const losses: string[] = []
    client.onSessionLost((reason) => losses.push(reason))
    await client.auth.revokeSession('session-2')
    expect(losses).toEqual([])
    expect(client.isAuthenticated).toBe(true)
    await expect(client.auth.revokeOtherSessions()).resolves.toEqual({ revokedCount: 1 })

    await client.auth.revokeSession('session-1')
    expect(losses).toEqual(['revoked'])
    expect(client.isAuthenticated).toBe(false)
    expect(client.currentUser).toBeNull()
    await expect(client.me()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' })
  })
})
