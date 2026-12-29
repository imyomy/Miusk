import { lyricVoiceKey } from './model'
import type {
  LyricVoiceRole,
  ParsedLyricLine,
  ParsedLyricWord,
} from './model'

export type { LyricVoiceRole }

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
  voice?: string
  background?: boolean
  role?: LyricVoiceRole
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

function upperBound(values: readonly number[], value: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (values[mid] <= value) low = mid + 1
    else high = mid
  }
  return low
}

interface ActivityIndex {
  lines: readonly LyricLine[]
  starts: number[]
  sortedEnds: number[]
  tree: Float64Array
  size: number
}

const activityIndexCache = new WeakMap<readonly LyricLine[], ActivityIndex>()

function buildActivityIndex(lines: readonly LyricLine[]): ActivityIndex {
  const count = lines.length
  const starts = new Array<number>(count)
  const sortedEnds = new Array<number>(count)
  let size = 1
  while (size < count) size <<= 1
  const tree = new Float64Array(size * 2)
  tree.fill(-Infinity)

  for (let i = 0; i < count; i++) {
    starts[i] = lines[i].timeMs
    sortedEnds[i] = lines[i].endTimeMs
    tree[size + i] = lines[i].endTimeMs
  }
  for (let i = size - 1; i >= 1; i--) {
    tree[i] = Math.max(tree[i << 1], tree[(i << 1) | 1])
  }
  sortedEnds.sort((a, b) => a - b)

  return { lines, starts, sortedEnds, tree, size }
}

function getActivityIndex(lines: readonly LyricLine[]): ActivityIndex {
  let index = activityIndexCache.get(lines)
  if (!index) {
    index = buildActivityIndex(lines)
    activityIndexCache.set(lines, index)
  }
  return index
}

function collectActiveIndexes(
  index: ActivityIndex,
  timeMs: number,
  active: number[],
) {
  const lastStarted = upperBound(index.starts, timeMs) - 1
  if (lastStarted < 0) return

  const visit = (node: number, left: number, right: number) => {
    if (left > lastStarted || index.tree[node] <= timeMs) return
    if (left === right) {
      if (left < index.lines.length) active.push(left)
      return
    }
    const mid = (left + right) >> 1
    visit(node << 1, left, mid)
    visit((node << 1) | 1, mid + 1, right)
  }
  visit(1, 0, index.size - 1)
}

function primaryRank(line: LyricLine): number {
  if (line.background) return 2
  if (line.voice === undefined && line.role === undefined) return 0
  return 1
}

export interface LyricLineActivity {
  /** Active rows sorted by display order. */
  activeIndexes: number[]
  /** Main active row chosen for scrolling, or -1 when nothing is active. */
  primaryIndex: number
  /** Number of rows whose end time is at or before the query time. */
  pastCount: number
}

export function lineActivity(
  lines: readonly LyricLine[],
  currentTimeMs: number,
): LyricLineActivity {
  if (lines.length === 0 || !Number.isFinite(currentTimeMs)) {
    return { activeIndexes: [], primaryIndex: -1, pastCount: 0 }
  }
  const index = getActivityIndex(lines)
  const activeIndexes: number[] = []
  collectActiveIndexes(index, currentTimeMs, activeIndexes)

  let primaryIndex = -1
  let bestRank = Number.POSITIVE_INFINITY
  for (const activeIndex of activeIndexes) {
    const rank = primaryRank(lines[activeIndex])
    if (rank < bestRank) {
      bestRank = rank
      primaryIndex = activeIndex
    }
  }

  return {
    activeIndexes,
    primaryIndex,
    pastCount: upperBound(index.sortedEnds, currentTimeMs),
  }
}

export function findActiveLyricIndexes(
  lines: readonly LyricLine[],
  currentTimeMs: number,
): number[] {
  return lineActivity(lines, currentTimeMs).activeIndexes
}

export function linePosition(
  lines: readonly LyricLine[],
  ms: number,
): { index: number; pastCount: number } {
  const activity = lineActivity(lines, ms)
  return {
    index: activity.primaryIndex,
    pastCount: activity.pastCount,
  }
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

interface NormalizedLine {
  source: ParsedLyricLine
  start: number
  voice?: string
  background: boolean
  role?: LyricVoiceRole
}

function normalizeVoiceLine(line: ParsedLyricLine): NormalizedLine {
  const voice = line.voice?.trim() || undefined
  return {
    source: line,
    start: Math.max(0, Math.round(line.timeMs)),
    voice,
    background: Boolean(line.background),
    role: line.role,
  }
}

function laneKey(line: NormalizedLine): string {
  return lyricVoiceKey(line)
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

  const sorted =
    lines.some((line, i) => i > 0 && line.timeMs < lines[i - 1].timeMs)
      ? [...lines].sort((a, b) => a.timeMs - b.timeMs)
      : lines

  const normalized = sorted.map(normalizeVoiceLine)
  const count = normalized.length

  // Resolve open-ended lines against the next distinct start in the same
  // vocal lane so overlapping voices do not truncate each other.
  interface LaneState {
    nextStart: number
    fallback: number
  }
  const laneStates = new Map<string, LaneState>()
  const laneFallbacks = new Array<number>(count)
  for (let index = count - 1; index >= 0; index--) {
    const line = normalized[index]
    const state = laneStates.get(laneKey(line))
    if (!state || state.nextStart !== line.start) {
      const fallback =
        state && Number.isFinite(state.nextStart) && state.nextStart > line.start
          ? state.nextStart
          : safeTrackDuration > line.start
            ? safeTrackDuration
            : line.start + FALLBACK_LAST_LINE_DURATION_MS
      laneStates.set(laneKey(line), { nextStart: line.start, fallback })
      laneFallbacks[index] = fallback
    } else {
      laneFallbacks[index] = state.fallback
    }
  }

  const foregroundStarts: number[] = []
  const chorusStarts: number[] = []
  for (const line of normalized) {
    if (line.background) continue
    foregroundStarts.push(line.start)
    if (line.role === 'D') chorusStarts.push(line.start)
  }

  const result = new Array<LyricLine>(count)
  for (let index = 0; index < count; index++) {
    const item = normalized[index]
    const line = item.source
    const start = item.start
    let fallback = laneFallbacks[index]

    if (!item.background) {
      // A duet/chorus line and ordinary foreground lines hand over to each
      // other, while background vocals keep their own lane.
      const boundaryList =
        item.role === 'D' ? foregroundStarts : chorusStarts
      const boundaryPosition = upperBound(boundaryList, start)
      if (boundaryPosition < boundaryList.length) {
        const boundary = boundaryList[boundaryPosition]
        if (boundary < fallback) fallback = boundary
      }
    }

    const rawEnd = line.endTimeMs
    const end =
      rawEnd !== undefined && Number.isFinite(rawEnd)
        ? Math.max(start + 1, Math.round(rawEnd))
        : fallback
    const isWordSynced = Boolean(line.words?.length)
    const words = isWordSynced
      ? normalizeWords(line.words!, rawEnd, fallback)
      : [{ timeMs: start, endTimeMs: end, word: line.text }]
    const timeMs = words[0].timeMs
    const next: LyricLine = {
      timeMs,
      endTimeMs: Math.max(timeMs + 1, words[words.length - 1].endTimeMs),
      isWordSynced,
      words,
      translation: line.translation ?? '',
      romanization: line.romanization ?? '',
    }
    if (item.voice !== undefined) next.voice = item.voice
    if (item.background) next.background = true
    if (item.role !== undefined) next.role = item.role
    result[index] = next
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
