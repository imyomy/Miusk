import { lyricVoiceKey } from './model'
import type {
  LrcLine,
  LrcWord,
  LyricVoiceRole,
  ParsedLyrics,
} from './model'

export type {
  LrcLine,
  LrcWord,
  LyricVoiceRole,
  ParsedLyricLine,
  ParsedLyricWord,
  ParsedLyrics,
} from './model'

interface TimestampMatch {
  start: number
  end: number
  ms: number
}

interface RawSyncedEntry {
  rawTimeMs: number
  rawEndTimeMs?: number
  text: string
  words?: LrcWord[]
  order: number
  voice?: string
  background?: boolean
  role?: LyricVoiceRole
}

interface VoiceMarkers {
  voice?: string
  background?: boolean
  role?: LyricVoiceRole
}

// Explicit markers only appear directly after leading timestamps.
const VOICE_TAG_RE = /^\[v:([^\]]+)\]$/i
const BACKGROUND_TAG_RE = /^\[bg\]$/i
const ROLE_TAG_RE = /^\[([MFD])(?::([^\]]*))?\]$/i

// Matches [mm:ss], [mm:ss.x], [mm:ss.xx], [mm:ss.xxx], or [m:ss.xx].
const BRACKET_TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d+))?\]/g
// Matches eLRC inline word timestamps <mm:ss.xx> / <mm:ss.xxx> / <mm:ss>.
const ANGLE_TIMESTAMP_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d+))?>/g
// Matches either [mm:ss...] or <mm:ss...> when stripping timestamps for plain text.
const ANY_TIMESTAMP_RE = /(?:\[(\d{1,3}):(\d{2})(?:[.:](\d+))?\]|<(\d{1,3}):(\d{2})(?:[.:](\d+))?>)/g
// Matches standard LRC metadata tags such as [ti:...], [ar:...], [al:...], [by:...], [offset:...].
const METADATA_TAG_RE =
  /^\s*\[(ti|ar|al|au|lr|by|length|offset|re|tool|ve|id|la):([^\]]*)\]\s*$/i
const OFFSET_TAG_RE = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i

function parseFractionToMs(fraction: string | undefined): number {
  if (!fraction) return 0
  if (fraction.length === 1) return Number.parseInt(fraction, 10) * 100
  if (fraction.length === 2) return Number.parseInt(fraction, 10) * 10
  return Number.parseInt(fraction.slice(0, 3), 10)
}

function parseTimestampParts(
  minutesRaw: string | undefined,
  secondsRaw: string | undefined,
  fractionRaw: string | undefined,
): number | null {
  if (!minutesRaw || !secondsRaw) return null
  const minutes = Number.parseInt(minutesRaw, 10)
  const seconds = Number.parseInt(secondsRaw, 10)
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) {
    return null
  }
  return minutes * 60_000 + seconds * 1000 + parseFractionToMs(fractionRaw)
}

function collectValidTimestamps(input: string, regex: RegExp): TimestampMatch[] {
  regex.lastIndex = 0
  const matches: TimestampMatch[] = []
  let match: RegExpExecArray | null = regex.exec(input)
  while (match !== null) {
    const ms = parseTimestampParts(match[1], match[2], match[3])
    if (ms !== null) {
      matches.push({
        start: match.index,
        end: match.index + match[0].length,
        ms,
      })
    }
    match = regex.exec(input)
  }
  return matches
}

function stripValidTimestamps(input: string): string {
  ANY_TIMESTAMP_RE.lastIndex = 0
  return input.replace(ANY_TIMESTAMP_RE, (full, m1, s1, f1, m2, s2, f2) => {
    const ms = parseTimestampParts(m1 ?? m2, s1 ?? s2, f1 ?? f2)
    return ms === null ? full : ''
  })
}

/**
 * Extracts consecutive leading `[mm:ss...]` timestamps at the start of a line.
 */
function extractLeadingBracketTimestamps(line: string): {
  timestamps: number[]
  rest: string
} {
  const timestamps: number[] = []
  let cursor = 0

  while (cursor < line.length) {
    while (cursor < line.length && line[cursor] === ' ') {
      if (timestamps.length > 0) break
      cursor++
    }
    BRACKET_TIMESTAMP_RE.lastIndex = cursor
    const match = BRACKET_TIMESTAMP_RE.exec(line)
    if (!match || match.index !== cursor) break
    const ms = parseTimestampParts(match[1], match[2], match[3])
    if (ms === null) break
    timestamps.push(ms)
    cursor = match.index + match[0].length
  }

  return {
    timestamps,
    rest: line.slice(cursor),
  }
}

