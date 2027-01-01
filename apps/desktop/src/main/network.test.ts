import { expect, test } from 'bun:test'
import type { BeforeSendResponse, HeadersReceivedResponse, Session } from 'electron'
import { prepareRequest, prepareResponse, setupDesktopNetwork } from './network'

const origin = 'miusk://app'
const request = {
  url: 'https://music.example/api',
  webContentsId: 7,
  method: 'GET',
  requestHeaders: { oRiGin: origin, REFERER: origin + '/', Authorization: 'Bearer test', Range: 'bytes=0-' },
}
const pending = { origin, method: 'GET' }
const preflight = { origin, method: 'OPTIONS', reqMethod: 'PATCH' }

test('strips only Origin and Referer without mutating the original', () => {
  for (const url of [request.url, 'http://localhost:8080/']) {
    expect(prepareRequest({ ...request, url }, origin, 7)).toEqual({
      requestHeaders: { Authorization: 'Bearer test', Range: 'bytes=0-' }, pending,
    })
  }
  expect(request.requestHeaders.oRiGin).toBe(origin)
  expect(request.requestHeaders.REFERER).toBe(origin + '/')
})

test('ignores non-main, missing or foreign origins and non-HTTP requests', () => {
  for (const id of [null, 8]) expect(prepareRequest(request, origin, id)).toBeUndefined()
  for (const override of [
    { webContentsId: undefined }, { requestHeaders: {} as Record<string, string> }, { requestHeaders: { Origin: 'null' } },
    { requestHeaders: { Origin: origin + '.evil' } }, { url: 'file:///a' },
    { url: 'miusk://app/' }, { url: 'wss://music.example/' },
  ]) expect(prepareRequest({ ...request, ...override }, origin, 7)).toBeUndefined()
})

test('leaves the dev server alone and handles other ports', () => {
  const dev = 'http://localhost:3000'
  const details = { ...request, requestHeaders: { Origin: dev, Referer: dev + '/' } }
  expect(prepareRequest({ ...details, url: dev + '/src/main.ts' }, dev, 7)).toBeUndefined()
  expect(prepareRequest({ ...details, url: 'http://localhost:8080/api' }, dev, 7)?.pending.origin).toBe(dev)
})

test('preflights reflect requested headers and override 401/403/404/405', () => {
  const reqHeaders = 'x-custom, authorization'
  const requestHeaders = {
    Origin: origin, 'access-control-request-method': 'PATCH', 'Access-Control-Request-Headers': reqHeaders,
  }
  const result = prepareRequest({ ...request, method: 'OPTIONS', requestHeaders }, origin, 7)!
  expect(result.pending).toEqual({ ...preflight, reqHeaders })
  for (const status of [200, 204, 401, 403, 404, 405, 500]) {
    const response = prepareResponse(result.pending, status)
    expect(response.statusLine).toBe([401, 403, 404, 405].includes(status) ? 'HTTP/1.1 204 No Content' : undefined)
    expect(response.responseHeaders).toEqual({
      'Access-Control-Allow-Origin': [origin],
      'Access-Control-Allow-Methods': ['GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS'],
      'Access-Control-Allow-Headers': [reqHeaders],
      'Access-Control-Max-Age': ['600'],
    })
  }
  const synthetic = prepareResponse(preflight, 403, { 'content-length': ['42'], 'Transfer-Encoding': ['chunked'] })
  expect(synthetic.responseHeaders).toEqual(prepareResponse(preflight, 204).responseHeaders)
  const defaults = prepareResponse(preflight, 204).responseHeaders!
  for (const name of ['Authorization', 'Content-Type', 'Range']) {
    expect(defaults['Access-Control-Allow-Headers'][0]).toContain(name)
  }
})

test('all 3xx responses are untouched even for OPTIONS', () => {
  for (const status of [300, 301, 302, 303, 304, 307, 308, 399]) {
    for (const req of [pending, preflight]) {
      expect(prepareResponse(req, status, { Location: ['/next'] })).toEqual({})
    }
  }
})

