import type {
  MetadataField,
  ResolvedMatch,
  TrackMetadata,
  TrackMatch,
  TrackResponse,
} from '@miusk/shared'
import { tagLabel } from './track-tags'

export type MatchField = MetadataField | 'lyrics'
export type Picks = Partial<Record<MatchField, string>>
export const label = (key: MatchField) => (key === 'lyrics' ? '歌词' : tagLabel(key))
export const display = (v: unknown) => (Array.isArray(v) ? v.join(' / ') : String(v ?? ''))

export function selectedFields(
  meta: TrackMetadata,
  results: ResolvedMatch[],
  preferred: ResolvedMatch | undefined,
  picks: Picks,
) {
  const choices: Picks = {}
  if (preferred) {
    for (const key of Object.keys(preferred.tags) as MetadataField[]) {
      if (
        !meta.lockedFields.includes(key) &&
        JSON.stringify(preferred.tags[key]) !== JSON.stringify(meta.values[key])
      ) {
        choices[key] = preferred.resultId
      }
    }
  }
  for (const key of Object.keys(picks) as MatchField[]) {
    const id = picks[key]
    if (id && results.some((r) => r.resultId === id)) choices[key] = id
    else delete choices[key]
  }
  return choices
}

export const onlineFields = [
  'title',
  'artists',
  'albumTitle',
  'albumArtists',
  'releaseDate',
  'genres',
  'trackNumber',
  'discNumber',
  'comment',
] as const

export function offered(
  meta: TrackMetadata,
  lyrics: string,
  result: ResolvedMatch,
  key: MatchField,
) {
  if (key === 'artworkId') return result.cover && !result.sameCover
  if (key === 'lyrics') return !!result.lyrics && result.lyrics !== lyrics
  return (
    !!display(result.tags[key]) &&
    JSON.stringify(result.tags[key]) !== JSON.stringify(meta.values[key])
  )
}

// Promote the likely recording while retaining provider order within each group.
export function candidatePriority(
  track: Pick<TrackResponse, 'durationMs' | 'title'>,
  candidate: TrackMatch,
) {
  const differentTitle =
    display(candidate.tags.title).trim().toLowerCase() !== track.title.trim().toLowerCase()
  if (!track.durationMs || !candidate.durationMs) return differentTitle ? 3 : 1
  if (Math.abs(track.durationMs - candidate.durationMs) > 4000) return 3
  return differentTitle ? 2 : 0
}
