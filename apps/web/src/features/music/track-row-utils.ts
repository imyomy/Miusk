import type { TrackPageResponse, TrackResponse } from '@miusk/shared'

/** Returns a shuffled copy of the track list (Fisher-Yates). */
export function shuffleTracks(tracks: TrackResponse[]): TrackResponse[] {
  const next = tracks.slice()
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = next[i]
    next[i] = next[j]
    next[j] = temp
  }
  return next
}

// Finish the selection before any edits can reorder the catalog.
export async function collectTracks(
  total: number,
  load: (offset: number, limit: number, signal: AbortSignal) => Promise<TrackPageResponse>,
  signal: AbortSignal,
) {
  const tracks = new Map<string, TrackResponse>()
  while (tracks.size < total) {
    signal.throwIfAborted()
    const page = await load(tracks.size, Math.min(500, total - tracks.size), signal)
    signal.throwIfAborted()
    const expected = tracks.size + page.items.length
    for (const track of page.items) tracks.set(track.id, track)
    if (page.total !== total || !page.items.length || tracks.size !== expected || expected > total) {
      throw Error('曲目列表已变化，请刷新后重新全选')
    }
  }
  return [...tracks.values()]
}