/**
 * Extracts explicit voice markers immediately following the leading timestamps.
 * Unknown bracketed prefixes are left intact as lyric text.
 */
function extractVoiceMarkers(body: string): {
  markers: VoiceMarkers
  rest: string
} {
  const markers: VoiceMarkers = {}
  let cursor = 0
  let found = false

  while (cursor < body.length) {
    let probe = cursor
    while (probe < body.length && (body[probe] === ' ' || body[probe] === '\t')) {
      probe++
    }
    if (body[probe] !== '[') break
    const close = body.indexOf(']', probe)
    if (close < 0) break
    const tag = body.slice(probe, close + 1)
    const voiceMatch = VOICE_TAG_RE.exec(tag)
    if (voiceMatch) {
      const voice = voiceMatch[1].trim()
      if (!voice) break
      markers.voice = voice
      found = true
      cursor = close + 1
      continue
    }
    if (BACKGROUND_TAG_RE.test(tag)) {
      markers.background = true
      found = true
      cursor = close + 1
      continue
    }
    const roleMatch = ROLE_TAG_RE.exec(tag)
    if (roleMatch) {
      const role = roleMatch[1].toUpperCase() as LyricVoiceRole
      const suffix = roleMatch[2]?.trim()
      markers.role = role
      if (suffix) markers.voice = suffix
      else if (markers.voice === undefined) markers.voice = role
      found = true
      cursor = close + 1
      continue
    }
    break
  }

  return found
    ? { markers, rest: body.slice(cursor) }
    : { markers, rest: body }
}

function withVoiceFields<T extends object>(
  target: T,
  source: VoiceMarkers,
): T & VoiceMarkers {
  const result = target as T & VoiceMarkers
  if (source.voice !== undefined) result.voice = source.voice
  if (source.background) result.background = true
  if (source.role !== undefined) result.role = source.role
  return result
}

/**
 * Parses inline timed word segments from a line body using already-matched
 * inline timestamps (either `<mm:ss.xxx>` or bracket-style `[mm:ss.xxx]`).
 */
function parseWordSegments(
  body: string,
  lineStartMs: number,
  tags: readonly TimestampMatch[],
): { words: LrcWord[]; endTimeMs?: number; text: string } {
  const rawWords: LrcWord[] = []
  let explicitEndTimeMs: number | undefined

  const prefix = body.slice(0, tags[0].start)
  if (prefix.trim().length > 0) {
    rawWords.push({
      startTimeMs: lineStartMs,
      endTimeMs: tags[0].ms,
      text: prefix.trimStart(),
    })
  }

  for (let i = 0; i < tags.length; i++) {
    const current = tags[i]
    const next = tags[i + 1]
    const segment = body.slice(current.end, next ? next.start : body.length)

    if (segment.length === 0) {
      if (!next) {
        explicitEndTimeMs = current.ms
      }
      continue
    }

    const word: LrcWord = {
      startTimeMs: current.ms,
      text: segment,
    }
    if (next) {
      word.endTimeMs = next.ms
    }
    rawWords.push(word)
  }

  // Trim outer whitespace-only tokens and edge whitespace while keeping internal spaces intact.
  let startIdx = 0
  while (startIdx < rawWords.length && rawWords[startIdx].text.trim().length === 0) {
    startIdx++
  }
  let endIdx = rawWords.length - 1
  while (endIdx >= startIdx && rawWords[endIdx].text.trim().length === 0) {
    endIdx--
  }

  const trimmedWords = rawWords.slice(startIdx, endIdx + 1)
  if (trimmedWords.length > 0) {
    trimmedWords[0] = {
      ...trimmedWords[0],
      text: trimmedWords[0].text.trimStart(),
    }
    const lastIdx = trimmedWords.length - 1
    trimmedWords[lastIdx] = {
      ...trimmedWords[lastIdx],
      text: trimmedWords[lastIdx].text.trimEnd(),
    }
  }

  const text = trimmedWords.map((w) => w.text).join('')
  return {
    words: trimmedWords,
    endTimeMs: explicitEndTimeMs,
    text,
  }
}

