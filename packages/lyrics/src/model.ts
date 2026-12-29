// Format-independent parse result consumed by the timeline normalizer.
export interface ParsedLyricWord {
  startTimeMs: number
  endTimeMs?: number
  text: string
}

export interface ParsedLyricLine {
  timeMs: number
  endTimeMs?: number
  text: string
  words?: ParsedLyricWord[]
  translation?: string
  romanization?: string
}

export interface ParsedLyrics {
  isSynced: boolean
  isWordSynced: boolean
  lines: ParsedLyricLine[]
  plainText: string
  offsetMs: number
}

// Compatibility aliases for the existing public API.
export type LrcWord = ParsedLyricWord
export type LrcLine = ParsedLyricLine
