import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError } from '@miusk/shared'
import type { TrackResponse } from '@miusk/shared'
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
import { Progress } from '@/components/ui/progress'
import { SegmentedList, SegmentedListItem } from '@/components/ui/segmented-list'
import { batchPreviewFn, applyMatchFn } from '@/server/scrape.functions'
import { createTrackSelectionFn, loadTrackSelectionPageFn } from '@/server/catalog.functions'
import {
  MatchChanges,
  MatchCover,
  MatchError,
  NoSources,
  unwrap,
  useMatchSources,
} from './match-common'
import { display, label, type MatchField } from './match-selection'
import { PaginationBar } from './pagination-bar'
import { MatchDialog } from './match-dialog'
import { BatchOptions } from './batch-match-options'
import {
  activeSources,
  batchKinds,
  initialOptions,
  matchTrack,
  runQueue,
  samePreview,
  type BatchKind,
  type BatchMatchSource,
  type BatchRow,
} from './batch-match'

const pageSize = 50
const selectionBatchSize = 50

const statusNames = {
  READY: '待保存',
  SKIPPED: '已锁定或无需补充',
  AMBIGUOUS: '找到多个版本',
  UNMATCHED: '未找到可靠匹配',
  UNCHANGED: '内容相同',
  UNAVAILABLE: '来源没有可用字段',
}

interface BatchItem {
  track: TrackResponse
  revision?: number
}

type LoadError =
  | { kind: 'start'; message: string }
  | { kind: 'page'; message: string; selectionId: string; offset: number }
  | { kind: 'expired'; message: string }
  | { kind: 'changed'; message: string }

const ResultItem = memo(function ResultItem({
  row,
  update,
  busy,
  inspect,
}: {
  row: BatchRow
  update: (row: BatchRow) => void
  busy: boolean
  inspect: (track: TrackResponse) => void
}) {
  const { track, source, result, saved, error, selected } = row
  const [open, setOpen] = useState(false)
  const changes = Object.keys(result?.changes ?? {}) as MatchField[]
  const candidate = result?.candidate
  const title = [track.title, track.displayArtist].filter(Boolean).join(' · ')
  return (
    <SegmentedListItem
      className="items-start gap-2"
      title={<span className="block [overflow-wrap:anywhere]">{title}</span>}
      description={
        <>
          {error ? (
            <span className="text-destructive">{error}</span>
          ) : (
            <span>
              {saved ? '已保存' : result ? statusNames[result.status] : '已停止'}
              {source && ' · ' + source}
            </span>
          )}
          {!!changes.length && result && candidate && (
            <>
              <Button
                variant="ghost"
                size="xs"
                className="mt-1 flex h-auto max-w-full justify-start whitespace-normal px-0 py-1 text-start text-primary [overflow-wrap:anywhere]"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? '收起修改' : changes.map(label).join('、') + ' ›'}
              </Button>
              {open && (
                <div className="mt-1 space-y-2 [--card:var(--popover)] [overflow-wrap:anywhere]">
                  <p>
                    {[candidate.title, display(candidate.artists), candidate.albumTitle]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <MatchChanges
                    before={result.before}
                    changes={result.changes}
                    media={(key) =>
                      key === 'lyrics' ? (
                        <span className="block max-h-52 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                          {result.lyrics}
                        </span>
                      ) : saved ? (
                        '已更新封面'
                      ) : (
                        <MatchCover
                          id={track.id}
                          revision={result.revision}
                          handle={result.previewId!}
                        />
                      )
                    }
                  />
                </div>
              )}
            </>
          )}
        </>
      }
      trailing={
        <>
          <Button size="xs" variant="secondary" disabled={busy} onClick={() => inspect(track)}>
            单曲匹配
          </Button>
          {!saved && !error && result?.previewId && (
            <Checkbox
              aria-label={'保存 ' + title}
              disabled={busy}
              checked={!!selected}
              onCheckedChange={() => update({ ...row, selected: !selected })}
            />
          )}
        </>
      }
    />
  )
})

