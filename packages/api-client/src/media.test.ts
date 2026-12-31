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
  signal: AbortSignal | null
}

type Handler = (call: RecordedCall) => Response | Promise<Response>

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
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

function recordCall(url: string, init: RequestInit): RecordedCall {
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
    headers[key.toLowerCase()] = value
  }
  return {
    url,
    method: init.method ?? 'GET',
    init,
    headers,
    authorization: headers.authorization ?? null,
    signal: init.signal ?? null,
  }
}

async function connectFake(
  handler: Handler,
  now: () => number = Date.now,
): Promise<{ client: Extract<Awaited<ReturnType<typeof connectMiuskServer>>, { status: 'connected' }>['client']; calls: RecordedCall[] }> {
  const calls: RecordedCall[] = []
  const fetchImpl: ProbeFetch = async (url, init) => {
    const call = recordCall(url, init)
    calls.push(call)
    if (url.endsWith('/api/info')) {
      return jsonResponse({ service: 'miusk', nativeApi: { supportedMajorVersions: [1] } })
    }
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

function unauthorized(): Response {
  return jsonResponse({ code: 'UNAUTHORIZED', message: 'Unauthorized' }, 401)
}

function nextStandardCall(call: RecordedCall): Response | null {
  if (call.url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
  if (call.url.endsWith('/api/v1/auth/logout')) return new Response(null, { status: 200 })
  if (call.url.endsWith('/api/v1/auth/refresh')) {
    return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
  }
  return null
}

function expectSafeRawTransport(call: RecordedCall): void {
  expect(call.init.credentials).toBe('omit')
  expect(call.init.redirect).toBe('manual')
  expect(call.init.cache).toBe('no-store')
}

describe('direct media, artwork and scan SSE requests', () => {
  test('requests audio with Range and raw query, preserving 206/416 and HEAD', async () => {
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.includes('/api/v1/tracks/track%2F1/stream')) {
        if (call.method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: { 'Accept-Ranges': 'bytes', 'Content-Length': '100' },
          })
        }
        if (call.headers.range === 'bytes=0-15') {
          return new Response(new Uint8Array([82, 73, 70, 70]), {
            status: 206,
            headers: {
              'Content-Range': 'bytes 0-15/100',
              'Accept-Ranges': 'bytes',
              'X-Miusk-Delivery': 'original',
            },
          })
        }
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */100' } })
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })

    const partial = await client.media.requestTrackAudio('track/1', { range: 'bytes=0-15' })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe('bytes 0-15/100')
    expect(partial.headers.get('x-miusk-delivery')).toBe('original')
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(new Uint8Array([82, 73, 70, 70]))

    const audioCall = calls.find((call) => call.url.includes('/stream'))!
    expect(audioCall.url).toBe('https://music.example.com/miusk/api/v1/tracks/track%2F1/stream')
    expect(audioCall.method).toBe('GET')
    expect(audioCall.authorization).toBe('Bearer access-1')
    expect(audioCall.headers.range).toBe('bytes=0-15')
    expectSafeRawTransport(audioCall)

    const head = await client.media.requestTrackAudio('track/1', {
      method: 'HEAD',
      query: { format: 'mp3', maxBitRate: 128, timeOffset: 5, verify: 'sha256' },
    })
    expect(head.status).toBe(200)
    expect(head.headers.get('accept-ranges')).toBe('bytes')
    const headCall = calls[calls.length - 1]!
    expect(headCall.method).toBe('HEAD')
    expect(headCall.url).toBe(
      'https://music.example.com/miusk/api/v1/tracks/track%2F1/stream?format=mp3&maxBitRate=128&timeOffset=5&verify=sha256',
    )

    const unsatisfiable = await client.media.requestTrackAudio('track/1', { range: 'bytes=999-' })
    expect(unsatisfiable.status).toBe(416)
  })

  test('requests artwork GET/HEAD with size and ETag revalidation, preserving 304', async () => {
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.includes('/api/v1/artworks/art%2F1')) {
        if (call.method === 'HEAD') {
          return new Response(null, {
            status: 304,
            headers: { ETag: '"art-etag-128"', 'Cache-Control': 'private, max-age=31536000, immutable' },
          })
        }
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            ETag: '"art-etag-128"',
            'Cache-Control': 'private, max-age=31536000, immutable',
          },
        })
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })

    const head = await client.media.requestArtwork('art/1', {
      method: 'HEAD',
      size: 128,
      ifNoneMatch: '"art-etag-128"',
    })
    expect(head.status).toBe(304)
    expect(head.headers.get('etag')).toBe('"art-etag-128"')
    const headCall = calls[calls.length - 1]!
    expect(headCall.url).toBe('https://music.example.com/miusk/api/v1/artworks/art%2F1?size=128')
    expect(headCall.method).toBe('HEAD')
    expect(headCall.headers['if-none-match']).toBe('"art-etag-128"')
    expect(headCall.authorization).toBe('Bearer access-1')
    expectSafeRawTransport(headCall)

    const get = await client.media.requestArtwork('art/1', { size: 128 })
    expect(get.status).toBe(200)
    expect(get.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await get.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]))
  })

  test('requests avatars from the protected fixed endpoint and preserves statuses', async () => {
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.endsWith('/api/v1/auth/avatars/user%2F1')) {
        return new Response(new Uint8Array([255, 216, 255]), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        })
      }
      if (call.url.endsWith('/api/v1/auth/avatars/empty')) {
        return new Response(null, { status: 204 })
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const avatar = await client.media.requestAvatar('user/1')
    expect(avatar.status).toBe(200)
    expect(avatar.headers.get('content-type')).toBe('image/jpeg')
    expect(new Uint8Array(await avatar.arrayBuffer())).toEqual(new Uint8Array([255, 216, 255]))
    const avatarCall = calls[calls.length - 1]!
    expect(avatarCall.url).toBe('https://music.example.com/miusk/api/v1/auth/avatars/user%2F1')
    expect(avatarCall.headers.accept).toBe('*/*')
    expect(avatarCall.authorization).toBe('Bearer access-1')
    expectSafeRawTransport(avatarCall)

    const empty = await client.media.requestAvatar('empty')
    expect(empty.status).toBe(204)
    await empty.body?.cancel()
  })

  test('requests matched scrape cover from a fixed endpoint and rejects invalid IDs', async () => {
    const trackId = '00000000-0000-0000-0000-000000000001'
    const coverKey = '00000000-0000-0000-0000-000000000002'
    const missingKey = '00000000-0000-0000-0000-000000000003'
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.includes(`/api/v1/tracks/${trackId}/scrape/covers/${coverKey}`)) {
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' },
        })
      }
      if (call.url.includes(`/api/v1/tracks/${trackId}/scrape/covers/${missingKey}`)) {
        return jsonResponse({ code: 'SCRAPE_EXPIRED', message: 'expired' }, 409)
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const image = await client.media.requestMatchCover(trackId, coverKey, 7)
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(image.headers.get('cache-control')).toBe('private, no-store')
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(
      new Uint8Array([137, 80, 78, 71]),
    )
    const coverCall = calls[calls.length - 1]!
    expect(coverCall.url).toBe(
      `https://music.example.com/miusk/api/v1/tracks/${trackId}/scrape/covers/${coverKey}?revision=7`,
    )
    expect(coverCall.authorization).toBe('Bearer access-1')
    expect(coverCall.headers.accept).toBe('*/*')
    expectSafeRawTransport(coverCall)

    const missing = await client.media.requestMatchCover(trackId, missingKey, 7)
    expect(missing.status).toBe(409)
    await missing.body?.cancel()

    const before = calls.length
    for (const args of [
      [trackId, coverKey, -1],
      [trackId, coverKey, 1.5],
      ['../evil', coverKey, 1],
      [trackId, `${coverKey}x`, 1],
    ] as const) {
      const invalid = await client.media.requestMatchCover(...args)
      expect(invalid.status).toBe(400)
      await invalid.body?.cancel()
    }
    expect(calls).toHaveLength(before)

    const controller = new AbortController()
    controller.abort()
    await expect(
      client.media.requestMatchCover(trackId, coverKey, 7, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'ABORTED' })
  })

  test('opens scan SSE as a raw streaming Response with an encoded library filter', async () => {
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.includes('/api/v1/libraries/scans/events')) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('retry: 3000\nevent: snapshot\ndata: {"activeScans":[]}\n\n'))
            controller.close()
          },
        })
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const response = await client.media.openScanEvents({ libraryId: 'lib 1' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    expect(await response.text()).toContain('event: snapshot')
    const sseCall = calls[calls.length - 1]!
    expect(sseCall.url).toBe(
      'https://music.example.com/miusk/api/v1/libraries/scans/events?libraryId=lib+1',
    )
    expect(sseCall.headers.accept).toBe('text/event-stream')
    expect(sseCall.authorization).toBe('Bearer access-1')
    expectSafeRawTransport(sseCall)
  })

  test('preserves the original streaming Response when caller and session signals combine', async () => {
    let sent: Response | undefined
    const { client } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.includes('/api/v1/libraries/scans/events')) {
        sent = new Response('data: {}\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
        return sent
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const controller = new AbortController()
    const response = await client.media.openScanEvents({
      libraryId: 'lib-1',
      signal: controller.signal,
    })
    expect(response).toBe(sent)
    expect(response.url).toBe(sent!.url)
    expect(await response.text()).toBe('data: {}\n\n')
    controller.abort()
  })

  test('refreshes once for concurrent direct requests and preserves streaming after refresh', async () => {
    const refreshGate = deferred<Response>()
    let refreshCalls = 0
    const { client, calls } = await connectFake((call) => {
      if (call.url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.url.endsWith('/api/v1/auth/refresh')) {
        refreshCalls += 1
        return refreshGate.promise
      }
      if (call.url.includes('/api/v1/tracks/t1/stream')) {
        if (call.authorization === 'Bearer access-1') return unauthorized()
        return new Response(new Uint8Array([1, 2, 3]), { status: 206, headers: { 'Content-Range': 'bytes 0-2/3' } })
      }
      if (call.url.includes('/api/v1/artworks/a1')) {
        if (call.authorization === 'Bearer access-1') return unauthorized()
        return new Response(new Uint8Array([9]), { status: 200 })
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const audioPromise = client.media.requestTrackAudio('t1', { range: 'bytes=0-2' })
    const artPromise = client.media.requestArtwork('a1')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(refreshCalls).toBe(1)
    refreshGate.resolve(jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' })))

    const [audio, art] = await Promise.all([audioPromise, artPromise])
    expect(audio.status).toBe(206)
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect(art.status).toBe(200)
    expect(new Uint8Array(await art.arrayBuffer())).toEqual(new Uint8Array([9]))
    expect(refreshCalls).toBe(1)
    const authedCalls = calls.filter(
      (call) => call.url.includes('/stream') || call.url.includes('/artworks/'),
    )
    expect(authedCalls.filter((call) => call.authorization === 'Bearer access-2')).toHaveLength(2)
    for (const call of authedCalls) expectSafeRawTransport(call)
  })

  test('terminal 401 clears the session and throws the server error', async () => {
    let refreshCalls = 0
    const { client } = await connectFake((call) => {
      if (call.url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.url.endsWith('/api/v1/auth/refresh')) {
        refreshCalls += 1
        return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
      }
      if (call.url.includes('/stream')) {
        return jsonResponse({ code: 'UNAUTHORIZED', message: 'Revoked', requestId: 'req-terminal' }, 401)
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.media.requestTrackAudio('t1')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      requestId: 'req-terminal',
    })
    expect(refreshCalls).toBe(1)
    expect(client.isAuthenticated).toBe(false)
  })

  test('refreshes once and clears on terminal empty-body 401 for authenticated HEAD', async () => {
    let refreshCalls = 0
    const { client, calls } = await connectFake((call) => {
      if (call.url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.url.endsWith('/api/v1/auth/refresh')) {
        refreshCalls += 1
        return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
      }
      if (call.url.includes('/stream')) {
        if (call.authorization === 'Bearer access-1') return new Response(null, { status: 401 })
        return new Response(null, { status: 200, headers: { 'Accept-Ranges': 'bytes' } })
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const head = await client.media.requestTrackAudio('t1', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(refreshCalls).toBe(1)
    const streamCalls = calls.filter((call) => call.url.includes('/stream'))
    expect(streamCalls).toHaveLength(2)
    expect(streamCalls.every((call) => call.method === 'HEAD')).toBe(true)
    expect(streamCalls.map((call) => call.authorization)).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])

    let terminalRefreshes = 0
    const terminal = await connectFake((call) => {
      if (call.url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.url.endsWith('/api/v1/auth/refresh')) {
        terminalRefreshes += 1
        return jsonResponse(authResponse({ accessToken: 'access-2', refreshToken: 'refresh-2' }))
      }
      if (call.url.includes('/stream')) return new Response(null, { status: 401 })
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })
    await terminal.client.login({ username: 'alice', password: 'pw' })
    await expect(
      terminal.client.media.requestTrackAudio('t1', { method: 'HEAD' }),
    ).rejects.toMatchObject({ status: 401, code: 'HTTP_401' })
    expect(terminalRefreshes).toBe(1)
    expect(terminal.client.isAuthenticated).toBe(false)
  })

  test('blocks redirects on direct requests without leaking the bearer token', async () => {
    const { client, calls } = await connectFake((call) => {
      if (call.url.endsWith('/api/v1/auth/login')) return jsonResponse(authResponse())
      if (call.url.includes('/stream')) {
        return new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } })
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    await expect(client.media.requestTrackAudio('t1')).rejects.toMatchObject({
      status: 302,
      code: 'REDIRECT_BLOCKED',
    })
    expect(calls.filter((call) => call.url.includes('/stream'))).toHaveLength(1)
    expect(calls.some((call) => call.url.includes('evil.example'))).toBe(false)
  })

  test('supports AbortSignal for pending direct requests and pre-aborted calls', async () => {
    const pending = deferred<Response>()
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      return new Promise<Response>((resolve, reject) => {
        call.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
        pending.promise.then(resolve, reject)
      })
    })
    await client.login({ username: 'alice', password: 'pw' })

    const preAborted = new AbortController()
    preAborted.abort()
    await expect(
      client.media.requestArtwork('a1', { signal: preAborted.signal }),
    ).rejects.toMatchObject({ status: 0, code: 'ABORTED' })
    expect(calls.filter((call) => call.url.includes('/artworks/'))).toHaveLength(0)

    const controller = new AbortController()
    const request = client.media.requestTrackAudio('t1', { signal: controller.signal })
    await new Promise((resolve) => setTimeout(resolve, 1))
    const call = calls.find((item) => item.url.includes('/stream'))!
    expect(call.signal).not.toBeNull()
    controller.abort()
    await expect(request).rejects.toMatchObject({ code: 'ABORTED' })
    expect(call.signal?.aborted).toBe(true)
  })
})

describe('playback tickets and stream abort boundaries', () => {
  test('creates a same-base playback URL and validates the ticket response', async () => {
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      if (call.url.endsWith('/api/v1/tracks/track%2F1/playback-ticket')) {
        return jsonResponse({ ticket: 'ticket-abc_123', expiresAt: 1_800_000 }, 201)
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const source = await client.media.createPlaybackTicket('track/1')
    expect(source).toEqual({
      trackId: 'track/1',
      url: 'https://music.example.com/miusk/api/v1/playback/ticket-abc_123',
      expiresAt: 1_800_000,
    })
    expect(source.url).not.toContain('access-1')
    expect(source.url).not.toContain('?')
    const ticketCall = calls.find((call) => call.url.includes('/playback-ticket'))!
    expect(ticketCall.method).toBe('POST')
    expect(ticketCall.authorization).toBe('Bearer access-1')
    expect(ticketCall.init.body).toBeUndefined()
    expect(ticketCall.headers.accept).toBe('application/json')
    expectSafeRawTransport(ticketCall)

    for (const ticket of ['', '.', '..', 'abc.def', 'abc/def', 'abc def', 'abc?x=1']) {
      const invalid = await connectFake((call) => {
        const auth = nextStandardCall(call)
        if (auth) return auth
        return jsonResponse({ ticket, expiresAt: 1_800_000 }, 201)
      })
      await invalid.client.login({ username: 'alice', password: 'pw' })
      await expect(invalid.client.media.createPlaybackTicket('t1')).rejects.toMatchObject({
        status: 201,
        code: 'INVALID_RESPONSE',
      })
    }
    const expiredShape = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) return auth
      return jsonResponse({ ticket: 'valid_ticket-1', expiresAt: 0 }, 201)
    })
    await expiredShape.client.login({ username: 'alice', password: 'pw' })
    await expect(expiredShape.client.media.createPlaybackTicket('t1')).rejects.toMatchObject({
      status: 201,
      code: 'INVALID_RESPONSE',
    })
  })

  test('logout aborts an in-flight streaming response and rejects pending stream requests', async () => {
    let streamingSignal: AbortSignal | null = null
    let streamClosed = false
    const { client, calls } = await connectFake((call) => {
      const auth = nextStandardCall(call)
      if (auth) {
        if (call.url.endsWith('/api/v1/auth/logout')) {
          expect(call.authorization).toBe('Bearer access-1')
          return jsonResponse({ message: 'Logged out' })
        }
        return auth
      }
      if (call.url.includes('/api/v1/libraries/scans/events')) {
        streamingSignal = call.signal
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('retry: 3000\n\n'))
            call.signal?.addEventListener('abort', () => {
              streamClosed = true
              controller.error(new DOMException('Aborted', 'AbortError'))
            })
          },
        })
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }
      if (call.url.includes('/api/v1/tracks/t1/stream')) {
        return new Promise<Response>((_resolve, reject) => {
          call.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const pendingAudio = client.media.requestTrackAudio('t1')
    await new Promise((resolve) => setTimeout(resolve, 1))
    const sse = await client.media.openScanEvents()
    const reader = sse.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('retry: 3000')
    const pendingRead = reader.read()
    await new Promise((resolve) => setTimeout(resolve, 1))

    const logout = await client.logout()
    expect(logout).toEqual({ remoteLogout: 'revoked' })
    expect(streamingSignal?.aborted).toBe(true)
    expect(streamClosed).toBe(true)
    await expect(pendingAudio).rejects.toMatchObject({ code: 'STALE_SESSION' })
    await expect(pendingRead).rejects.toThrow()
    expect(calls.find((call) => call.url.endsWith('/api/v1/auth/logout'))?.authorization).toBe(
      'Bearer access-1',
    )
  })

  test('account switch and dispose abort in-flight streams and isolate old sessions', async () => {
    let activeSignal: AbortSignal | null = null
    let loginCount = 0
    const { client } = await connectFake((call) => {
      if (call.url.endsWith('/api/v1/auth/login')) {
        loginCount += 1
        return jsonResponse(
          authResponse({
            accessToken: `access-${loginCount}`,
            refreshToken: `refresh-${loginCount}`,
            sessionId: `session-${loginCount}`,
            user: userProfile(loginCount === 1 ? 'user-a' : 'user-b', loginCount === 1 ? 'alice' : 'bob'),
          }),
        )
      }
      if (call.url.includes('/stream')) {
        activeSignal = call.signal
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([1]))
              call.signal?.addEventListener('abort', () => {
                controller.error(new DOMException('Aborted', 'AbortError'))
              })
            },
          }),
          { status: 200 },
        )
      }
      return jsonResponse({ code: 'NOT_FOUND' }, 404)
    })

    await client.login({ username: 'alice', password: 'pw' })
    const firstStream = await client.media.requestTrackAudio('t1')
    const firstReader = firstStream.body!.getReader()
    expect((await firstReader.read()).value).toEqual(new Uint8Array([1]))
    const firstRead = firstReader.read()

    await client.login({ username: 'bob', password: 'pw' })
    expect(activeSignal?.aborted).toBe(true)
    await expect(firstRead).rejects.toThrow()
    expect(client.currentUser?.id).toBe('user-b')

    const secondStream = await client.media.requestTrackAudio('t2')
    const secondReader = secondStream.body!.getReader()
    expect((await secondReader.read()).value).toEqual(new Uint8Array([1]))
    const secondRead = secondReader.read()
    client.dispose()
    expect(activeSignal?.aborted).toBe(true)
    await expect(secondRead).rejects.toThrow()
    await expect(client.media.requestTrackAudio('t3')).rejects.toMatchObject({ code: 'CLIENT_DISPOSED' })
  })
})

test('API client never exposes tokens in error objects or playback URLs', async () => {
  const { client } = await connectFake((call) => {
    const auth = nextStandardCall(call)
    if (auth) return auth
    return jsonResponse({ code: 'TRACK_NOT_FOUND', message: 'Missing' }, 404)
  })
  await client.login({ username: 'alice', password: 'pw' })
  const source = await client.media.createPlaybackTicket('track-1').catch((error: unknown) => error)
  expect(source).toBeInstanceOf(MiuskApiError)
  expect(String(source)).not.toContain('access-1')
  expect(JSON.stringify(source)).not.toContain('access-1')
})
