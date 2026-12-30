import { expect, test } from 'bun:test'
import type { TrackResponse } from '@miusk/shared'
import {
  clearSelectionExclusions,
  createFilteredSelection,
  createManualSelection,
  isTrackSelected,
  selectionCount,
  togglePageSelection,
  toggleTrackSelection,
  validateSelectionState,
} from './track-selection'

const track = (id: string) => ({ id, title: id }) as TrackResponse

test('filtered select-all keeps only filters and exclusions instead of track rows', () => {
  let state = createFilteredSelection('scope', { q: '晚风', libraryId: 'lib' }, 100_000)
  expect(selectionCount(state)).toBe(100_000)
  expect(isTrackSelected(state, 'a')).toBe(true)
  state = toggleTrackSelection(state, track('a'))
  expect(selectionCount(state)).toBe(99_999)
  expect(isTrackSelected(state, 'a')).toBe(false)
  expect(state.kind === 'filtered' && state.excludedIds).toEqual(['a'])
  state = toggleTrackSelection(state, track('a'))
  expect(selectionCount(state)).toBe(100_000)
  expect(state.kind === 'filtered' && state.excludedIds).toEqual([])
})

test('page toggles preserve manual and exclusion selections across pages', () => {
  const page = [track('1'), track('2')]
  let manual = createManualSelection('scope', [track('0')])
  manual = togglePageSelection(manual, page)!
  expect(manual.kind === 'manual' && manual.tracks.map((t) => t.id)).toEqual(['0', '1', '2'])
  manual = togglePageSelection(manual, page)!
  expect(manual.kind === 'manual' && manual.tracks.map((t) => t.id)).toEqual(['0'])

  let filtered = createFilteredSelection('scope', { genreId: 'g' }, 10)
  filtered = togglePageSelection(filtered, page)!
  expect(filtered.kind === 'filtered' && filtered.excludedIds).toEqual(['1', '2'])
  expect(selectionCount(filtered)).toBe(8)
  filtered = toggleTrackSelection(filtered, track('1'))!
  expect(filtered.kind === 'filtered' && filtered.excludedIds).toEqual(['2'])
  filtered = clearSelectionExclusions(filtered)!
  expect(selectionCount(filtered)).toBe(10)
})


test('restored selections drop removed objects and refresh filtered totals', () => {
  const manual = createManualSelection('scope', [track('a'), track('b'), track('c')])
  const pruned = validateSelectionState(manual, {
    visibleIds: new Set(['a', 'c']),
    knownPageIds: new Set(['b']),
    fullList: false,
    total: 3,
  })
  expect(pruned?.kind === 'manual' && pruned.tracks.map(t => t.id)).toEqual(['a', 'c'])

  const favorites = createManualSelection('favorites', [track('a'), track('b')])
  expect(
    validateSelectionState(favorites, {
      visibleIds: new Set(['a']),
      fullList: true,
      total: 1,
    }),
  ).toMatchObject({ kind: 'manual', tracks: [{ id: 'a' }] })

  const filtered = createFilteredSelection('scope', { q: 'x' }, 10)
  const refreshed = validateSelectionState(filtered, {
    visibleIds: new Set(),
    fullList: false,
    total: 7,
  })
  expect(refreshed?.kind === 'filtered' && refreshed.total).toBe(7)
  expect(
    validateSelectionState(filtered, {
      visibleIds: new Set(),
      fullList: false,
      total: 0,
    }),
  ).toBeNull()
})


test('user-entered empty manual selection is preserved while stale objects are removed', () => {
  const empty = createManualSelection('favorites', [])
  expect(
    validateSelectionState(empty, {
      visibleIds: new Set(['a']),
      fullList: true,
      total: 1,
    }),
  ).toBe(empty)
  const stale = createManualSelection('scope', [track('gone')])
  const remaining = validateSelectionState(stale, {
    visibleIds: new Set(['other']),
    knownPageIds: new Set(['gone']),
    fullList: false,
    total: 1,
  })
  expect(remaining).toMatchObject({ kind: 'manual', tracks: [] })
})
