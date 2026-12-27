import type { MetadataField, ResolvedMatch, TrackMetadata } from '@miusk/shared'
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
