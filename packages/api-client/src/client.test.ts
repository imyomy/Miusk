import { describe, expect, test } from 'bun:test'
import type { AuthResponse, UserProfileResponse } from '@miusk/shared'
import {
  MiuskApiError,
  connectMiuskServer,
  type ProbeFetch,
} from './index'

interface RecordedCall {
  url: string
  method: string
  init: RequestInit
  headers: Record<string, string>
  authorization: string | null
  body: unknown
}

type Handler = (call: RecordedCall) => Response | Promise<Response>

interface RouteHandlers {
  login?: Handler
  me?: Handler
  refresh?: Handler
  logout?: Handler
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function serverInfo(versions: number[] = [1]) {
  return { service: 'miusk', nativeApi: { supportedMajorVersions: versions } }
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

function unauthorized(code = 'UNAUTHORIZED', requestId = 'req-401'): Response {
  return jsonResponse({ code, message: 'Unauthorized', requestId }, 401)
}

function recordCall(url: string, init: RequestInit): RecordedCall {
  const headers: Record<string, string> = {}
  const rawHeaders = init.headers
  if (rawHeaders && !Array.isArray(rawHeaders) && !(rawHeaders instanceof Headers)) {
    for (const [key, value] of Object.entries(rawHeaders)) {
      headers[key.toLowerCase()] = value
    }
  }
  let body: unknown
  if (typeof init.body === 'string') {
    try {
      body = JSON.parse(init.body)
    } catch {
      body = init.body
    }
  }
  return {
    url,
    method: init.method ?? 'GET',
    init,
    headers,
    authorization: headers.authorization ?? null,
    body,
  }
}

function routeHandlers(handlers: RouteHandlers): Handler {
  return (call) => {
    if (call.url.endsWith('/api/v1/auth/login') && handlers.login) return handlers.login(call)
    if (call.url.endsWith('/api/v1/auth/me') && handlers.me) return handlers.me(call)
    if (call.url.endsWith('/api/v1/auth/refresh') && handlers.refresh) return handlers.refresh(call)
    if (call.url.endsWith('/api/v1/auth/logout') && handlers.logout) return handlers.logout(call)
    return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
  }
}

async function connectFake(
  handler: Handler,
  options: { serverUrl?: string; now?: () => number } = {},
): Promise<{ client: Extract<Awaited<ReturnType<typeof connectMiuskServer>>, { status: 'connected' }>['client']; calls: RecordedCall[] }> {
  const calls: RecordedCall[] = []
  const fetchImpl: ProbeFetch = async (url, init) => {
    const call = recordCall(url, init)
    calls.push(call)
    if (url.endsWith('/api/info')) return jsonResponse(serverInfo())
    return await handler(call)
  }
  const result = await connectMiuskServer(options.serverUrl ?? 'https://music.example.com/miusk/', {
    fetch: fetchImpl,
    now: options.now,
  })
  if (result.status !== 'connected') {
    throw new Error(`expected connected client, got ${result.status}`)
  }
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

function callsTo(calls: RecordedCall[], suffix: string): RecordedCall[] {
  return calls.filter((call) => call.url.endsWith(suffix))
}

function expectSafeTransport(calls: RecordedCall[]): void {
  for (const call of calls) {
    expect(call.init.credentials).toBe('omit')
    expect(call.init.redirect).toBe('manual')
  }
}

describe('connectMiuskServer', () => {
  test('only returns a client for a compatible probe', async () => {
    const calls: RecordedCall[] = []
    const incompatible = await connectMiuskServer('https://example.com', {
      fetch: async (url, init) => {
        calls.push(recordCall(url, init))
        return jsonResponse(serverInfo([2]))
      },
    })
    expect(incompatible.status).toBe('incompatible')
    expect('client' in incompatible).toBe(false)
    expect(calls).toHaveLength(1)

    const failed = await connectMiuskServer('https://example.com', {
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    expect(failed.status).toBe('network-error')
    expect('client' in failed).toBe(false)
  })

  test('binds one canonical server subpath and sends login credentials only after probe', async () => {
    const calls: RecordedCall[] = []
    const fetchImpl: ProbeFetch = async (url, init) => {
      const call = recordCall(url, init)
      calls.push(call)
      if (url.endsWith('/api/info')) return jsonResponse(serverInfo())
      if (url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    }

    const result = await connectMiuskServer('https://music.example.com/miusk/', { fetch: fetchImpl })
    expect(result.status).toBe('connected')
    if (result.status !== 'connected') return

    expect(result.client.baseUrl).toBe('https://music.example.com/miusk')
    expect(result.client.apiMajorVersion).toBe(1)
    expect(result.probe.status).toBe('compatible')
    expect(calls[0].url).toBe('https://music.example.com/miusk/api/info')
    expect(calls[0].headers.authorization).toBeUndefined()
    expect(calls[0].init.credentials).toBe('omit')

    const user = await result.client.login({
      username: 'alice',
      password: 'secret',
      deviceId: 'device-1',
    })

    expect(user).toEqual(userProfile())
    expect(result.client.currentUser).toEqual(userProfile())
    expect(result.client.isAuthenticated).toBe(true)
    expect('accessToken' in user).toBe(false)

    const loginCall = calls[1]
    expect(loginCall.url).toBe('https://music.example.com/miusk/api/v1/auth/login')
    expect(loginCall.method).toBe('POST')
    expect(loginCall.headers.authorization).toBeUndefined()
    expect(loginCall.headers.accept).toBe('application/json')
    expect(loginCall.headers['content-type']).toBe('application/json')
    expect(loginCall.body).toEqual({ username: 'alice', password: 'secret', deviceId: 'device-1' })
    expectSafeTransport(calls)
  })
})

describe('errors and refresh', () => {
  test('preserves HTTP status, server error code and requestId', async () => {
    const { client } = await connectFake(
      routeHandlers({
        login: () =>
          jsonResponse(
            { code: 'INVALID_CREDENTIALS', message: 'Bad credentials', requestId: 'req-login' },
            401,
          ),
      }),
    )

    await expect(client.login({ username: 'alice', password: 'wrong' })).rejects.toMatchObject({
      name: 'MiuskApiError',
      status: 401,
      code: 'INVALID_CREDENTIALS',
      requestId: 'req-login',
      message: 'Bad credentials',
    })
    expect(client.isAuthenticated).toBe(false)
    await expect(client.me()).rejects.toMatchObject({ status: 0, code: 'NOT_AUTHENTICATED' })

    const plain = await connectFake(
      routeHandlers({
        login: () =>
          new Response('upstream failed', {
            status: 502,
            headers: { 'X-Request-Id': 'req-header' },
          }),
      }),
    )
    await expect(plain.client.login({ username: 'a', password: 'b' })).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_502',
      requestId: 'req-header',
      message: 'Request failed with status 502',
    })
  })

  test('does not refresh on 403 and returns the server error', async () => {
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: () =>
          jsonResponse(
            { code: 'ACCOUNT_DISABLED', message: 'Account disabled', requestId: 'req-403' },
            403,
          ),
        refresh: () => jsonResponse(authResponse({ accessToken: 'access-2' })),
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.me()).rejects.toMatchObject({
      status: 403,
      code: 'ACCOUNT_DISABLED',
      requestId: 'req-403',
    })
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(0)
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(1)
    expectSafeTransport(calls)
  })

  test('refreshes proactively based on expiresIn before sending protected requests', async () => {
    let now = 1_000_000
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse({ expiresIn: 60 })),
        refresh: (call) => {
          expect(call.headers.authorization).toBeUndefined()
          expect(call.body).toEqual({ refreshToken: 'refresh-1' })
          return jsonResponse(
            authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 60 }),
          )
        },
        me: (call) => {
          expect(call.authorization).toBe('Bearer access-2')
          return jsonResponse(userProfile())
        },
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    const profile = await client.me()

    expect(profile).toEqual(userProfile())
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(1)
    expectSafeTransport(calls)
  })

  test('refreshes once on concurrent 401 responses and retries each request once with the new token', async () => {
    const refreshGate = deferred<Response>()
    let refreshCalls = 0
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        refresh: () => {
          refreshCalls += 1
          return refreshGate.promise
        },
        me: (call) => {
          if (call.authorization === 'Bearer access-1') return unauthorized()
          if (call.authorization === 'Bearer access-2') return jsonResponse(userProfile())
          return unauthorized()
        },
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    const first = client.me()
    const second = client.me()

    await waitFor(() => refreshCalls === 1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(refreshCalls).toBe(1)

    refreshGate.resolve(
      jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
    )
    await expect(first).resolves.toEqual(userProfile())
    await expect(second).resolves.toEqual(userProfile())

    expect(refreshCalls).toBe(1)
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(4)
    expectSafeTransport(calls)
  })

  test('a late 401 from an old token reuses the newer token without refreshing again', async () => {
    const late401 = deferred<Response>()
    let oldMeCalls = 0
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        refresh: () =>
          jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
        me: (call) => {
          if (call.authorization === 'Bearer access-1') {
            oldMeCalls += 1
            if (oldMeCalls === 1) return late401.promise
            return unauthorized()
          }
          if (call.authorization === 'Bearer access-2') return jsonResponse(userProfile())
          return unauthorized()
        },
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    const first = client.me()
    await waitFor(() => oldMeCalls === 1)
    const second = client.me()
    await expect(second).resolves.toEqual(userProfile())
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)

    late401.resolve(unauthorized())
    await expect(first).resolves.toEqual(userProfile())

    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(4)
    expectSafeTransport(calls)
  })

  test('retries at most once and clears the session when the retried request is still 401', async () => {
    let refreshCalls = 0
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        refresh: () => {
          refreshCalls += 1
          return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
        },
        me: (call) => {
          if (call.authorization === 'Bearer access-2') {
            return jsonResponse(
              { code: 'UNAUTHORIZED', message: 'Revoked', requestId: 'req-terminal' },
              401,
            )
          }
          return unauthorized()
        },
      }),
    )
    const losses: string[] = []
    client.onSessionLost((reason) => losses.push(reason))

