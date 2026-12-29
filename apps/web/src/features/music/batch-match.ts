import type {
  BatchMatchFields,
  BatchMatchResult,
  MetadataProvider,
  TrackResponse,
  TrackSelectionFilters,
} from '@miusk/shared'
import { onlineFields } from './match-selection'

export const batchKinds = { tags: '元数据', lyrics: '歌词', artworkId: '封面' }
export type BatchKind = keyof typeof batchKinds
export type BatchMatchSource =
  | { kind: 'tracks'; tracks: TrackResponse[] }
  | {
      kind: 'selection'
      filters: TrackSelectionFilters
      excludeIds: string[]
      total: number
    }
export interface Options {
  fields: BatchMatchFields
  filename: boolean
  concurrent: number
  manual: boolean
  excluded: string[]
  limit: number
}

export function initialOptions(kind: BatchKind): Options {
  const fields: BatchMatchFields = {}
  for (const field of kind === 'tags' ? onlineFields : [kind]) fields[field] = 'FILL'
  return { fields, filename: false, concurrent: 2, manual: false, excluded: [], limit: 4 }
}

export function activeSources(sources: MetadataProvider[], options: Options) {
  return options.manual
    ? sources.filter((s) => !options.excluded.includes(s.id))
    : sources.slice(0, options.limit)
}

export interface BatchRow {
  track: TrackResponse
  result?: BatchMatchResult
  source?: string
  providerId?: string
  selected?: boolean
  saved?: boolean
  error?: string
}

export async function matchTrack(
  track: TrackResponse,
  sources: MetadataProvider[],
  fetch: (providerId: string) => Promise<BatchMatchResult>,
  signal: AbortSignal,
): Promise<BatchRow> {
  let fallback: BatchRow = { track }
  let error = ''
  for (const source of sources) {
    if (signal.aborted) break
    try {
      const result = await fetch(source.id)
      const row = {
        track,
        result,
        source: source.name,
        providerId: source.id,
        selected: result.status === 'READY',
      }
      if (['READY', 'SKIPPED', 'UNCHANGED'].includes(result.status)) return row
      if (
        !fallback.result ||
        result.status === 'AMBIGUOUS' ||
        (result.status === 'UNAVAILABLE' && fallback.result.status === 'UNMATCHED')
      )
        fallback = row
    } catch (e) {
      error = source.name + ' · ' + (e as Error).message
    }
  }
  return error ? { track, error } : fallback
}

export async function runQueue<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal,
  task: (item: T) => Promise<void>,
) {
  let index = 0
  async function worker() {
    while (!signal.aborted && index < items.length) await task(items[index++])
  }
  await Promise.all(Array.from({ length: Math.min(items.length, concurrency) }, worker))
}

// Re-created image handles are random. Compare the verified bytes instead.
export function samePreview(previous: BatchMatchResult, current: BatchMatchResult) {
  if (previous.revision !== current.revision || !current.previewId || current.status !== 'READY')
    return false
  if (
    JSON.stringify(previous.candidate) !== JSON.stringify(current.candidate) ||
    JSON.stringify(previous.before) !== JSON.stringify(current.before) ||
    previous.lyrics !== current.lyrics
  )
    return false
  if ('artworkId' in previous.changes || 'artworkId' in current.changes) {
    return !!previous.coverDigest && previous.coverDigest === current.coverDigest
  }
  return JSON.stringify(previous.changes) === JSON.stringify(current.changes)
}
