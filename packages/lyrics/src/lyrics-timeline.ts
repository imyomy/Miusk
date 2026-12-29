import type { ParsedLyricLine, ParsedLyricWord } from './model'

export interface LyricWord {
  timeMs: number
  endTimeMs: number
  word: string
}

export interface LyricLine {
  timeMs: number
  endTimeMs: number
  /** Whether this line carries explicit word-level timestamps (distinct from line-level fallback). */
  isWordSynced: boolean
  words: LyricWord[]
  translation: string
  romanization: string
}

/**
 * Finds the active lyric line index for the given playback position in milliseconds.
 * Returns -1 when before the first line or when there are no lines.
 */
export function findActiveLyricIndex(
  lines: readonly { timeMs: number }[],
  currentTimeMs: number,
): number {
  if (lines.length === 0 || !Number.isFinite(currentTimeMs)) return -1
  if (currentTimeMs < lines[0].timeMs) return -1

  let low = 0
  let high = lines.length - 1
  let result = -1

  while (low <= high) {
    const mid = (low + high) >> 1
    if (lines[mid].timeMs <= currentTimeMs) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return result
}

export function linePosition(lines: LyricLine[], ms: number) {
  const last = findActiveLyricIndex(lines, ms)
  const index = last >= 0 && ms < lines[last].endTimeMs ? last : -1
  return { index, pastCount: index < 0 ? last + 1 : index }
}

const FALLBACK_LAST_LINE_DURATION_MS = 5000

function normalizeWords(
  rawWords: readonly ParsedLyricWord[],
  explicitLineEndMs: number | undefined,
  fallbackEndMs: number,
): LyricWord[] {
  const words: LyricWord[] = []
  let prevEnd = 0

  for (let i = 0; i < rawWords.length; i++) {
    const current = rawWords[i]
    const rawStart = Number.isFinite(current.startTimeMs)
      ? Math.max(0, Math.round(current.startTimeMs))
      : prevEnd
    const timeMs = Math.max(prevEnd, rawStart)

    let rawEnd: number
    if (current.endTimeMs !== undefined && Number.isFinite(current.endTimeMs)) {
      rawEnd = Math.max(0, Math.round(current.endTimeMs))
    } else if (
      i + 1 < rawWords.length &&
      Number.isFinite(rawWords[i + 1].startTimeMs)
    ) {
      rawEnd = Math.max(0, Math.round(rawWords[i + 1].startTimeMs))
    } else if (
      explicitLineEndMs !== undefined &&
      Number.isFinite(explicitLineEndMs)
    ) {
      rawEnd = Math.max(0, Math.round(explicitLineEndMs))
    } else {
      rawEnd = fallbackEndMs
    }

    const endTimeMs = Math.max(timeMs, rawEnd)
    words.push({
      timeMs,
      endTimeMs,
      word: current.text,
    })
    prevEnd = endTimeMs
  }

  // Give the last visible word at least one millisecond to finish its reveal.
  let lastVisibleIdx = words.length - 1
  while (
    lastVisibleIdx >= 0 &&
    words[lastVisibleIdx].word.trim().length === 0
  ) {
    lastVisibleIdx--
  }
  if (lastVisibleIdx >= 0) {
    const lastVisible = words[lastVisibleIdx]
    if (lastVisible.endTimeMs <= lastVisible.timeMs) {
      lastVisible.endTimeMs = lastVisible.timeMs + 1
    }
    for (let k = lastVisibleIdx + 1; k < words.length; k++) {
      words[k].timeMs = Math.max(words[k].timeMs, lastVisible.endTimeMs)
      words[k].endTimeMs = Math.max(words[k].endTimeMs, words[k].timeMs)
    }
  }

  return words
}

export function buildLyricsTimeline(
  lines: readonly ParsedLyricLine[],
  trackDurationMs = 0,
): LyricLine[] {
  if (lines.length === 0) return []

  const safeTrackDuration =
    Number.isFinite(trackDurationMs) && trackDurationMs > 0
      ? Math.round(trackDurationMs)
      : 0

  if (lines.some((line, i) => i > 0 && line.timeMs < lines[i - 1].timeMs)) {
    lines = [...lines].sort((a, b) => a.timeMs - b.timeMs)
  }

  // Offset clamping can put thousands of lines at zero. Resolve the
  // next distinct timestamp once per group, not once per line.
  let nextStart = Infinity
  let fallback = 0
  const result = new Array<LyricLine>(lines.length)
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]
    const start = Math.max(0, Math.round(line.timeMs))
    if (start !== nextStart) {
      fallback = Number.isFinite(nextStart) && nextStart > start
        ? nextStart
        : safeTrackDuration > start
          ? safeTrackDuration
          : start + FALLBACK_LAST_LINE_DURATION_MS
      nextStart = start
    }
    const end =
      line.endTimeMs !== undefined && Number.isFinite(line.endTimeMs)
        ? Math.max(start + 1, Math.round(line.endTimeMs))
        : fallback
    const isWordSynced = Boolean(line.words?.length)
    const words = isWordSynced
      ? normalizeWords(line.words!, line.endTimeMs, fallback)
      : [{ timeMs: start, endTimeMs: end, word: line.text }]
    const timeMs = words[0].timeMs
    result[index] = {
      timeMs,
      endTimeMs: Math.max(timeMs + 1, words[words.length - 1].endTimeMs),
      isWordSynced,
      words,
      translation: line.translation ?? '',
      romanization: line.romanization ?? '',
    }
  }
  return result.sort((a, b) => a.timeMs - b.timeMs)
}

// Display-only rows keep the public timeline and seek targets free of placeholders.
export type DisplayLine = LyricLine & { instrumental?: true }

export function buildDisplayLines(lines: LyricLine[]): DisplayLine[] {
  const rows: DisplayLine[] = []
  let end = 0
  for (const line of lines) {
    const gap = line.timeMs - end
    if (gap >= 5000) {
      rows.push({
        instrumental: true,
        timeMs: end,
        endTimeMs: line.timeMs,
        isWordSynced: true,
        translation: '',
        romanization: '',
        words: [0, 1, 2].map(i => ({
          word: '●',
          timeMs: end + Math.round(gap * i / 3),
          endTimeMs: end + Math.round(gap * (i + 1) / 3),
        })),
      })
    }
    rows.push(line)
    end = Math.max(end, line.endTimeMs)
  }
  return rows
}
