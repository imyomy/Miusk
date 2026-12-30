import type { TrackResponse, TrackSelectionFilters } from '@miusk/shared'

export type TrackSelectionState =
  | { scope: string; kind: 'manual'; tracks: TrackResponse[] }
  | {
      scope: string
      kind: 'filtered'
      filters: TrackSelectionFilters
      excludedIds: string[]
      total: number
    }

export function createManualSelection(scope: string, tracks: TrackResponse[]): TrackSelectionState {
  return { scope, kind: 'manual', tracks }
}

export function createFilteredSelection(
  scope: string,
  filters: TrackSelectionFilters,
  total: number,
): TrackSelectionState {
  return { scope, kind: 'filtered', filters: { ...filters }, excludedIds: [], total }
}

export function selectionCount(state: TrackSelectionState | null): number {
  if (!state) return 0
  if (state.kind === 'manual') return state.tracks.length
  return Math.max(0, state.total - state.excludedIds.length)
}

export function isTrackSelected(state: TrackSelectionState | null, id: string): boolean {
  if (!state) return false
  if (state.kind === 'manual') return state.tracks.some((track) => track.id === id)
  return !state.excludedIds.includes(id)
}

export function toggleTrackSelection(
  state: TrackSelectionState | null,
  track: TrackResponse,
): TrackSelectionState | null {
  if (!state) return null
  if (state.kind === 'manual') {
    const exists = state.tracks.some((item) => item.id === track.id)
    return {
      ...state,
      tracks: exists
        ? state.tracks.filter((item) => item.id !== track.id)
        : [...state.tracks, track],
    }
  }
  const excluded = new Set(state.excludedIds)
  if (excluded.has(track.id)) excluded.delete(track.id)
  else excluded.add(track.id)
  return { ...state, excludedIds: [...excluded] }
}

export function togglePageSelection(
  state: TrackSelectionState | null,
  pageTracks: TrackResponse[],
): TrackSelectionState | null {
  if (!state) return null
  if (state.kind === 'manual') {
    const ids = new Set(pageTracks.map((track) => track.id))
    const allSelected =
      pageTracks.length > 0 &&
      pageTracks.every((track) => state.tracks.some((item) => item.id === track.id))
    return {
      ...state,
      tracks: allSelected
        ? state.tracks.filter((item) => !ids.has(item.id))
        : [
            ...state.tracks,
            ...pageTracks.filter((track) => !state.tracks.some((item) => item.id === track.id)),
          ],
    }
  }
  const excluded = new Set(state.excludedIds)
  const allSelected =
    pageTracks.length > 0 && pageTracks.every((track) => !excluded.has(track.id))
  for (const track of pageTracks) {
    if (allSelected) excluded.add(track.id)
    else excluded.delete(track.id)
  }
  return { ...state, excludedIds: [...excluded] }
}

export function clearSelectionExclusions(
  state: TrackSelectionState | null,
): TrackSelectionState | null {
  return state?.kind === 'filtered' ? { ...state, excludedIds: [] } : state
}


export function validateSelectionState(
  state: TrackSelectionState | null,
  options: {
    visibleIds: Set<string>
    knownPageIds?: Set<string>
    fullList: boolean
    total: number
  },
): TrackSelectionState | null {
  if (!state) return null
  if (state.kind === 'filtered') {
    if (options.total <= 0) return null
    return state.total === options.total ? state : { ...state, total: options.total }
  }
  if (state.tracks.length === 0) return state
  const tracks = state.tracks.filter((track) => {
    if (options.fullList) return options.visibleIds.has(track.id)
    if (!options.knownPageIds?.has(track.id)) return true
    return options.visibleIds.has(track.id)
  })
  return tracks.length === state.tracks.length ? state : { ...state, tracks }
}
