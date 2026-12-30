import { expect, test } from 'bun:test'
import {
  artworkUpstreamPath,
  artworkUrl,
  isCacheableArtworkUrl,
  resolveArtworkSize,
} from './artwork-url'

test('artwork variants accept only 128 and 384 while preserving legacy thumbnails', () => {
  expect(resolveArtworkSize('128', null)).toEqual({ ok: true, size: 128 })
  expect(resolveArtworkSize('384', null)).toEqual({ ok: true, size: 384 })
  expect(resolveArtworkSize(null, 'true')).toEqual({ ok: true, size: 128 })
  expect(resolveArtworkSize(null, null)).toEqual({ ok: true, size: null })
  expect(resolveArtworkSize('999', null)).toEqual({ ok: false })
  expect(resolveArtworkSize('512', 'true')).toEqual({ ok: false })
  expect(resolveArtworkSize('', null)).toEqual({ ok: false })
})

test('artwork URLs separate small, card and full variants', () => {
  expect(artworkUrl('cover-id')).toBe('/api/artworks/cover-id')
  expect(artworkUrl('cover-id', 128)).toBe('/api/artworks/cover-id?size=128')
  expect(artworkUrl('cover-id', 384)).toBe('/api/artworks/cover-id?size=384')
  expect(artworkUpstreamPath('cover-id', 384)).toBe('/api/v1/artworks/cover-id?size=384')
})

test('cacheable artwork URLs accept only same-shape variants with known sizes', () => {
  const base = 'https://music.example'
  for (const path of [
    '/api/artworks/a',
    '/api/artworks/a?size=128',
    '/api/artworks/a?size=384',
    '/api/artworks/a?thumbnail=true',
    '/api/artworks/a?thumbnail=false',
  ]) {
    expect(isCacheableArtworkUrl(`${base}${path}`)).toBe(true)
  }
  for (const path of [
    '/api/artworks/a?size=999',
    '/api/artworks/a?size=',
    '/api/artworks/a?size=128&size=384',
    '/api/artworks/a?size=128&thumbnail=true',
    '/api/artworks/a?thumbnail=1',
    '/api/artworks/a?account=b',
    '/api/artworks/a/b',
    '/api/avatars/a',
  ]) {
    expect(isCacheableArtworkUrl(`${base}${path}`)).toBe(false)
  }
})
