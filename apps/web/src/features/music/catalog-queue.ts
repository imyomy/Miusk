import type { TrackResponse } from '@miusk/shared'
import { shuffleTracks } from './track-row-utils'

export interface CatalogQueue {
  total: number
  start: number
  shuffle: boolean
  page: (offset: number, limit: number) => Promise<TrackResponse[]>
}

// Request the starting page first so playback needn't wait for a large library.
export async function loadCatalogQueue(
  { total, start, shuffle, page }: CatalogQueue,
  active: () => boolean,
  begin: (track: TrackResponse) => void,
) {
  const size = 500
  const first = Math.floor(start / size) * size
  const tracks: TrackResponse[] = []
  for (let offset = first; offset < total;) {
    const items = await page(offset, Math.min(size, (offset < first ? first : total) - offset))
    if (!active()) return
    if (!items.length) throw new Error('曲目列表已变化，请刷新后重试')
    if (offset === first) {
      const track = items[start - first]
      if (!track) throw new Error('未找到要播放的曲目')
      begin(track)
    }
    for (const [index, item] of items.entries()) tracks[offset + index] = item
    offset += items.length
    if (offset >= total && first > 0) offset = 0
    if (offset === first) break
  }
  if (!shuffle) return { tracks, index: start }
  const [head] = tracks.splice(start, 1)
  return { tracks: [head, ...shuffleTracks(tracks)], index: 0 }
}