    await client.login({ username: 'alice', password: 'pw' })
    expect(losses).toEqual([])
    await expect(client.me()).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      requestId: 'req-terminal',
    })
    expect(refreshCalls).toBe(1)
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(2)
    expect(losses).toEqual(['unauthorized'])
    expect(client.isAuthenticated).toBe(false)
    expect(client.currentUser).toBeNull()
    await expect(client.me()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' })
  })

  test('keeps the session on a business 401 and ignores unsubscribed loss listeners', async () => {
    const { client } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: () =>
          jsonResponse(
            { code: 'INVALID_CREDENTIALS', message: 'Wrong password', requestId: 'req-biz' },
            401,
          ),
      }),
    )
    const losses: string[] = []
    const unsubscribe = client.onSessionLost((reason) => losses.push(reason))

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.me()).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
    expect(losses).toEqual([])
    expect(client.isAuthenticated).toBe(true)

    unsubscribe()
    await expect(client.me()).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
    expect(losses).toEqual([])
  })

  test('refresh failure clears the session and preserves the remote error', async () => {
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: () => unauthorized(),
        refresh: () =>
          jsonResponse(
            { code: 'INVALID_REFRESH_TOKEN', message: 'Expired', requestId: 'req-refresh' },
            401,
          ),
      }),
    )
    const losses: string[] = []
    client.onSessionLost((reason) => losses.push(reason))

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.me()).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_REFRESH_TOKEN',
      requestId: 'req-refresh',
    })
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(losses).toEqual(['refresh-failed'])
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(1)
    expect(client.isAuthenticated).toBe(false)
    await expect(client.me()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' })
  })

  test('rejects refreshed sessions or users that change, and malformed refresh responses', async () => {
    const cases: Array<{ label: string; response: Response; code: string }> = [
      {
        label: 'different session',
        response: jsonResponse(authResponse({ accessToken: 'access-2', sessionId: 'session-2' })),
        code: 'SESSION_MISMATCH',
      },
      {
        label: 'different user',
        response: jsonResponse(
          authResponse({ accessToken: 'access-2', user: userProfile('user-2', 'bob') }),
        ),
        code: 'SESSION_MISMATCH',
      },
      {
        label: 'malformed body',
        response: jsonResponse({ accessToken: 'access-2' }),
        code: 'INVALID_RESPONSE',
      },
    ]

    for (const testCase of cases) {
      const { client } = await connectFake(
        routeHandlers({
          login: () => jsonResponse(authResponse()),
          me: () => unauthorized(),
          refresh: () => testCase.response.clone(),
        }),
      )
      await client.login({ username: 'alice', password: 'pw' })
      await expect(client.me(), testCase.label).rejects.toMatchObject({ code: testCase.code })
      expect(client.isAuthenticated, testCase.label).toBe(false)
      await expect(client.me(), testCase.label).rejects.toMatchObject({
        code: 'NOT_AUTHENTICATED',
      })
    }
  })

  test('a rate-limited refresh preserves the session and can be retried', async () => {
    let limited = true
    const { client } = await connectFake(routeHandlers({
      login: () => jsonResponse(authResponse()),
      me: (call) => call.authorization === 'Bearer access-2' ? jsonResponse(userProfile()) : unauthorized(),
      refresh: () => limited
        ? jsonResponse({ code: 'RATE_LIMITED' }, 429)
        : jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
    }))
    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.me()).rejects.toMatchObject({ status: 429 })
    expect(client.isAuthenticated).toBe(true)
    limited = false
    await expect(client.me()).resolves.toEqual(userProfile())
  })

  test('refresh network failures preserve the session', async () => {
    const { client } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: () => unauthorized(),
        refresh: () => {
          throw new TypeError('connection reset')
        },
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.me()).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'connection reset',
    })
    expect(client.isAuthenticated).toBe(true)
  })
})

