import { useId, useState } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import {
  formatLibraryError,
  type TrackResponse,
  type TrackMetadata,
  type TrackMatch,
  type MetadataProvider,
  type MatchPreview,
} from '@miusk/shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '@/components/ui/dialog'
import { InputGroup, InputGroupInput } from '@/components/ui/input-group'
import { MatchFields } from './match-fields'
import { SegmentedList, SegmentedListActionItem } from '@/components/ui/segmented-list'
import { toastManager } from '@/components/ui/toast'
import { formatTrackDuration } from '@/lib/format'
import { loadTagBatchFn, loadMediaFn } from '@/server/catalog.functions'
import {
  listProvidersFn,
  searchSourceFn,
  resolveMatchFn,
  previewMatchFn,
  applyMatchFn,
} from '@/server/scrape.functions'
import type { ApiResult } from '@/server/authed-ktor'
import { display, label, selectedFields, type MatchField, type Picks } from './match-selection'

function unwrap<T>(result: ApiResult<T>) {
  if (!result.ok) throw Error(formatLibraryError(result.error))
  return result.data
}
const once = { gcTime: 0, staleTime: 'static', retry: false, refetchOnWindowFocus: false } as const

export function MatchDialog({ track, close }: { track: TrackResponse; close: () => void }) {
  const list = useServerFn(listProvidersFn)
  const tags = useServerFn(loadTagBatchFn)
  const media = useServerFn(loadMediaFn)
  const [keyword, setKeyword] = useState(
    [track.title, track.displayArtist].filter(Boolean).join(' ').slice(0, 256),
  )
  const [excluded, setExcluded] = useState<string[]>([])
  const [search, setSearch] = useState<{ keyword: string; sources: MetadataProvider[]; key: number }>()
  const [busy, setBusy] = useState(false)
  const query = useQuery({
    ...once,
    queryKey: ['online-match', 'context', track.id],
    queryFn: async () => {
      const [providers, batch, current] = await Promise.all([
        list({ data: { manage: false } }),
        tags({ data: { ids: [track.id] } }),
        media({ data: { id: track.id } }),
      ])
      const { settings, sources } = unwrap(providers)
      const meta = unwrap(batch)[track.id]
      if (meta.revision !== unwrap(current).revision) throw Error('曲目已更新，请重试')
      return {
        sources: [...sources].sort(
          (a, b) => Number(b.id === settings.defaultId) - Number(a.id === settings.defaultId),
        ),
        defaultId: settings.defaultId,
        meta,
        lyrics: unwrap(current).lyrics,
      }
    },
  })
  const context = query.data
  const included = context?.sources.filter((s) => !excluded.includes(s.id)) ?? []
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogPopup className="max-w-3xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>在线匹配</DialogTitle>
          <DialogDescription className="truncate">
            {track.title} · {track.displayArtist} · {formatTrackDuration(track.durationMs)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {query.error ? (
            <Button onClick={() => void query.refetch()}>{query.error.message} · 重试</Button>
          ) : !context ? (
            '加载中…'
          ) : !context.sources.length ? (
            '暂无可用来源。请管理员在「曲库目录 → 在线元数据」安装并启用插件。'
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault()
                if (!busy && keyword.trim() && included.length)
                  setSearch({ keyword: keyword.trim(), sources: included, key: (search?.key ?? 0) + 1 })
              }}
            >
              <div className="flex gap-2">
                <InputGroup variant="pill">
                  <InputGroupInput
                    aria-label="搜索歌曲"
                    value={keyword}
                    placeholder="曲名、艺术家"
                    maxLength={256}
                    disabled={busy}
                    onChange={(e) => {
                      setKeyword(e.target.value)
                      setSearch(undefined)
                    }}
                  />
                </InputGroup>
                <Button type="submit" disabled={busy || !keyword.trim() || !included.length}>
                  搜索
                </Button>
              </div>
              <div className="flex flex-wrap gap-4">
                {context.sources.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      disabled={busy}
                      checked={!excluded.includes(s.id)}
                      onCheckedChange={(on) => {
                        setExcluded(on ? excluded.filter((x) => x !== s.id) : [...excluded, s.id])
                        setSearch(undefined)
                      }}
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            </form>
          )}
          {context && search && (
            <Matches
              key={search.key}
              id={track.id}
              meta={context.meta}
              lyrics={context.lyrics}
              sources={search.sources}
              keyword={search.keyword}
              defaultId={context.defaultId}
              close={close}
              busy={busy}
              setBusy={setBusy}
            />
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  )
}

interface Props {
  id: string
  meta: TrackMetadata
  lyrics: string
  sources: MetadataProvider[]
  keyword: string
  defaultId: string | null
  busy: boolean
  setBusy: (busy: boolean) => void
  close: () => void
}

function Matches({ id, meta, lyrics, sources, keyword, defaultId, busy, setBusy, close }: Props) {
  const search = useServerFn(searchSourceFn)
  const resolve = useServerFn(resolveMatchFn)
  const preview = useServerFn(previewMatchFn)
  const apply = useServerFn(applyMatchFn)
  const client = useQueryClient()
  const router = useRouter()
  const session = useId()
  const [selected, select] = useState<Record<string, TrackMatch | undefined>>({})
  const [pages, setPages] = useState<Record<string, number>>({})
  const [picks, pick] = useState<Picks>({})
  const [plan, setPlan] = useState<MatchPreview>()
  const [error, setError] = useState('')
  const target = { id, revision: meta.revision }
  const searches = useQueries({
    queries: sources.map((s) => ({
      ...once,
      queryKey: ['online-match', 'search', session, id, meta.revision, keyword, s.id, pages[s.id] ?? 1],
      queryFn: async () =>
        unwrap(await search({ data: { ...target, providerId: s.id, keyword, page: pages[s.id] ?? 1 } })),
    })),
  })
  const details = useQueries({
    queries: sources.map((s) => ({
      ...once,
      enabled: !!selected[s.id],
      queryKey: ['online-match', 'detail', id, s.id, selected[s.id]?.candidateId],
      queryFn: async () =>
        unwrap(await resolve({ data: { ...target, candidateId: selected[s.id]!.candidateId } })),
    })),
  })
  const ready = sources.flatMap((s, i) => {
    const result = details[i].data
    return result ? [{ ...s, result }] : []
  })
  const choices = selectedFields(
    meta,
    ready.map((s) => s.result),
    ready.find((s) => s.id === defaultId)?.result,
    picks,
  )
  function reset() {
    setPlan(undefined)
    setError('')
  }
  async function submit() {
    setBusy(true)
    setError('')
    try {
      if (!plan) {
        const result = unwrap(await preview({ data: { ...target, choices } }))
        if (!Object.keys(result.changes).length) setError('所选内容与当前曲目相同')
        else setPlan(result)
        return
      }
      unwrap(await apply({ data: { ...target, previewId: plan.previewId } }))
      close()
      toastManager.add({ type: 'success', title: '在线元数据已保存到曲库' })
      void client.invalidateQueries({ predicate: q => q.queryKey[0] !== 'online-match' })
      void router.invalidate()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="grid items-start gap-3 sm:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
        {sources.map((s, i) => {
          const q = searches[i]
          const detail = details[i]
          const match = selected[s.id]
          const page = pages[s.id] ?? 1
          const change = (item?: TrackMatch) => {
            reset()
            select({ ...selected, [s.id]: item })
          }
          return (
            <section key={s.id} className="min-w-0 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">{s.name}</h3>
                {match && (
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => change()}>
                    更换版本
                  </Button>
                )}
              </div>
              {q.error ? (
                <Button variant="secondary" onClick={() => void q.refetch()}>
                  {q.error.message} · 重试
                </Button>
              ) : !q.data ? (
                '搜索中…'
              ) : (
                <>
                  {!q.data.length ? (
                    <p className="text-sm">没有匹配的歌曲</p>
                  ) : (
                    <SegmentedList className="max-h-56 overflow-auto">
                      {(match ? [match] : q.data).map((item) => (
                        <SegmentedListActionItem
                          key={item.candidateId}
                          selected={!!match}
                          disabled={busy}
                          title={display(item.tags.title)}
                          trailing={formatTrackDuration(item.durationMs)}
                          description={[
                            display(item.tags.artists),
                            display(item.tags.albumTitle),
                            display(item.tags.releaseDate),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                          onClick={() => change(item)}
                        />
                      ))}
                    </SegmentedList>
                  )}
                  {!match && (
                    <div className="flex gap-2">
                      {page > 1 && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setPages({ ...pages, [s.id]: page - 1 })}
                        >
                          上一页
                        </Button>
                      )}
                      {q.data.length === 10 && page < 100 && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setPages({ ...pages, [s.id]: page + 1 })}
                        >
                          下一页
                        </Button>
                      )}
                    </div>
                  )}
                </>
              )}
              {match && detail.isPending && <p className="text-sm">获取标签、封面与歌词…</p>}
              {detail.error && (
                <Button variant="secondary" onClick={() => void detail.refetch()}>
                  {detail.error.message} · 重试
                </Button>
              )}
              {!!detail.data?.warnings.length && (
                <p className="text-sm text-muted-foreground">
                  {detail.data.warnings
                    .map((k) => (k === 'details' ? '详情' : label(k as MatchField)))
                    .join('、')}
                  获取失败
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      reset()
                      void detail.refetch()
                    }}
                  >
                    重试
                  </Button>
                </p>
              )}
            </section>
          )
        })}
      </div>
      <MatchFields
        id={id}
        meta={meta}
        lyrics={lyrics}
        plan={plan}
        ready={ready}
        choices={choices}
        busy={busy}
        choose={(key, value) => {
          reset()
          pick({ ...picks, [key]: value })
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!!ready.length && (
        <DialogFooter className="sticky bottom-0 bg-popover px-0 py-3">
          {plan && (
            <Button variant="secondary" disabled={busy} onClick={reset}>
              返回对照
            </Button>
          )}
          <Button
            disabled={busy || !Object.keys(choices).length || details.some((d) => d.isFetching)}
            onClick={() => void submit()}
          >
            {busy ? '处理中…' : plan ? '保存到曲库' : `预览修改（${Object.keys(choices).length}）`}
          </Button>
        </DialogFooter>
      )}
    </>
  )
}
