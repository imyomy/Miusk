import { describe, expect, test } from 'bun:test'
import {
  appendVary,
  isCompressibleContentType,
  isCompressibleResponse,
  isCompressibleStaticResponse,
  negotiateEncoding,
  negotiateEncodings,
} from '../server-compression.mjs'

function responseHeaders(init: Record<string, string>) {
  return new Headers(init)
}

describe('negotiateEncoding', () => {
  test('respects q-values and preference', () => {
    expect(negotiateEncoding('gzip, deflate, br')).toBe('br')
    expect(negotiateEncoding('br;q=0.5, gzip;q=1')).toBe('gzip')
    expect(negotiateEncoding('br;q=0, gzip;q=0.5')).toBe('gzip')
    expect(negotiateEncoding('gzip;q=0, br;q=0')).toBeNull()
    expect(negotiateEncoding('*')).toBe('br')
    expect(negotiateEncoding('identity')).toBeNull()
    expect(negotiateEncodings('br;q=0, gzip;q=0.5')).toEqual(['gzip'])
  })

  test('honors explicit identity preferences and ties', () => {
    expect(negotiateEncoding('identity;q=1, gzip;q=0.1')).toBeNull()
    expect(negotiateEncodings('identity;q=1, gzip;q=0.1, br;q=0.5')).toEqual([])
    expect(negotiateEncoding('identity;q=0.8, gzip;q=0.9')).toBe('gzip')
    expect(negotiateEncoding('identity;q=0, gzip;q=0.1')).toBe('gzip')
  })
})

describe('compression response selection', () => {
  const requestHeaders = new Headers({ 'accept-encoding': 'br, gzip' })

  test('compresses textual responses and skips binary or ranged ones', () => {
    expect(
      isCompressibleResponse({
        method: 'GET',
        requestHeaders,
        status: 200,
        responseHeaders: responseHeaders({ 'content-type': 'text/html; charset=utf-8' }),
      }),
    ).toBe(true)
    expect(
      isCompressibleResponse({
        method: 'GET',
        requestHeaders,
        status: 200,
        responseHeaders: responseHeaders({ 'content-type': 'application/json; charset=utf-8' }),
      }),
    ).toBe(true)
    expect(isCompressibleContentType('image/svg+xml')).toBe(true)
    expect(isCompressibleContentType('text/event-stream; charset=utf-8')).toBe(false)
    expect(isCompressibleContentType('audio/flac')).toBe(false)
  })

  test('skips HEAD, no-body, ranges, SSE, encoded, empty, and no-transform responses', () => {
    const base = {
      method: 'GET',
      requestHeaders,
      status: 200,
      responseHeaders: responseHeaders({ 'content-type': 'application/json' }),
    }
    expect(isCompressibleResponse({ ...base, method: 'HEAD' })).toBe(false)
    for (const status of [204, 206, 304]) {
      expect(isCompressibleResponse({ ...base, status })).toBe(false)
    }
    expect(
      isCompressibleResponse({
        ...base,
        requestHeaders: new Headers({ range: 'bytes=0-100', 'accept-encoding': 'gzip' }),
      }),
    ).toBe(false)
    expect(
      isCompressibleResponse({
        ...base,
        responseHeaders: responseHeaders({ 'content-type': 'text/event-stream' }),
      }),
    ).toBe(false)
    expect(
      isCompressibleResponse({
        ...base,
        responseHeaders: responseHeaders({
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        }),
      }),
    ).toBe(false)
    expect(
      isCompressibleResponse({
        ...base,
        responseHeaders: responseHeaders({
          'content-type': 'application/json',
          'content-range': 'bytes 0-10/100',
        }),
      }),
    ).toBe(false)
    expect(
      isCompressibleResponse({
        ...base,
        responseHeaders: responseHeaders({ 'content-type': 'application/json', 'content-length': '0' }),
      }),
    ).toBe(false)
    expect(
      isCompressibleResponse({
        ...base,
        responseHeaders: responseHeaders({
          'content-type': 'application/json',
          'cache-control': 'no-cache, no-transform',
        }),
      }),
    ).toBe(false)
  })

  test('static responses do not precompress Range requests', () => {
    const contentType = 'text/javascript; charset=utf-8'
    expect(
      isCompressibleStaticResponse({
        rangeHeader: undefined,
        contentType,
      }),
    ).toBe(true)
    expect(
      isCompressibleStaticResponse({
        rangeHeader: 'bytes=0-1023',
        contentType,
      }),
    ).toBe(false)
    expect(
      isCompressibleStaticResponse({
        rangeHeader: undefined,
        contentType: 'audio/flac',
      }),
    ).toBe(false)
  })

  test('appends Vary without duplicating it', () => {
    expect(appendVary(undefined, 'Accept-Encoding')).toBe('Accept-Encoding')
    expect(appendVary('Cookie', 'Accept-Encoding')).toBe('Cookie, Accept-Encoding')
    expect(appendVary('accept-encoding, Cookie', 'Accept-Encoding')).toBe('accept-encoding, Cookie')
  })
})
