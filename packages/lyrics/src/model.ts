// Format-independent parse result consumed by the timeline normalizer.
export interface ParsedLyricWord {
  startTimeMs: number
  endTimeMs?: number
  text: string
}

export type LyricVoiceRole = 'M' | 'F' | 'D'

export interface ParsedLyricLine {
  timeMs: number
  endTimeMs?: number
  text: string
  words?: ParsedLyricWord[]
  translation?: string
  romanization?: string
  /** Explicit voice / vocal lane identifier, e.g. `1`, `2`, `lead`. */
  voice?: string
  /** Background vocal line; rendered secondary and never chosen as scroll anchor over leads. */
  background?: boolean
  /** Duet role: male (left), female (right), or duet/chorus (center). */
  role?: LyricVoiceRole
}

export interface ParsedLyrics {
  isSynced: boolean
  isWordSynced: boolean
  lines: ParsedLyricLine[]
  plainText: string
  offsetMs: number
}

export interface LyricVoiceIdentity {
  voice?: string
  background?: boolean
  role?: LyricVoiceRole
}

/**
 * Canonical vocal-lane key shared by parsing, timed-blank closing and timeline
 * fallback. A role without an explicit voice still occupies its own lane.
 */
export function lyricVoiceKey(line: LyricVoiceIdentity): string {
  const voice = line.voice?.trim() || line.role || ''
  return `${voice}\u0000${line.background ? 'bg' : 'fg'}\u0000${line.role ?? ''}`
}

// Compatibility aliases for the existing public API.
export type LrcWord = ParsedLyricWord
export type LrcLine = ParsedLyricLine
