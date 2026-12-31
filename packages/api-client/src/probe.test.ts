import { describe, expect, test } from 'bun:test'
import {
  InvalidServerUrlError,
  normalizeServerBaseUrl,
  probeServer,
  type ProbeFetch,
} from './index'

interface RecordedCall {
  url: string
  init: RequestInit
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function fakeFetch(
  calls: RecordedCall[],
  handler: (url: string) => Response | Promise<Response>,
): ProbeFetch {
  return async (url, init) => {
    calls.push({ url, init })
    return await handler(url)
  }
}

function serverInfo(versions: number[] = [1]) {
  return { service: 'miusk', nativeApi: { supportedMajorVersions: versions } }
}

describe('normalizeServerBaseUrl', () => {
  test('preserves reverse proxy subpaths and strips trailing slashes', () => {
    expect(normalizeServerBaseUrl(' https://example.com/music/ ')).toBe('https://example.com/music')
    expect(normalizeServerBaseUrl('http://localhost:8080/')).toBe('http://localhost:8080')
    expect(normalizeServerBaseUrl('https://example.com/a/b//')).toBe('https://example.com/a/b')
  })

  test('rejects credentials, non-http(s) and malformed base URLs', () => {
    const invalid = [
      '',
      'example.com',
      'ftp://example.com',
      'file:///tmp/miusk',
      'https://user:pass@example.com',
      'https://user@example.com',
      'https://example.com/?x=1',
      'https://example.com/#hash',
    ]
    for (const input of invalid) {
      expect(() => normalizeServerBaseUrl(input)).toThrow(InvalidServerUrlError)
    }
  })
})

describe('probeServer', () => {
  test('probes the subpath without credentials or authorization headers', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://music.example.com/miusk/', {
      fetch: fakeFetch(calls, () => jsonResponse(serverInfo())),
    })

    expect(result).toEqual({
      status: 'compatible',
      baseUrl: 'https://music.example.com/miusk',
      apiMajorVersion: 1,
      info: serverInfo(),
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://music.example.com/miusk/api/info')
    expect(calls[0].init.method).toBe('GET')
    expect(calls[0].init.credentials).toBe('omit')
    expect(calls[0].init.redirect).toBe('manual')
    const headers = calls[0].init.headers as Record<string, string>
    expect(Object.keys(headers).map((key) => key.toLowerCase())).toEqual(['accept'])
  })

  test('reports incompatible major versions without falling back', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://example.com', {
      fetch: fakeFetch(calls, () => jsonResponse(serverInfo([2]))),
    })

