import { formatTrackDuration } from '@/lib/format'
import { searchFields } from './command-palette-search'
import type { CommandTrackItem } from './command-palette-search'

function highlight(text: string, ranges: { start: number; end: number }[]) {
  const parts = []
  let pos = 0
  for (const { start, end } of ranges) {
    if (end <= pos) continue
    if (start > pos) parts.push(text.slice(pos, start))
    parts.push(
      <mark key={end} className="bg-transparent font-semibold text-primary group-data-highlighted:text-selected-foreground">
        {text.slice(Math.max(pos, start), end)}
      </mark>,
    )
    pos = end
  }
  parts.push(text.slice(pos))
  return parts
}

function matchingText(text: string, query: string) {
  const lower = text.toLowerCase()
  const ranges = Array.from(query.matchAll(/(?:[^\s":：]+[:：])?(?:"([^"]+)"|(\S+))/g))
    .flatMap((match) => {
      const value = match[1] ?? match[2]
      const start = lower.indexOf(value.toLowerCase())
      return start < 0 ? [] : [{ start, end: start + value.length }]
    })
  return highlight(text, ranges.sort((a, b) => a.start - b.start))
}

export function CommandTrackResult({ item, query, onSeek }: {
  item: CommandTrackItem
  query: string
  onSeek: () => void
}) {
  const lyric = item.metadata?.lyricsMatch
  const matches = item.metadata?.matches ?? []
  const time = lyric?.startTimeMs
  const codec = item.track.codec.toUpperCase()
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 font-normal text-muted-foreground text-xs leading-snug group-data-highlighted:text-selected-foreground/75">
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground text-sm group-data-highlighted:text-selected-foreground" title={item.label}>
          {matchingText(item.label, query)}
        </span>
        {codec && codec !== 'UNKNOWN' && <span className="hidden sm:inline">{codec}</span>}
      </span>
      <span className="truncate" title={item.subtitle}>{matchingText(item.subtitle, query)}</span>
      {lyric ? (
        <span className="flex items-center gap-1.5">
          <span>歌词</span>
          <span className="min-w-0 flex-1 truncate" title={lyric.snippet}>
            {highlight(lyric.snippet, lyric.highlights)}
          </span>
          {time != null && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`从 ${formatTrackDuration(time)} 前三秒播放`}
              className="-my-2 cursor-pointer py-2 font-medium text-primary tabular-nums hover:underline group-data-highlighted:text-selected-foreground"
              onClick={(event) => {
                event.stopPropagation()
                onSeek()
              }}
            >
              {formatTrackDuration(time)}
            </button>
          )}
        </span>
      ) : matches.length > 0 && (
        <span className="truncate">
          {matches.map(({ field, value }, index) => (
            <span key={index}>
              {index > 0 && ' · '}
              {searchFields[field] ?? field.replace(/^custom\./, '')} {matchingText(value, query)}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
