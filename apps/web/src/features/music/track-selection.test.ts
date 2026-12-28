import { expect, test } from 'bun:test'
import type { TrackResponse } from '@miusk/shared'
import { collectTracks } from './track-row-utils'

test('library selection loads the entire result, including a partial final page', async () => {
  const calls: number[][] = []
  const tracks = await collectTracks(
    541,
    async (offset, limit) => {
      calls.push([offset, limit])
      const items = Array.from(
        { length: limit },
        (_, i) => ({ id: String(offset + i) }) as TrackResponse,
      )
      return { items, total: 541, offset, limit }
    },
    new AbortController().signal,
  )
  expect(calls).toEqual([
    [0, 500],
    [500, 41],
  ])
  expect(tracks.length).toBe(541)
  expect(tracks[540].id).toBe('540')
})

test('a changing, incomplete or cancelled result cannot replace the current selection', async () => {
  const controller = new AbortController()
  const one = { id: 'one' } as TrackResponse
  const page = { offset: 0, limit: 2, total: 2, items: [one] }
  for (const result of [page, { ...page, total: 3 }, { ...page, items: [] }]) {
    await expect(collectTracks(2, async () => result, controller.signal)).rejects.toThrow()
  }
  await expect(
    collectTracks(
      2,
      async () => {
        controller.abort()
        return page
      },
      controller.signal,
    ),
  ).rejects.toThrow()
})
