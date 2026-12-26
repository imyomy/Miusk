import type { TrackResponse } from '@miusk/shared'
import { shuffleTracks } from './track-row-utils'

export interface CatalogQueue {
  total: number
  start: number
  shuffle: boolean
  initial?: TrackResponse
  page: (offset: number, limit: number) => Promise<TrackResponse[]>
}

// Request the starting page first so playback needn't wait for a large library.
export async function loadCatalogQueue(
  { total, start, shuffle, initial, page }: CatalogQueue,
  active: () => boolean,
  begin: (track: TrackResponse) => void,
) {
  // LibraryService caps track responses at 200, even for larger limits.
  const size = 200
  const first = Math.floor(start / size) * size
  const tracks: TrackResponse[] = []
  if (initial) begin(initial)
  for (let loaded = 0; loaded < total;) {
    const offset = (first + loaded) % total
    const limit = Math.min(size, total - offset, total - loaded)
    const items = await page(offset, limit)
    if (!active()) return
    if (items.length !== limit || (initial && !loaded && items[start - first]?.id !== initial.id)) {
      throw new Error('曲目列表已变化，请刷新后重试')
    }
    if (!initial && !loaded) begin(items[start - first])
    for (const [index, item] of items.entries()) tracks[offset + index] = item
    loaded += items.length
  }
  if (!shuffle) return { tracks, index: start }
  const [head] = tracks.splice(start, 1)
  return { tracks: [head, ...shuffleTracks(tracks)], index: 0 }
}
