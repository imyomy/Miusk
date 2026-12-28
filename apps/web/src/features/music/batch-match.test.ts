import { expect, test } from 'bun:test'
import type { TrackResponse, BatchMatchResult } from '@miusk/shared'
import { activeSources, initialOptions, matchTrack, runQueue, samePreview } from './batch-match'
import { offered } from './match-selection'

const sources = ['a', 'b', 'c'].map((id) => ({
  id,
  name: id,
  version: '1',
  capabilities: ['track'],
}))
const track = { id: '1' } as TrackResponse
const outcome = (status: BatchMatchResult['status']): BatchMatchResult => ({
  status,
  revision: 1,
  previewId: status === 'READY' ? 'plan' : null,
  candidate: null,
  before: {},
  changes: {},
  lyrics: null,
})

test('metadata, cover and lyrics batches request separate fields and never overwrite by default', () => {
  const options = initialOptions('tags')
  expect(options.fields.lyrics).toBeUndefined()
  expect(options.fields.artworkId).toBeUndefined()
  expect(Object.values(options.fields).every((v) => v === 'FILL')).toBe(true)
  expect(initialOptions('lyrics').fields).toEqual({ lyrics: 'FILL' })
  expect(initialOptions('artworkId').fields).toEqual({ artworkId: 'FILL' })
  expect(activeSources(sources, { ...options, limit: 1 })).toEqual([sources[0]])
  expect(activeSources(sources, { ...options, manual: true, excluded: ['b'] })).toEqual([
    sources[0],
    sources[2],
  ])
})

test('a failed provider falls back, a reliable hit or protected track stops further requests', async () => {
  const calls: string[] = []
  const signal = new AbortController().signal
  const row = await matchTrack(
    track,
    sources,
    async (id) => {
      calls.push(id)
      if (id === 'a') throw Error('offline')
      return outcome('READY')
    },
    signal,
  )
  expect(calls).toEqual(['a', 'b'])
  expect(row.selected).toBe(true)
  expect(row.source).toBe('b')
  const skip = await matchTrack(track, sources, async () => outcome('SKIPPED'), signal)
  expect(skip.source).toBe('a')
  expect(skip.selected).toBe(false)
  const unsure = await matchTrack(
    track,
    sources,
    async (id) => outcome(id === 'b' ? 'AMBIGUOUS' : 'UNMATCHED'),
    signal,
  )
  expect(unsure.result?.status).toBe('AMBIGUOUS')
  expect(unsure.selected).toBe(false)
})

test('stop finishes in-flight requests without dispatching remaining songs', async () => {
  const controller = new AbortController()
  const calls: number[] = []
  await runQueue([1, 2, 3, 4], 2, controller.signal, async (n) => {
    calls.push(n)
    await Promise.resolve()
    controller.abort()
  })
  expect(calls).toEqual([1, 2])
})

test('identical tags, covers and lyrics are not offered for replacement', () => {
  const meta = {
    values: { artists: ['Artist'] },
    fileValues: {},
    revision: 1,
    lockedFields: [],
    sources: {},
  }
  const result = {
    resultId: 'x',
    tags: meta.values,
    cover: true,
    sameCover: true,
    lyrics: 'here',
    warnings: [],
  }
  expect(offered(meta, 'here', result, 'artists')).toBe(false)
  expect(offered(meta, 'here', result, 'artworkId')).toBe(false)
  expect(offered(meta, 'here', result, 'lyrics')).toBe(false)
  expect(offered(meta, '', result, 'lyrics')).toBe(true)
})

test('expired previews can only be renewed for the exact same revision and payload', () => {
  const old = { ...outcome('READY'), changes: { comment: 'Original' } }
  const fresh = { ...old, previewId: 'another' }
  expect(samePreview(old, fresh)).toBe(true)
  expect(samePreview(old, { ...fresh, revision: 2 })).toBe(false)
  expect(samePreview(old, { ...fresh, changes: { comment: 'Changed' } })).toBe(false)
  expect(samePreview(old, { ...fresh, lyrics: 'Changed' })).toBe(false)
  expect(samePreview(old, outcome('UNCHANGED'))).toBe(false)
  const cover = { ...old, changes: { artworkId: 'a' }, coverDigest: 'same' }
  const other = { ...fresh, changes: { artworkId: 'b' }, coverDigest: 'same' }
  expect(samePreview(cover, other)).toBe(true)
  expect(samePreview(cover, { ...other, coverDigest: 'changed' })).toBe(false)
})