    expect(result).toEqual({
      status: 'incompatible',
      baseUrl: 'https://example.com',
      supportedClientMajorVersions: [1],
      supportedServerMajorVersions: [2],
      info: serverInfo([2]),
    })
    expect(calls).toHaveLength(1)
  })

  test('selects a supported major version from the intersection', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://example.com', {
      fetch: fakeFetch(calls, () => jsonResponse(serverInfo([2, 1]))),
    })

    expect(result.status).toBe('compatible')
    if (result.status === 'compatible') {
      expect(result.apiMajorVersion).toBe(1)
    }
  })

  test('distinguishes an older Miusk server missing the probe from non-Miusk servers', async () => {
    const oldCalls: RecordedCall[] = []
    const oldResult = await probeServer('https://example.com/miusk', {
      fetch: fakeFetch(oldCalls, (url) => {
        if (url.endsWith('/api/info')) {
          return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404)
        }
        return new Response('Miusk Server', { status: 200 })
      }),
    })

    expect(oldResult).toEqual({
      status: 'unsupported',
      baseUrl: 'https://example.com/miusk',
      reason: 'missing-probe',
    })
    expect(oldCalls.map((call) => call.url)).toEqual([
      'https://example.com/miusk/api/info',
      'https://example.com/miusk/',
    ])

    const otherCalls: RecordedCall[] = []
    const otherResult = await probeServer('https://example.com', {
      fetch: fakeFetch(otherCalls, (url) => {
        if (url.endsWith('/api/info')) {
          return new Response('<html>not miusk</html>', { status: 200 })
        }
        return new Response('<html>other app</html>', { status: 200 })
      }),
    })

    expect(otherResult).toEqual({
      status: 'unsupported',
      baseUrl: 'https://example.com',
      reason: 'not-miusk',
    })
  })

  test('reports non-Miusk identity from a valid JSON response', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://example.com', {
      fetch: fakeFetch(calls, () =>
        jsonResponse({ service: 'other', nativeApi: { supportedMajorVersions: [1] } }),
      ),
    })

    expect(result).toEqual({
      status: 'unsupported',
      baseUrl: 'https://example.com',
      reason: 'not-miusk',
    })
    expect(calls).toHaveLength(1)
  })

  test('does not follow redirects', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://example.com', {
      fetch: fakeFetch(calls, () =>
        new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }),
      ),
    })

    expect(result).toEqual({
      status: 'unsupported',
      baseUrl: 'https://example.com',
      reason: 'redirect',
      httpStatus: 302,
    })
    expect(calls).toHaveLength(1)
  })

  test('validates the response shape at runtime', async () => {
    const badBodies: unknown[] = [
      { service: 'miusk' },
      { service: 'miusk', nativeApi: { supportedMajorVersions: [] } },
      { service: 'miusk', nativeApi: { supportedMajorVersions: ['1'] } },
      { service: 'miusk', nativeApi: { supportedMajorVersions: [0] } },
      { service: 'miusk', nativeApi: { supportedMajorVersions: [1.5] } },
    ]
    for (const body of badBodies) {
      const result = await probeServer('https://example.com', {
        fetch: fakeFetch([], () => jsonResponse(body)),
      })
      expect(result).toEqual({
        status: 'unsupported',
        baseUrl: 'https://example.com',
        reason: 'invalid-response',
        httpStatus: 200,
      })
    }
  })

  test('reports server errors as invalid responses', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://example.com', {
      fetch: fakeFetch(calls, () => jsonResponse({ code: 'INTERNAL_SERVER_ERROR' }, 500)),
    })

    expect(result).toEqual({
      status: 'unsupported',
      baseUrl: 'https://example.com',
      reason: 'invalid-response',
      httpStatus: 500,
    })
    expect(calls).toHaveLength(1)
  })

  test('reports network failures and timeouts', async () => {
    const failed = await probeServer('https://example.com', {
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    expect(failed).toEqual({
      status: 'network-error',
      baseUrl: 'https://example.com',
      message: 'fetch failed',
    })

    const timedOut = await probeServer('https://example.com', {
      timeoutMs: 5,
      fetch: () => new Promise<Response>(() => {}),
    })
    expect(timedOut).toEqual({
      status: 'network-error',
      baseUrl: 'https://example.com',
      message: 'Probe timed out after 5ms',
    })
  })

  test('enforces the timeout while reading a delayed response body', async () => {
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
    const result = await probeServer('https://example.com', {
      timeoutMs: 10,
      fetch: () =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                streamController = controller
                controller.enqueue(new TextEncoder().encode('{"service":'))
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
    })

    streamController?.close()
    expect(result).toEqual({
      status: 'network-error',
      baseUrl: 'https://example.com',
      message: 'Probe timed out after 10ms',
    })
  })

  test('shares one total timeout budget across the legacy server probe and root check', async () => {
    const calls: RecordedCall[] = []
    const result = await probeServer('https://example.com', {
      timeoutMs: 200,
      fetch: fakeFetch(calls, async (url) => {
        await new Promise((resolve) => setTimeout(resolve, 120))
        if (url.endsWith('/api/info')) {
          return jsonResponse({ code: 'NOT_FOUND' }, 404)
        }
        return new Response('Miusk Server')
      }),
    })

    expect(calls).toHaveLength(2)
    expect(result).toEqual({
      status: 'network-error',
      baseUrl: 'https://example.com',
      message: 'Probe timed out after 200ms',
    })
  })

  test('rejects invalid URLs before making a request', async () => {
    const calls: RecordedCall[] = []
    await expect(
      probeServer('https://user:secret@example.com', {
        fetch: fakeFetch(calls, () => jsonResponse(serverInfo())),
      }),
    ).rejects.toBeInstanceOf(InvalidServerUrlError)
    expect(calls).toHaveLength(0)
  })
})