function shiftWords(words: readonly LrcWord[], deltaMs: number): LrcWord[] {
  if (deltaMs === 0) return words.map((w) => ({ ...w }))
  return words.map((word) => {
    const shifted: LrcWord = {
      startTimeMs: Math.max(0, word.startTimeMs + deltaMs),
      text: word.text,
    }
    if (word.endTimeMs !== undefined) {
      shifted.endTimeMs = Math.max(0, word.endTimeMs + deltaMs)
    }
    return shifted
  })
}

function buildLineWithOffset(entry: LrcLine, offsetMs: number): LrcLine {
  if (offsetMs === 0) return entry

  const adjusted: LrcLine = {
    timeMs: Math.max(0, entry.timeMs - offsetMs),
    text: entry.text,
  }
  if (entry.endTimeMs !== undefined) {
    adjusted.endTimeMs = Math.max(0, entry.endTimeMs - offsetMs)
  }
  if (entry.words) {
    adjusted.words = entry.words.map((word) => {
      const next: LrcWord = {
        startTimeMs: Math.max(0, word.startTimeMs - offsetMs),
        text: word.text,
      }
      if (word.endTimeMs !== undefined) {
        next.endTimeMs = Math.max(0, word.endTimeMs - offsetMs)
      }
      return next
    })
  }
  if (entry.translation !== undefined) {
    adjusted.translation = entry.translation
  }
  if (entry.romanization !== undefined) {
    adjusted.romanization = entry.romanization
  }
  if (entry.voice !== undefined) {
    adjusted.voice = entry.voice
  }
  if (entry.background) {
    adjusted.background = true
  }
  if (entry.role !== undefined) {
    adjusted.role = entry.role
  }
  return adjusted
}

/**
 * Merges co-timed bilingual / translation lines that share the exact same raw
 * LRC timestamp (before `[offset:]` clamping) and the same voice identity into
 * a single `LrcLine`. Different voices at the same timestamp stay independent.
 *
 * When a timestamp group contains both an eLRC word-synced line and plain
 * line-level translation(s), the word-synced line is always selected as main.
 */
function mergeCoTimedEntries(entries: RawSyncedEntry[]): LrcLine[] {
  entries.sort((a, b) => a.rawTimeMs - b.rawTimeMs || a.order - b.order)

  const merged: LrcLine[] = []
  const lastLineByVoice = new Map<
    string,
    { line: LrcLine; handedOff: boolean }
  >()
  let i = 0
  while (i < entries.length) {
    let j = i + 1
    while (j < entries.length && entries[j].rawTimeMs === entries[i].rawTimeMs) {
      j++
    }

    const timestampEntries = entries.slice(i, j)
    const byVoice = new Map<string, RawSyncedEntry[]>()
    for (const entry of timestampEntries) {
      if (!entry.text) continue
      const key = lyricVoiceKey(entry)
      const existing = byVoice.get(key)
      if (existing) existing.push(entry)
      else byVoice.set(key, [entry])
    }

    for (const [key, voiceGroup] of byVoice) {
      const primary =
        voiceGroup.find((item) => (item.words?.length ?? 0) > 1) ??
        voiceGroup.find((item) => (item.words?.length ?? 0) > 0) ??
        voiceGroup[0]

      const line: LrcLine = withVoiceFields(
        {
          timeMs: primary.rawTimeMs,
          text: primary.text,
        },
        primary,
      )
      if (primary.rawEndTimeMs !== undefined) {
        line.endTimeMs = primary.rawEndTimeMs
      }
      if (primary.words && primary.words.length > 0) {
        line.words = primary.words
      }

      if (voiceGroup.length > 1) {
        const secondaryTexts: string[] = []
        const seen = new Set<string>([primary.text])
        for (const item of voiceGroup) {
          if (item === primary) continue
          if (!item.text || seen.has(item.text)) continue
          seen.add(item.text)
          secondaryTexts.push(item.text)
        }
        if (secondaryTexts.length >= 1) {
          line.translation = secondaryTexts[0]
        }
        if (secondaryTexts.length >= 2) {
          line.romanization = secondaryTexts.slice(1).join('\n')
        }
      }

      merged.push(line)
      const newIsForeground = !line.background
      const newIsChorus = newIsForeground && line.role === 'D'
      for (const entry of lastLineByVoice.values()) {
        if (entry.line.background || entry.line.timeMs >= line.timeMs) continue
        if (
          (newIsChorus && entry.line.role !== 'D') ||
          (newIsForeground && !newIsChorus && entry.line.role === 'D')
        ) {
          entry.handedOff = true
        }
      }
      lastLineByVoice.set(key, { line, handedOff: false })
    }

    // Timed blanks close only the last line of their own voice lane. A text
    // line on the same lane and timestamp wins over a blank, and a line already
    // handed over to/from a chorus section keeps its earlier implicit ending.
    for (const entry of timestampEntries) {
      if (entry.text) continue
      const key = lyricVoiceKey(entry)
      if (byVoice.has(key)) continue
      const last = lastLineByVoice.get(key)
      if (!last || last.handedOff || last.line.endTimeMs !== undefined) continue
      const line = last.line
      const lastWord = line.words?.at(-1)
      if (!lastWord || lastWord.startTimeMs < entry.rawTimeMs) {
        line.endTimeMs = entry.rawTimeMs
      }
    }

    i = j
  }

  return merged
}

