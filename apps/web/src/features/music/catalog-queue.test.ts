import { expect, test } from 'bun:test'
import type { TrackResponse } from '@miusk/shared'
import { loadCatalogQueue } from './catalog-queue'

const tracks = Array.from({ length: 1037 }, (_, i) => ({ id: String(i) } as TrackResponse))

for (const shuffle of [false, true]) {
  test(`catalog playback starts on the requested track and includes every page (shuffle=${shuffle})`, async () => {
    const offsets: number[] = []
    const result = await loadCatalogQueue({
      total: tracks.length, start: 1031, shuffle,
      async page(offset, limit) {
        offsets.push(offset)
        return tracks.slice(offset, offset + limit)
      },
    }, () => true, (track) => {
      expect(offsets).toEqual([1000])
      expect(track).toBe(tracks[1031])
    })
    expect(result?.tracks[result.index]).toBe(tracks[1031])
    expect(result?.tracks.length).toBe(tracks.length)
    expect(new Set(result?.tracks)).toEqual(new Set(tracks))
    if (!shuffle) expect(result?.tracks).toEqual(tracks)
  })
}

test('a superseded catalog request cannot start playback', async () => {
  const result = await loadCatalogQueue({
    total: tracks.length, start: 0, shuffle: false,
    page: async () => tracks.slice(0, 500),
  }, () => false, () => { throw new Error('unexpected playback') })
  expect(result).toBeUndefined()
})

test('a visible row starts synchronously before loading the rest of the catalog', async () => {
  let started = false
  const loading = loadCatalogQueue({
    total: tracks.length, start: 378, initial: tracks[378], shuffle: false,
    async page(offset, limit) {
      expect(limit).toBeLessThanOrEqual(200)
      return tracks.slice(offset, offset + limit)
    },
  }, () => true, () => { started = true })
  expect(started).toBe(true)
  expect((await loading)?.tracks).toEqual(tracks)
})