test('actual responses preserve media headers and replace conflicting CORS without credentials', () => {
  const headers = {
    'aCCess-control-allow-origin': ['*'], 'Access-Control-Allow-Credentials': ['true'],
    'Content-Range': ['bytes 0-1/2'], ETag: ['abc'],
  }
  for (const req of [pending, { origin, method: 'OPTIONS' }]) {
    for (const status of [206, 403, 405, 500]) {
      expect(prepareResponse(req, status, headers)).toEqual({
        responseHeaders: {
          'Content-Range': ['bytes 0-1/2'], ETag: ['abc'],
          'Access-Control-Allow-Origin': [origin],
          'Access-Control-Expose-Headers': [
            'Content-Length, Content-Range, Accept-Ranges, ETag, Cache-Control, X-Request-Id, X-Miusk-Delivery, X-Miusk-Output-Rate, X-Miusk-Source-Hash',
          ],
        },
      })
    }
  }
  expect(headers['aCCess-control-allow-origin']).toEqual(['*'])
})

test('session hooks bound pending requests and clean up every terminal event', async () => {
  let before!: (details: typeof request & { id: number }, callback: (value: BeforeSendResponse) => void) => void
  let received!: (details: { id: number; statusCode: number }, callback: (value: HeadersReceivedResponse) => void) => void
  let completed!: (details: { id: number }) => void
  let failed!: typeof completed
  let userAgent = ''
  let mainId: number | null = 7
  const session = {
    setUserAgent(value: string) { userAgent = value },
    webRequest: {
      onBeforeSendHeaders(_filter: unknown, fn: typeof before) { before = fn },
      onHeadersReceived(_filter: unknown, fn: typeof received) { received = fn },
      onCompleted(_filter: unknown, fn: typeof completed) { completed = fn },
      onErrorOccurred(_filter: unknown, fn: typeof failed) { failed = fn },
    },
  }
  const slow = Promise.withResolvers<Response>()
  const info = () => Response.json({ service: 'miusk', nativeApi: { supportedMajorVersions: [1] } })
  const network = setupDesktopNetwork(session as unknown as Session, {
    fetch: async url => {
      if (url.includes('slow.example')) return slow.promise
      if (url.includes('wrong.example')) return Response.json({ service: 'other' })
      return info()
    },
    userAgent: 'Miusk', getRendererOrigin: () => origin, getMainWebContentsId: () => mainId,
  })
  expect(userAgent).toBe('Miusk')
  const base = 'https://music.example/sub'
  const endpoint = base + '/api/v1/tracks'
  function send(id: number, url = endpoint) {
    let result: BeforeSendResponse | undefined
    before({ ...request, url, id }, value => { result = value })
    return result
  }
  function receive(id: number, statusCode = 200) {
    let result: HeadersReceivedResponse | undefined
    received({ id, statusCode }, value => { result = value })
    return result
  }
  expect(send(5)).toEqual({})
  const old = network.probe('https://slow.example')
  await network.probe(base + '/')
  slow.resolve(info())
  await old
  for (const url of ['https://slow.example/api/v1/tracks', 'https://music.example/api/v1/tracks',
    'https://music.example:8443/sub/api/v1/tracks', base + '/api/v10/tracks', base + '/admin']) {
    expect(send(5, url)).toEqual({})
  }
  expect(send(5)).toHaveProperty('requestHeaders')
  await network.probe('https://wrong.example')
  expect(receive(5)).toEqual({})
  expect(send(5)).toEqual({})
  expect(send(5, 'https://wrong.example/api/v1/tracks')).toEqual({})
  await network.probe(base)
  network.reset()
  expect(send(5)).toEqual({})
  await network.probe(base)
  for (let id = 0; id <= 1024; id++) send(id)
  expect(receive(0)).toEqual({})
  expect(receive(1024)).toEqual(prepareResponse(pending, 200))
  expect(receive(1024)).toEqual({})
  completed({ id: 1 })
  failed({ id: 2 })
  expect(receive(1)).toEqual({})
  expect(receive(2)).toEqual({})
  expect(receive(3, 302)).toEqual({})
  expect(receive(3)).toEqual({})
  mainId = null
  expect(send(4)).toEqual({})
  expect(receive(4)).toEqual({})
})