/**
 * Parses raw LRC, Enhanced LRC (eLRC), or plain-text lyrics into structured data.
 * - Supports standard angle-bracket eLRC (`[mm:ss.xxx] <mm:ss.xxx>word<mm:ss.xxx>`).
 * - Supports bracket-style word-level LRC (`[mm:ss.xxx]w1[mm:ss.xxx]w2[mm:ss.xxx]`).
 * - Supports line-level trailing end timestamps (`[start]text[end]`).
 * - Supports multiple leading timestamps on a single line (`[t1][t2]Chorus`).
 * - Merges co-timed translation / secondary lines sharing the same raw timestamp.
 * - Filters out metadata tags like `[ti:]`, `[ar:]`, `[al:]`, `[offset:]`, etc.
 * - Falls back gracefully to plain text when `isSyncedHint` is false or no valid timestamps exist.
 */
export function parseLyrics(content: string, isSyncedHint = true): ParsedLyrics {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rawLines = normalized.split('\n')

  let offsetMs = 0
  const syncedEntries: RawSyncedEntry[] = []
  const textOnlyLines: string[] = []
  let entryOrder = 0

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      if (
        textOnlyLines.length > 0 &&
        textOnlyLines[textOnlyLines.length - 1] !== ''
      ) {
        textOnlyLines.push('')
      }
      continue
    }

    const offsetMatch = OFFSET_TAG_RE.exec(trimmed)
    if (offsetMatch) {
      const parsed = Number.parseInt(offsetMatch[1], 10)
      if (Number.isFinite(parsed)) {
        offsetMs = parsed
      }
      continue
    }

    const { timestamps: leadingBrackets, rest } =
      extractLeadingBracketTimestamps(trimmed)

    // Also accept lines starting directly with `<mm:ss...>` without a leading `[mm:ss...]`.
    let leadingTimestamps = leadingBrackets
    let body = rest
    let leadingAngle: TimestampMatch | undefined
    if (leadingTimestamps.length === 0) {
      ANGLE_TIMESTAMP_RE.lastIndex = 0
      const firstAngle = ANGLE_TIMESTAMP_RE.exec(trimmed)
      if (firstAngle && firstAngle.index === 0) {
        const ms = parseTimestampParts(firstAngle[1], firstAngle[2], firstAngle[3])
        if (ms !== null) {
          leadingTimestamps = [ms]
          leadingAngle = { start: 0, end: 0, ms }
          body = trimmed.slice(firstAngle[0].length)
        }
      }
    }

    if (leadingTimestamps.length > 0) {
      const extracted = extractVoiceMarkers(body)
      const markers = extracted.markers
      body = extracted.rest

      if (body.length === 0 && isSyncedHint) {
        for (const rawTimeMs of leadingTimestamps) {
          syncedEntries.push(
            withVoiceFields({ rawTimeMs, text: '', order: entryOrder++ }, markers),
          )
        }
        continue
      }
      const angleTags = collectValidTimestamps(body, ANGLE_TIMESTAMP_RE)
      // An angle-only line starts its first word after any voice markers.
      if (leadingAngle) angleTags.unshift(leadingAngle)
      const inlineBrackets = collectValidTimestamps(body, BRACKET_TIMESTAMP_RE)
      if (angleTags.length > 0) {
        // Some eLRC files use angle brackets for words and a square bracket for the line end.
        const lastBracket = inlineBrackets.at(-1)
        if (lastBracket?.end === body.length && lastBracket.start >= angleTags.at(-1)!.end) {
          angleTags.push(lastBracket)
        }
        const parsedWords = parseWordSegments(body, leadingTimestamps[0], angleTags)
        if (!parsedWords.text) continue
        textOnlyLines.push(parsedWords.text)
        if (isSyncedHint) {
          for (const ts of leadingTimestamps) {
            const delta = ts - leadingTimestamps[0]
            syncedEntries.push(
              withVoiceFields(
                {
                  rawTimeMs: ts,
                  rawEndTimeMs:
                    parsedWords.endTimeMs !== undefined
                      ? Math.max(0, parsedWords.endTimeMs + delta)
                      : undefined,
                  text: parsedWords.text,
                  words:
                    parsedWords.words.length > 0
                      ? shiftWords(parsedWords.words, delta)
                      : undefined,
                  order: entryOrder++,
                },
                markers,
              ),
            )
          }
        }
        continue
      }

      if (inlineBrackets.length > 0) {
        // Distinguish `[start]text[end]` (single trailing end timestamp) from
        // bracket-style word-level LRC (`[t1]w1[t2]w2...[tN]`).
        const isSingleTrailingEnd =
          inlineBrackets.length === 1 &&
          body.slice(inlineBrackets[0].end).trim().length === 0

        if (isSingleTrailingEnd) {
          const text = body.slice(0, inlineBrackets[0].start).trim()
          if (!text) continue
          textOnlyLines.push(text)
          if (isSyncedHint) {
            const endTs = inlineBrackets[0].ms
            for (const ts of leadingTimestamps) {
              const delta = ts - leadingTimestamps[0]
              syncedEntries.push(
                withVoiceFields(
                  {
                    rawTimeMs: ts,
                    rawEndTimeMs: Math.max(0, endTs + delta),
                    text,
                    order: entryOrder++,
                  },
                  markers,
                ),
              )
            }
          }
          continue
        }

        const parsedWords = parseWordSegments(
          body,
          leadingTimestamps[0],
          inlineBrackets,
        )
        if (!parsedWords.text) continue
        textOnlyLines.push(parsedWords.text)
        if (isSyncedHint) {
          for (const ts of leadingTimestamps) {
            const delta = ts - leadingTimestamps[0]
            syncedEntries.push(
              withVoiceFields(
                {
                  rawTimeMs: ts,
                  rawEndTimeMs:
                    parsedWords.endTimeMs !== undefined
                      ? Math.max(0, parsedWords.endTimeMs + delta)
                      : undefined,
                  text: parsedWords.text,
                  words:
                    parsedWords.words.length > 0
                      ? shiftWords(parsedWords.words, delta)
                      : undefined,
                  order: entryOrder++,
                },
                markers,
              ),
            )
          }
        }
        continue
      }

      const text = stripValidTimestamps(body).trim()
      if (!text) continue
      textOnlyLines.push(text)
      if (isSyncedHint) {
        for (const ts of leadingTimestamps) {
          syncedEntries.push(
            withVoiceFields(
              {
                rawTimeMs: ts,
                text,
                order: entryOrder++,
              },
              markers,
            ),
          )
        }
      }
      continue
    }

    // Skip pure metadata lines like [ti:Title], [ar:Artist], [al:Album], etc.
    if (METADATA_TAG_RE.test(trimmed)) {
      continue
    }

    const cleanPlain = stripValidTimestamps(trimmed).trim()
    if (cleanPlain) {
      textOnlyLines.push(cleanPlain)
    }
  }

  // Trim trailing blank lines from plain text.
  while (
    textOnlyLines.length > 0 &&
    textOnlyLines[textOnlyLines.length - 1] === ''
  ) {
    textOnlyLines.pop()
  }

  const plainText = textOnlyLines.join('\n')

  const mergedLines = mergeCoTimedEntries(syncedEntries)
  if (!mergedLines.length) {
    return {
      isSynced: false,
      isWordSynced: false,
      lines: [],
      plainText,
      offsetMs: 0,
    }
  }

  const adjustedLines = mergedLines.map((line) =>
    buildLineWithOffset(line, offsetMs),
  )

  const isWordSynced = adjustedLines.some(
    (line) => Boolean(line.words?.length),
  )

  return {
    isSynced: true,
    isWordSynced,
    lines: adjustedLines,
    plainText,
    offsetMs,
  }
}
