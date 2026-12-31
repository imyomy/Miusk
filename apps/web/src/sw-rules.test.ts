import { describe, expect, test } from 'bun:test'
import {
  isCacheableStaticAsset,
  isNetworkOnlyRequest,
  isProtectedPath,
} from './sw-rules'

function request(overrides: Partial<{ method: string; mode: string; headers: Set<string> }> = {}) {
  const headers = overrides.headers ?? new Set<string>()
  return {
    method: overrides.method ?? 'GET',
    mode: overrides.mode ?? 'cors',
    headers: { has: (name: string) => headers.has(name.toLowerCase()) },
  }
}

const ORIGIN = 'https://music.example.com'

describe('service worker cache boundaries', () => {
  test('never caches API or playback requests under subpath assets', () => {
    for (const pathname of [
      '/assets/api/v1/artworks/cover?size=128',
      '/assets/api/v1/playback/ticket-token',
      '/sub/assets/api/v1/auth/avatars/user-1',
      '/api/v1/libraries/scans/events',
    ]) {
      const url = new URL(pathname, ORIGIN)
      expect(isProtectedPath(url.pathname)).toBe(true)
      expect(isNetworkOnlyRequest(request(), url)).toBe(true)
      expect(isCacheableStaticAsset(request(), url, ORIGIN)).toBe(false)
    }
  })

  test('does not cache authenticated, ranged, navigational or cross-origin static requests', () => {
    const asset = new URL('/assets/index-abc.js', ORIGIN)
    expect(isCacheableStaticAsset(request(), asset, ORIGIN)).toBe(true)
    expect(isCacheableStaticAsset(request({ headers: new Set(['authorization']) }), asset, ORIGIN)).toBe(false)
    expect(isCacheableStaticAsset(request({ headers: new Set(['range']) }), asset, ORIGIN)).toBe(false)
    expect(isCacheableStaticAsset(request({ method: 'POST' }), asset, ORIGIN)).toBe(false)
    expect(isCacheableStaticAsset(request(), new URL('/assets/index-abc.js', 'https://cdn.example.com'), ORIGIN)).toBe(false)
    expect(isCacheableStaticAsset(request({ mode: 'navigate' }), new URL('/assets/page', ORIGIN), ORIGIN)).toBe(false)
  })

  test('keeps subpath static assets cacheable', () => {
    const asset = new URL('/music/assets/index-abc.css', ORIGIN)
    expect(isCacheableStaticAsset(request(), asset, ORIGIN)).toBe(true)
  })
})