describe('session lifecycle and races', () => {
  test('login clears the old session immediately and ignores late login responses', async () => {
    const pendingLogin = deferred<Response>()
    let loginCalls = 0
    const { client } = await connectFake(
      routeHandlers({
        login: (call) => {
          loginCalls += 1
          if (loginCalls === 1) return jsonResponse(authResponse())
          if (loginCalls === 2) return pendingLogin.promise
          return jsonResponse(
            authResponse({
              accessToken: 'access-c',
              refreshToken: 'refresh-c',
              sessionId: 'session-c',
              user: userProfile('user-c', 'carol'),
            }),
          )
        },
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    const loginBob = client.login({ username: 'bob', password: 'pw' })
    await waitFor(() => loginCalls === 2)
    expect(client.isAuthenticated).toBe(false)
    expect(client.currentUser).toBeNull()

    const carol = await client.login({ username: 'carol', password: 'pw' })
    expect(carol.id).toBe('user-c')

    pendingLogin.resolve(
      jsonResponse(
        authResponse({
          accessToken: 'access-b',
          refreshToken: 'refresh-b',
          sessionId: 'session-b',
          user: userProfile('user-b', 'bob'),
        }),
      ),
    )
    await expect(loginBob).rejects.toMatchObject({ code: 'STALE_SESSION' })
    expect(client.currentUser?.id).toBe('user-c')
  })

  test('account switch does not return late profile data from the previous account', async () => {
    const oldMe = deferred<Response>()
    let oldMeStarted = false
    const { client } = await connectFake(
      routeHandlers({
        login: (call) => {
          const username = (call.body as { username?: string }).username
          if (username === 'bob') {
            return jsonResponse(
              authResponse({
                accessToken: 'access-bob',
                refreshToken: 'refresh-bob',
                sessionId: 'session-bob',
                user: userProfile('user-bob', 'bob'),
              }),
            )
          }
          return jsonResponse(authResponse())
        },
        me: (call) => {
          if (call.authorization === 'Bearer access-1') {
            oldMeStarted = true
            return oldMe.promise
          }
          if (call.authorization === 'Bearer access-bob') {
            return jsonResponse(userProfile('user-bob', 'bob'))
          }
          return unauthorized()
        },
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    const oldRequest = client.me()
    await waitFor(() => oldMeStarted)

    await client.login({ username: 'bob', password: 'pw' })
    oldMe.resolve(jsonResponse(userProfile('user-1', 'alice')))

    await expect(oldRequest).rejects.toMatchObject({ code: 'STALE_SESSION' })
    expect(client.currentUser?.id).toBe('user-bob')
    await expect(client.me()).resolves.toEqual(userProfile('user-bob', 'bob'))
  })

  test('logout clears local state, revokes the server session, and reports remote failures', async () => {
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        logout: () => jsonResponse({ message: 'Logged out' }),
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    const logoutCallsBefore = calls.length
    const result = await client.logout()
    expect(result).toEqual({ remoteLogout: 'revoked' })
    expect(client.isAuthenticated).toBe(false)
    expect(client.currentUser).toBeNull()

    const logoutCalls = calls.slice(logoutCallsBefore)
    expect(logoutCalls).toHaveLength(1)
    expect(logoutCalls[0].url).toBe('https://music.example.com/miusk/api/v1/auth/logout')
    expect(logoutCalls[0].authorization).toBe('Bearer access-1')
    expect(logoutCalls[0].body).toBeUndefined()
    expectSafeTransport(logoutCalls)

    await expect(client.logout()).resolves.toEqual({ remoteLogout: 'not-authenticated' })
    expect(calls.length).toBe(logoutCallsBefore + 1)
    await expect(client.me()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' })

    const remoteFailure = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        logout: () =>
          jsonResponse(
            { code: 'INTERNAL_SERVER_ERROR', message: 'Boom', requestId: 'req-logout' },
            500,
          ),
      }),
    )
    await remoteFailure.client.login({ username: 'alice', password: 'pw' })
    const failed = await remoteFailure.client.logout()
    expect(failed).toMatchObject({
      remoteLogout: 'failed',
      error: { status: 500, code: 'INTERNAL_SERVER_ERROR', requestId: 'req-logout' },
    })
    expect(failed.remoteLogout === 'failed' && failed.error).toBeInstanceOf(MiuskApiError)
    expect(remoteFailure.client.isAuthenticated).toBe(false)

    const offline = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        logout: () => {
          throw new TypeError('offline')
        },
      }),
    )
    await offline.client.login({ username: 'alice', password: 'pw' })
    const offlineResult = await offline.client.logout()
    expect(offlineResult).toMatchObject({
      remoteLogout: 'failed',
      error: { status: 0, code: 'NETWORK_ERROR' },
    })
    expect(offline.client.isAuthenticated).toBe(false)
  })

  test('logout reuses an in-flight refresh, revokes with the new token, and never restores tokens', async () => {
    let now = 1_000_000
    const refreshGate = deferred<Response>()
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse({ expiresIn: 60 })),
        refresh: () => refreshGate.promise,
        logout: () => jsonResponse({ message: 'Logged out' }),
        me: () => jsonResponse(userProfile()),
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    const staleMe = client.me()
    await waitFor(() => callsTo(calls, '/api/v1/auth/refresh').length === 1)

    const logoutPromise = client.logout()
    expect(client.isAuthenticated).toBe(false)
    expect(client.currentUser).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(callsTo(calls, '/api/v1/auth/logout')).toHaveLength(0)

    refreshGate.resolve(
      jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
    )
    const logoutResult = await logoutPromise
    expect(logoutResult).toEqual({ remoteLogout: 'revoked' })

    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    const logoutCalls = callsTo(calls, '/api/v1/auth/logout')
    expect(logoutCalls).toHaveLength(1)
    expect(logoutCalls[0].authorization).toBe('Bearer access-2')

    await expect(staleMe).rejects.toMatchObject({ code: 'STALE_SESSION' })
    expect(client.currentUser).toBeNull()
    expect(client.isAuthenticated).toBe(false)
    await expect(client.me()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' })
  })

  test('logout refreshes an expired access token before revoking the session', async () => {
    let now = 1_000_000
    const refreshGate = deferred<Response>()
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse({ expiresIn: 60 })),
        refresh: () => refreshGate.promise,
        logout: (call) => {
          expect(call.authorization).toBe('Bearer access-2')
          return jsonResponse({ message: 'Logged out' })
        },
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    const logoutPromise = client.logout()
    expect(client.isAuthenticated).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(callsTo(calls, '/api/v1/auth/logout')).toHaveLength(0)

    refreshGate.resolve(
      jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
    )
    await expect(logoutPromise).resolves.toEqual({ remoteLogout: 'revoked' })
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(callsTo(calls, '/api/v1/auth/refresh')[0].body).toEqual({
      refreshToken: 'refresh-1',
    })
    expect(callsTo(calls, '/api/v1/auth/logout')).toHaveLength(1)
    expect(client.isAuthenticated).toBe(false)
  })

  test('logout refreshes once after a 401 and reports refresh failure without a second refresh', async () => {
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        refresh: () =>
          jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
        logout: (call) => {
          if (call.authorization === 'Bearer access-1') {
            return jsonResponse(
              { code: 'UNAUTHORIZED', message: 'Expired', requestId: 'req-logout-401' },
              401,
            )
          }
          if (call.authorization === 'Bearer access-2') {
            return jsonResponse({ message: 'Logged out' })
          }
          return jsonResponse({ code: 'UNAUTHORIZED' }, 401)
        },
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.logout()).resolves.toEqual({ remoteLogout: 'revoked' })
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(callsTo(calls, '/api/v1/auth/refresh')[0].body).toEqual({
      refreshToken: 'refresh-1',
    })
    const logoutCalls = callsTo(calls, '/api/v1/auth/logout')
    expect(logoutCalls.map((call) => call.authorization)).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])
    expect(client.isAuthenticated).toBe(false)

    const refreshFails = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        refresh: () =>
          jsonResponse(
            { code: 'INVALID_REFRESH_TOKEN', message: 'Gone', requestId: 'req-refresh' },
            401,
          ),
        logout: () => jsonResponse({ code: 'UNAUTHORIZED', message: 'Expired' }, 401),
      }),
    )
    await refreshFails.client.login({ username: 'alice', password: 'pw' })
    const result = await refreshFails.client.logout()
    expect(result).toMatchObject({
      remoteLogout: 'failed',
      error: { status: 401, code: 'INVALID_REFRESH_TOKEN', requestId: 'req-refresh' },
    })
    expect(callsTo(refreshFails.calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(refreshFails.client.isAuthenticated).toBe(false)
  })

  test('late logout refresh failures do not clear a newer login session', async () => {
    let now = 1_000_000
    const refreshGate = deferred<Response>()
    let loginCalls = 0
    const { client, calls } = await connectFake(
      routeHandlers({
        login: (call) => {
          loginCalls += 1
          const username = (call.body as { username?: string }).username
          if (username === 'bob' || loginCalls === 2) {
            return jsonResponse(
              authResponse({
                accessToken: 'access-bob',
                refreshToken: 'refresh-bob',
                sessionId: 'session-bob',
                user: userProfile('user-bob', 'bob'),
              }),
            )
          }
          return jsonResponse(authResponse({ expiresIn: 60 }))
        },
        refresh: () => refreshGate.promise,
        logout: () => jsonResponse({ message: 'Logged out' }),
        me: (call) => {
          if (call.authorization === 'Bearer access-bob') {
            return jsonResponse(userProfile('user-bob', 'bob'))
          }
          return jsonResponse(userProfile())
        },
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    const logoutPromise = client.logout()
    await waitFor(() => callsTo(calls, '/api/v1/auth/refresh').length === 1)
    expect(client.isAuthenticated).toBe(false)

    await client.login({ username: 'bob', password: 'pw' })
    refreshGate.resolve(jsonResponse({ code: 'INVALID_REFRESH_TOKEN' }, 401))

    await expect(logoutPromise).resolves.toMatchObject({
      remoteLogout: 'failed',
      error: { status: 401, code: 'INVALID_REFRESH_TOKEN' },
    })
    expect(client.isAuthenticated).toBe(true)
    expect(client.currentUser?.id).toBe('user-bob')
    await expect(client.me()).resolves.toEqual(userProfile('user-bob', 'bob'))
    expect(callsTo(calls, '/api/v1/auth/logout')).toHaveLength(0)
  })

  test('late logout success uses only the old session token and keeps a newer login intact', async () => {
    let now = 1_000_000
    const refreshGate = deferred<Response>()
    const { client, calls } = await connectFake(
      routeHandlers({
        login: (call) => {
          const username = (call.body as { username?: string }).username
          if (username === 'bob') {
            return jsonResponse(
              authResponse({
                accessToken: 'access-bob',
                refreshToken: 'refresh-bob',
                sessionId: 'session-bob',
                user: userProfile('user-bob', 'bob'),
              }),
            )
          }
          return jsonResponse(authResponse({ expiresIn: 60 }))
        },
        refresh: () => refreshGate.promise,
        logout: (call) => {
          expect(call.authorization).toBe('Bearer access-alice-2')
          return jsonResponse({ message: 'Logged out' })
        },
        me: (call) => {
          if (call.authorization === 'Bearer access-bob') {
            return jsonResponse(userProfile('user-bob', 'bob'))
          }
          return jsonResponse(userProfile())
        },
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    const logoutPromise = client.logout()
    await waitFor(() => callsTo(calls, '/api/v1/auth/refresh').length === 1)
    await client.login({ username: 'bob', password: 'pw' })

    refreshGate.resolve(
      jsonResponse(authResponse({ accessToken: 'access-alice-2', refreshToken: 'refresh-alice-2' })),
    )
    await expect(logoutPromise).resolves.toEqual({ remoteLogout: 'revoked' })
    expect(client.isAuthenticated).toBe(true)
    expect(client.currentUser?.id).toBe('user-bob')
    await expect(client.me()).resolves.toEqual(userProfile('user-bob', 'bob'))
  })

  test('an old refresh failure cannot clear a newer login session', async () => {
    let now = 1_000_000
    const refreshGate = deferred<Response>()
    const { client, calls } = await connectFake(
      routeHandlers({
        login: (call) => {
          const username = (call.body as { username?: string }).username
          if (username === 'bob') {
            return jsonResponse(
              authResponse({
                accessToken: 'access-bob',
                refreshToken: 'refresh-bob',
                sessionId: 'session-bob',
                user: userProfile('user-bob', 'bob'),
              }),
            )
          }
          return jsonResponse(authResponse({ expiresIn: 60 }))
        },
        refresh: () => refreshGate.promise,
        me: (call) => {
          if (call.authorization === 'Bearer access-bob') {
            return jsonResponse(userProfile('user-bob', 'bob'))
          }
          return jsonResponse(userProfile())
        },
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    const staleMe = client.me()
    await waitFor(() => callsTo(calls, '/api/v1/auth/refresh').length === 1)

    await client.login({ username: 'bob', password: 'pw' })
    refreshGate.resolve(jsonResponse({ code: 'INVALID_REFRESH_TOKEN' }, 401))

    await expect(staleMe).rejects.toMatchObject({ code: 'STALE_SESSION' })
    expect(client.currentUser?.id).toBe('user-bob')
    await expect(client.me()).resolves.toEqual(userProfile('user-bob', 'bob'))
  })

  test('logout notifies listeners synchronously before a slow remote revoke finishes', async () => {
    const logoutGate = deferred<Response>()
    const { client } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        logout: () => logoutGate.promise,
      }),
    )
    await client.login({ username: 'alice', password: 'pw' })
    const losses: string[] = []
    client.onSessionLost((reason) => losses.push(reason))

    const pending = client.logout()
    expect(losses).toEqual(['logout'])
    expect(client.isAuthenticated).toBe(false)
    logoutGate.resolve(jsonResponse({ message: 'Logged out' }))
    await expect(pending).resolves.toEqual({ remoteLogout: 'revoked' })
    expect(losses).toEqual(['logout'])
  })

  test('a late profile response after logout is rejected', async () => {
    const meGate = deferred<Response>()
    const { client } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        logout: () => jsonResponse({ message: 'Logged out' }),
        me: () => meGate.promise,
      }),
    )

    await client.login({ username: 'alice', password: 'pw' })
    const pendingMe = client.me()
    const logoutResult = await client.logout()
    expect(logoutResult).toEqual({ remoteLogout: 'revoked' })

    meGate.resolve(jsonResponse(userProfile()))
    await expect(pendingMe).rejects.toMatchObject({ code: 'STALE_SESSION' })
    expect(client.currentUser).toBeNull()
  })
})

describe('transport safety, validation and server isolation', () => {
  test('blocks redirects on every auth request without following or leaking tokens', async () => {
    const redirect = () =>
      new Response(null, {
        status: 302,
        headers: { Location: 'https://evil.example/steal', 'X-Request-Id': 'req-redir' },
      })

    const { client, calls } = await connectFake(routeHandlers({ login: redirect }))
    await expect(client.login({ username: 'alice', password: 'pw' })).rejects.toMatchObject({
      status: 302,
      code: 'REDIRECT_BLOCKED',
      requestId: 'req-redir',
    })
    expect(callsTo(calls, '/api/v1/auth/login')).toHaveLength(1)
    expectSafeTransport(calls)

    const protectedRedirect = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: redirect,
      }),
    )
    await protectedRedirect.client.login({ username: 'alice', password: 'pw' })
    await expect(protectedRedirect.client.me()).rejects.toMatchObject({
      status: 302,
      code: 'REDIRECT_BLOCKED',
      requestId: 'req-redir',
    })
    expect(callsTo(protectedRedirect.calls, '/api/v1/auth/me')).toHaveLength(1)
    expectSafeTransport(protectedRedirect.calls)
  })

  test('a redirect during refresh clears the session', async () => {
    let now = 1_000_000
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse({ expiresIn: 60 })),
        refresh: () =>
          new Response(null, {
            status: 302,
            headers: { Location: 'https://evil.example/steal' },
          }),
      }),
      { now: () => now },
    )

    await client.login({ username: 'alice', password: 'pw' })
    now += 61_000
    await expect(client.me()).rejects.toMatchObject({ status: 302, code: 'REDIRECT_BLOCKED' })
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    expect(callsTo(calls, '/api/v1/auth/me')).toHaveLength(0)
    expect(client.isAuthenticated).toBe(false)
  })

  test('validates response shapes and rejects a profile for another account', async () => {
    const invalidLogin = await connectFake(
      routeHandlers({
        login: () => jsonResponse({ accessToken: 'only-token' }),
      }),
    )
    await expect(invalidLogin.client.login({ username: 'a', password: 'b' })).rejects.toMatchObject(
      { status: 200, code: 'INVALID_RESPONSE' },
    )
    expect(invalidLogin.client.isAuthenticated).toBe(false)

    const invalidMe = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: () => jsonResponse({ id: 'user-1' }),
      }),
    )
    await invalidMe.client.login({ username: 'alice', password: 'pw' })
    await expect(invalidMe.client.me()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })

    const wrongAccount = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse()),
        me: () => jsonResponse(userProfile('user-2', 'bob')),
      }),
    )
    await wrongAccount.client.login({ username: 'alice', password: 'pw' })
    await expect(wrongAccount.client.me()).rejects.toMatchObject({ code: 'SESSION_MISMATCH' })
    expect(wrongAccount.client.isAuthenticated).toBe(false)
  })

  test('keeps credentials runtime-private, server binding immutable and profiles detached', async () => {
    let now = 1_000_000
    const { client, calls } = await connectFake(
      routeHandlers({
        login: () => jsonResponse(authResponse({ expiresIn: 60 })),
        refresh: (call) => {
          expect(call.body).toEqual({ refreshToken: 'refresh-1' })
          return jsonResponse(
            authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 60 }),
          )
        },
        me: (call) => {
          expect(call.authorization).toBe('Bearer access-2')
          return jsonResponse(userProfile())
        },
      }),
      { now: () => now },
    )

    const loginUser = await client.login({ username: 'alice', password: 'pw' })
    expect(Object.keys(client)).toEqual([])
    expect(JSON.stringify(client)).toBe('{}')
    expect(JSON.stringify(client)).not.toContain('access-1')
    expect(JSON.stringify(client)).not.toContain('refresh-1')
    expect('accessToken' in client).toBe(false)
    expect('refreshToken' in client).toBe(false)

    expect(() => {
      ;(client as unknown as { baseUrl: string }).baseUrl = 'https://evil.example'
    }).toThrow(TypeError)
    expect(() => {
      ;(client as unknown as { apiMajorVersion: number }).apiMajorVersion = 2
    }).toThrow(TypeError)
    expect(client.baseUrl).toBe('https://music.example.com/miusk')
    expect(client.apiMajorVersion).toBe(1)

    loginUser.id = 'evil-login-user'
    loginUser.permissions.push('SYSTEM_ADMIN')
    expect(client.currentUser?.id).toBe('user-1')
    expect(client.currentUser?.permissions).toEqual(['LIBRARY_READ'])

    const current = client.currentUser!
    current.id = 'evil-current-user'
    current.permissions.length = 0
    expect(client.currentUser?.id).toBe('user-1')
    expect(client.currentUser?.permissions).toEqual(['LIBRARY_READ'])

    now += 61_000
    const meProfile = await client.me()
    expect(meProfile.id).toBe('user-1')
    expect(callsTo(calls, '/api/v1/auth/refresh')).toHaveLength(1)
    meProfile.id = 'evil-me-user'
    meProfile.permissions.push('SYSTEM_ADMIN')
    expect(client.currentUser?.id).toBe('user-1')
    expect(client.currentUser?.permissions).toEqual(['LIBRARY_READ'])
    expect(JSON.stringify(client)).toBe('{}')
  })

  test('keeps servers and tokens isolated, and dispose invalidates an old instance', async () => {
    const lateMe = deferred<Response>()
    const serverA = await connectFake(
      routeHandlers({
        login: () =>
          jsonResponse(
            authResponse({
              accessToken: 'token-a',
              refreshToken: 'refresh-a',
              sessionId: 'session-a',
              user: userProfile('user-a', 'alice'),
            }),
          ),
        me: (call) => {
          if (call.authorization !== 'Bearer token-a') return unauthorized()
          return lateMe.promise
        },
      }),
      { serverUrl: 'https://a.example.com/music/' },
    )
    const serverB = await connectFake(
      routeHandlers({
        login: () =>
          jsonResponse(
            authResponse({
              accessToken: 'token-b',
              refreshToken: 'refresh-b',
              sessionId: 'session-b',
              user: userProfile('user-b', 'bob'),
            }),
          ),
        me: (call) => {
          if (call.authorization !== 'Bearer token-b') return unauthorized()
          return jsonResponse(userProfile('user-b', 'bob'))
        },
      }),
      { serverUrl: 'https://b.example.com/' },
    )

    await serverA.client.login({ username: 'alice', password: 'pw' })
    await serverB.client.login({ username: 'bob', password: 'pw' })
    const pendingA = serverA.client.me()

    for (const call of serverA.calls) {
      expect(call.url.startsWith('https://a.example.com/music/')).toBe(true)
      expect(call.authorization).not.toBe('Bearer token-b')
    }
    for (const call of serverB.calls) {
      expect(call.url.startsWith('https://b.example.com/')).toBe(true)
      expect(call.authorization).not.toBe('Bearer token-a')
    }

    await expect(serverB.client.me()).resolves.toEqual(userProfile('user-b', 'bob'))

    serverA.client.dispose()
    lateMe.resolve(jsonResponse(userProfile('user-a', 'alice')))
    await expect(pendingA).rejects.toMatchObject({ code: 'CLIENT_DISPOSED' })
    expect(serverA.client.isAuthenticated).toBe(false)
    expect(serverA.client.currentUser).toBeNull()
    await expect(serverA.client.me()).rejects.toMatchObject({ code: 'CLIENT_DISPOSED' })
    await expect(serverA.client.login({ username: 'alice', password: 'pw' })).rejects.toMatchObject({
      code: 'CLIENT_DISPOSED',
    })
    await expect(serverA.client.logout()).rejects.toMatchObject({ code: 'CLIENT_DISPOSED' })

    await expect(serverB.client.me()).resolves.toEqual(userProfile('user-b', 'bob'))
    expect(serverB.client.currentUser?.id).toBe('user-b')
  })
})
