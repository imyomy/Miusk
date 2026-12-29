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
