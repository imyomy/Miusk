import { expect, test } from 'bun:test'
import { selectedFields, candidatePriority } from './match-selection'
import type { TrackMetadata } from '@miusk/shared'

test('default source respects locks, user picks and version changes', () => {
  const meta: TrackMetadata = {
    revision: 1,
    values: { title: 'Song', artists: ['Artist'] },
    lockedFields: ['title'],
    sources: {},
    fileValues: {},
  }
  const a = {
    resultId: 'a',
    tags: { title: 'New', artists: ['Artist'], albumTitle: 'A' },
    cover: true,
    sameCover: false,
    lyrics: 'L',
    warnings: [],
  }
  const b = { ...a, resultId: 'b' }
  expect(selectedFields(meta, [a], undefined, {})).toEqual({})
  expect(selectedFields(meta, [a], a, {})).toEqual({ albumTitle: 'a' })
  const picks = { title: 'b', lyrics: 'a', albumTitle: '' }
  expect(selectedFields(meta, [a, b], a, picks)).toEqual({ title: 'b', lyrics: 'a' })
  expect(selectedFields(meta, [a], a, picks)).toEqual({ lyrics: 'a' })
})

test('versions near the local duration precede short edits and live versions', () => {
  const track = { title: 'Song', durationMs: 326000 }
  const candidate = { candidateId: 'a', tags: { title: 'SONG' }, cover: false, durationMs: 324000 }
  const original = candidatePriority(track, candidate)
  expect(original).toBeLessThan(candidatePriority(track, { ...candidate, durationMs: 239000 }))
  expect(original).toBeLessThan(
    candidatePriority(track, { ...candidate, tags: { title: 'Song (Live)' } }),
  )
})