export function BatchMatchDialog({
  kind,
  source,
  close,
}: {
  kind: BatchKind
  source: BatchMatchSource
  close: () => void
}) {
  const paged = source.kind === 'selection'
  const initialCount = source.kind === 'selection' ? source.total : source.tracks.length
  const sources = useMatchSources()
  const compatible =
    sources.data?.filter(
      (s) => kind === 'tags' || s.capabilities.includes(kind === 'lyrics' ? 'lyrics' : 'cover'),
    ) ?? []
  const preview = useServerFn(batchPreviewFn)
  const apply = useServerFn(applyMatchFn)
  const createSelection = useServerFn(createTrackSelectionFn)
  const loadSelectionPage = useServerFn(loadTrackSelectionPageFn)
  const client = useQueryClient()
  const router = useRouter()
  const [options, setOptions] = useState(() => initialOptions(kind))
  const providers = activeSources(compatible, options)
  const [items, setItems] = useState<BatchItem[]>(() =>
    source.kind === 'tracks' ? source.tracks.map((track) => ({ track })) : [],
  )
  const [selectionId, setSelectionId] = useState<string>()
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [batchOffset, setBatchOffset] = useState(0)
  const [total, setTotal] = useState(initialCount)
  const [starting, setStarting] = useState(false)
  const [loadError, setLoadError] = useState<LoadError>()
  const [rows, setRows] = useState<Record<string, BatchRow>>({})
  const [page, setPage] = useState(1)
  const [manual, inspect] = useState<TrackResponse>()
  const [review, setReview] = useState(false)
  const [progress, setProgress] = useState<{ saving: boolean; done: number; total: number }>()
  const [stopping, setStopping] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const loadRequest = useRef(0)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadRequest.current += 1
      controller.current?.abort()
    }
  }, [])
  const tracks = items.map((item) => item.track)
  const results = tracks.map((t) => rows[t.id]).filter(Boolean)
  const pending = results.filter((row) => row.result?.previewId && !row.saved && !row.error)
  const chosen = pending.filter((row) => row.selected)
  const saved = results.filter((row) => row.saved).length
  const errors = results.filter((row) => row.error)
  const unprocessed = items.filter(({ track }) => {
    const row = rows[track.id]
    return !row?.result && !row?.error && !row?.saved
  })
  const busy = !!progress || starting
  const allowed = providers.length > 0 && Object.keys(options.fields).length > 0
  const retryBlocked =
    !!loadError && !allowed && (loadError.kind === 'start' || loadError.kind === 'expired')
  const update = useCallback(
    (row: BatchRow) => setRows((old) => ({ ...old, [row.track.id]: row })),
    [],
  )
  async function run(
    batchItems: BatchItem[],
    saving = false,
    baseRows: Record<string, BatchRow> = rows,
  ) {
    if (controller.current || !batchItems.length || !mounted.current) return
    const current = new AbortController()
    controller.current = current
    setReview(true)
    setStopping(false)
    setProgress({ saving, done: 0, total: batchItems.length })
    // Publish snapshots at a bounded rate even when thousands of tracks are skipped locally.
    const next = { ...baseRows }
    let done = 0
    let lastPaint = 0
    try {
      await runQueue(batchItems, saving ? 1 : options.concurrent, current.signal, async (item) => {
        const track = item.track
        const id = track.id
        const row = baseRows[id]
        const lookup = async (providerId: string) =>
          unwrap(
            await preview({
              data: {
                id,
                providerId,
                filename: options.filename,
                fields: options.fields,
                ...(item.revision !== undefined ? { revision: item.revision } : {}),
              },
            }),
          )
        try {
          if (saving) {
            const plan = row.result!
            const commit = (revision: number, previewId: string) =>
              apply({ data: { id, revision, previewId } })
            let response = await commit(plan.revision, plan.previewId!)
            if (!current.signal.aborted && !response.ok && response.error.code === 'SCRAPE_EXPIRED' && row.providerId) {
              const fresh = await lookup(row.providerId)
              if (current.signal.aborted) {
                next[id] = row
                return
              }
              if (!samePreview(plan, fresh)) throw Error('匹配内容已变化，请重新核对')
              response = await commit(fresh.revision, fresh.previewId!)
            }
            unwrap(response)
            next[id] = { ...row, selected: false, saved: true }
          } else {
            next[id] = await matchTrack(track, providers, lookup, current.signal)
          }
        } catch (e) {
          if (saving && current.signal.aborted && row) next[id] = row
          else next[id] = { track, error: (e as Error).message }
        }
        done++
        if (mounted.current && performance.now() - lastPaint > 150) {
          lastPaint = performance.now()
          setRows({ ...next })
          setProgress({ saving, done, total: batchItems.length })
        }
      })
      if (mounted.current) setRows(next)
    } finally {
      if (controller.current === current) controller.current = null
      if (mounted.current) setProgress(undefined)
      if (saving && mounted.current) {
        void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'online-match' })
        void router.invalidate()
      }
    }
  }
  async function loadBatchPage(
    selectionId: string,
    offset: number,
    request = ++loadRequest.current,
  ) {
    if (!mounted.current || controller.current) return
    setStarting(true)
    setLoadError(undefined)
    try {
      const result = await loadSelectionPage({
        data: { selectionId, offset, limit: selectionBatchSize },
      })
      if (!mounted.current || loadRequest.current !== request) return
      if (!result.ok) {
        if (result.error.code === 'TRACK_SELECTION_EXPIRED') {
          setLoadError({ kind: 'expired', message: formatLibraryError(result.error) })
        } else {
          setLoadError({
            kind: 'page',
            message: formatLibraryError(result.error),
            selectionId,
            offset,
          })
        }
        return
      }
      const next = result.data
      const batchItems = next.items.map(({ track, revision }) => ({ track, revision }))
      setItems(batchItems)
      setBatchOffset(next.offset)
      setNextOffset(next.nextOffset ?? null)
      setPage(1)
      setRows({})
      if (!batchItems.length) {
        setReview(true)
        return
      }
      await run(batchItems, false, {})
    } catch (error) {
      if (!mounted.current || loadRequest.current !== request) return
      setLoadError({
        kind: 'page',
        message: (error as Error).message,
        selectionId,
        offset,
      })
    } finally {
      if (mounted.current && loadRequest.current === request) setStarting(false)
    }
  }
  async function start() {
    if (busy || !allowed) return
    const request = ++loadRequest.current
    setLoadError(undefined)
    if (source.kind === 'tracks') {
      const batchItems = source.tracks.map((track) => ({ track }))
      setItems(batchItems)
      setTotal(source.tracks.length)
      setBatchOffset(0)
      setNextOffset(null)
      setRows({})
      if (!batchItems.length) {
        setReview(true)
        return
      }
      await run(batchItems, false, {})
      return
    }
    setStarting(true)
    try {
      const created = await createSelection({
        data: { ...source.filters, excludeIds: source.excludeIds },
      })
      if (!mounted.current || loadRequest.current !== request) return
      if (!created.ok) {
        if (created.error.code === 'TRACK_SELECTION_EXPIRED') {
          setLoadError({ kind: 'expired', message: formatLibraryError(created.error) })
        } else {
          setLoadError({ kind: 'start', message: formatLibraryError(created.error) })
        }
        return
      }
      if (created.data.total !== source.total) {
        setLoadError({
          kind: 'changed',
          message: `筛选结果数量已变化（原 ${source.total} 首，现 ${created.data.total} 首），请刷新列表后重新全选`,
        })
        return
      }
      setSelectionId(created.data.selectionId)
      setTotal(created.data.total)
      await loadBatchPage(created.data.selectionId, 0, request)
    } catch (error) {
      if (!mounted.current || loadRequest.current !== request) return
      setLoadError({ kind: 'start', message: (error as Error).message })
    } finally {
      if (mounted.current && loadRequest.current === request) setStarting(false)
    }
  }
  async function nextBatch() {
    if (busy || !selectionId || nextOffset == null || unprocessed.length || controller.current) return
    await loadBatchPage(selectionId, nextOffset)
  }
  function retryLoad() {
    const error = loadError
    if (!error || busy || controller.current) return
    if (error.kind === 'page') void loadBatchPage(error.selectionId, error.offset)
    else if (error.kind === 'start' || error.kind === 'expired') void start()
  }
  const skipped = results.length - pending.length - saved - errors.length
  const summary = [
    pending.length && `待保存 ${pending.length} 首`,
    saved && `已保存 ${saved} 首`,
    skipped && `跳过 ${skipped} 首`,
    errors.length && `失败 ${errors.length} 首`,
  ]
    .filter(Boolean)
    .join(' · ')
  const range =
    paged && total > 0 && (review || progress)
      ? `第 ${batchOffset + 1}–${batchOffset + items.length} 首 / 共 ${total} 首`
      : ''
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogPopup className="max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>批量匹配{batchKinds[kind]}</DialogTitle>
          <DialogDescription>
            {progress
              ? `${progress.saving ? '正在保存' : '正在匹配'} · ${progress.done} / ${progress.total}`
              : review
                ? summary
                : `已选 ${initialCount} 首`}
            {range && ` · ${range}`}
          </DialogDescription>
          {progress && (
            <Progress
              aria-label={progress.saving ? '保存进度' : '匹配进度'}
              value={progress.done}
              max={progress.total}
            />
          )}
        </DialogHeader>
        <DialogPanel
          key={review ? `results-${page}-${batchOffset}` : 'options'}
          className="space-y-4 [--card:var(--background)]"
        >
          {loadError && (
            <MatchError
              message={loadError.message}
              retry={loadError.kind === 'changed' ? undefined : () => retryLoad()}
              retryLabel={
                loadError.kind === 'expired'
                  ? '重新开始'
                  : loadError.kind === 'page'
                    ? '重试加载本批'
                    : '重试'
              }
              retryDisabled={retryBlocked}
            />
          )}
          {!review ? (
            sources.error ? (
              <MatchError message={sources.error.message} retry={() => void sources.refetch()} />
            ) : !sources.data ? (
              '加载中…'
            ) : !sources.data.length ? (
              <NoSources />
            ) : !compatible.length ? (
              <p>当前来源不支持匹配{batchKinds[kind]}。</p>
            ) : (
              <BatchOptions
                kind={kind}
                sources={compatible}
                options={options}
                change={setOptions}
              />
            )
          ) : (
            <>
              {!busy && !!(pending.length || unprocessed.length || errors.length) && (
                <div className="flex flex-wrap items-center gap-2">
                  {!!pending.length && (
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={chosen.length === pending.length}
                        indeterminate={!!chosen.length && chosen.length < pending.length}
                        onCheckedChange={(selected) =>
                          setRows({
                            ...rows,
                            ...Object.fromEntries(
                              pending.map((row) => [row.track.id, { ...row, selected }]),
                            ),
                          })
                        }
                      />
                      全选待保存项
                    </label>
                  )}
                  {!!unprocessed.length && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void run(unprocessed, false, rows)}
                    >
                      继续匹配 {unprocessed.length} 首
                    </Button>
                  )}
                  {!!errors.length && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          errors.map((row) => ({
                            track: row.track,
                            revision: items.find((item) => item.track.id === row.track.id)?.revision,
                          })),
                          false,
                          rows,
                        )
                      }
                    >
                      重新匹配失败项
                    </Button>
                  )}
                </div>
              )}
              {!!pending.length && (
                <p className="text-sm text-muted-foreground">
                  {kind === 'lyrics' ? '仅更新曲库中的主歌词。' : '仅更新曲库，变更的标签会锁定。'}
                  {pending.some((r) =>
                    ['artists', 'albumTitle', 'albumArtists'].some((k) => k in r.result!.changes),
                  ) && '部分曲目的专辑归属可能变化。'}
                </p>
              )}
              {(results.length > pageSize || nextOffset != null) && (
                <PaginationBar
                  page={page}
                  limit={pageSize}
                  total={results.length}
                  onPageChange={setPage}
                />
              )}
              <SegmentedList>
                {results.slice((page - 1) * pageSize, page * pageSize).map((row) => (
                  <ResultItem
                    key={row.track.id}
                    row={row}
                    busy={busy}
                    update={update}
                    inspect={inspect}
                  />
                ))}
              </SegmentedList>
            </>
          )}
        </DialogPanel>
        <DialogFooter className="flex-row justify-end">
          {progress ? (
            <Button
              disabled={stopping}
              variant="secondary"
              onClick={() => {
                controller.current?.abort()
                setStopping(true)
              }}
            >
              {stopping ? '正在停止…' : progress.saving ? '停止保存' : '停止匹配'}
            </Button>
          ) : review ? (
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  loadRequest.current += 1
                  setLoadError(undefined)
                  setPage(1)
                  setRows({})
                  setReview(false)
                  setSelectionId(undefined)
                  setNextOffset(null)
                  setBatchOffset(0)
                }}
              >
                返回设置
              </Button>
              {chosen.length ? (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(
                      chosen.map((row) => ({
                        track: row.track,
                        revision: items.find((item) => item.track.id === row.track.id)?.revision,
                      })),
                      true,
                      rows,
                    )
                  }
                >
                  保存到曲库（{chosen.length}）
                </Button>
              ) : (
                <>
                  {paged && nextOffset != null && !unprocessed.length && !loadError && (
                    <Button disabled={busy} onClick={() => void nextBatch()}>
                      {starting ? '加载中…' : '匹配下一批'}
                    </Button>
                  )}
                  <Button disabled={busy} onClick={close}>
                    完成
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={close}>
                取消
              </Button>
              <Button
                disabled={!allowed || busy || loadError?.kind === 'changed'}
                loading={starting}
                onClick={() => void start()}
              >
                开始匹配
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
      {manual && (
        <MatchDialog
          track={manual}
          close={() => inspect(undefined)}
          onSaved={() => update({ track: manual, saved: true })}
        />
      )}
    </Dialog>
  )
}
