import { useId, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import type { MetadataProvider, TrackMatch, TrackResponse } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import { ConnectedButtonGroup, ConnectedButtonGroupItem } from '@/components/ui/button-group'
import { InputGroup, InputGroupInput } from '@/components/ui/input-group'
import { SegmentedList, SegmentedListActionItem } from '@/components/ui/segmented-list'
import { Empty, EmptyTitle } from '@/components/ui/empty'
import { searchSourceFn } from '@/server/scrape.functions'
import { formatTrackDuration } from '@/lib/format'
import { MatchCover, MatchError, once, unwrap } from './match-common'
import { display, candidatePriority } from './match-selection'

export function MatchSearch({
  track,
  revision,
  sources,
  select,
  hidden,
  adding,
  busy,
}: {
  track: TrackResponse
  revision: number
  sources: MetadataProvider[]
  select: (source: MetadataProvider, item: TrackMatch) => void
  hidden: boolean
  adding: string[]
  busy: boolean
}) {
  const search = useServerFn(searchSourceFn)
  const session = useId()
  const [keyword, setKeyword] = useState(
    [track.title, track.displayArtist].filter(Boolean).join(' ').slice(0, 256),
  )
  const [query, setQuery] = useState({ keyword: keyword.trim(), key: 0 })
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const dirty = keyword.trim() !== query.keyword
  const eligible = sources.filter((source) => !adding.includes(source.id))
  const active = eligible.some((s) => s.id === filter) ? filter : ''
  const results = useQueries({
    queries: sources.map((source) => {
      return {
        ...once,
        enabled:
          !dirty &&
          !hidden &&
          !adding.includes(source.id) &&
          !!query.keyword &&
          (!active || active === source.id),
        queryKey: ['online-match', 'search', session, track.id, revision, query, source.id, page],
        queryFn: async () =>
          unwrap(
            await search({
              data: { id: track.id, revision, providerId: source.id, keyword: query.keyword, page },
            }),
          ),
      }
    }),
  })
  if (hidden) return null
  const visible = dirty
    ? []
    : sources.flatMap((source, i) =>
        adding.includes(source.id) || (active && active !== source.id)
          ? []
          : [{ source, q: results[i] }],
      )
  const items = visible
    .flatMap(({ source, q }) => (q.data ?? []).map((item, rank) => ({ source, item, rank })))
    .sort(
      (a, b) =>
        candidatePriority(track, a.item) - candidatePriority(track, b.item) || a.rank - b.rank,
    )
  const loading = visible.some(({ q }) => q.isFetching)
  const next = page < 100 && visible.some(({ q }) => q.data?.length === 10)
  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && keyword.trim()) {
            setQuery({ keyword: keyword.trim(), key: query.key + 1 })
            setPage(1)
          }
        }}
      >
        <InputGroup variant="pill">
          <InputGroupInput
            aria-label="搜索歌曲"
            value={keyword}
            placeholder="曲名、艺术家"
            maxLength={256}
            disabled={busy}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </InputGroup>
        <Button type="submit" disabled={busy || !keyword.trim()}>
          搜索
        </Button>
      </form>
      {eligible.length > 1 && (
        <div className="overflow-x-auto py-1">
          <ConnectedButtonGroup<string>
            aria-label="筛选来源"
            size="sm"
            disabled={busy}
            value={active}
            onValueChange={(v) => {
              setFilter(v)
              setPage(1)
            }}
          >
            <ConnectedButtonGroupItem value="">全部</ConnectedButtonGroupItem>
            {eligible.map((s) => (
              <ConnectedButtonGroupItem key={s.id} value={s.id}>
                {s.name}
              </ConnectedButtonGroupItem>
            ))}
          </ConnectedButtonGroup>
        </div>
      )}
      {visible.map(
        ({ source, q }) =>
          q.error && (
            <MatchError
              key={source.id}
              message={source.name + ' · ' + q.error.message}
              retry={() => void q.refetch()}
            />
          ),
      )}
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          搜索中…
        </p>
      )}
      {!dirty && !items.length && !loading && !visible.some(({ q }) => q.error) && (
        <Empty>
          <EmptyTitle>没有匹配的歌曲</EmptyTitle>
        </Empty>
      )}
      <SegmentedList>
        {items.map(({ source, item }) => (
          <SegmentedListActionItem
            key={item.candidateId}
            disabled={busy}
            className="gap-3 [overflow-wrap:anywhere] [&>span:first-child]:size-11"
            icon={
              <MatchCover
                small
                id={track.id}
                revision={revision}
                handle={item.cover ? item.candidateId : undefined}
              />
            }
            title={display(item.tags.title)}
            description={[
              display(item.tags.artists),
              display(item.tags.albumTitle),
              display(item.tags.releaseDate),
            ]
              .filter(Boolean)
              .join(' · ')}
            trailing={
              <span className="flex max-w-28 flex-col items-end text-xs">
                <span className="max-w-full truncate text-primary">{source.name}</span>
                {formatTrackDuration(item.durationMs)}
              </span>
            }
            onClick={() => select(source, item)}
          />
        ))}
      </SegmentedList>
      <div className="flex justify-center gap-2">
        {!dirty && page > 1 && (
          <Button
            disabled={busy || loading}
            size="sm"
            variant="ghost"
            onClick={() => setPage(page - 1)}
          >
            上一页
          </Button>
        )}
        {next && (
          <Button
            disabled={busy || loading}
            size="sm"
            variant="ghost"
            onClick={() => setPage(page + 1)}
          >
            下一页
          </Button>
        )}
      </div>
    </div>
  )
}
