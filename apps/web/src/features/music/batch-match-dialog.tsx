import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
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
  type BatchRow,
} from './batch-match'

const pageSize = 50

const statusNames = {
  READY: '待保存',
  SKIPPED: '已锁定或无需补充',
  AMBIGUOUS: '找到多个版本',
  UNMATCHED: '未找到可靠匹配',
  UNCHANGED: '内容相同',
  UNAVAILABLE: '来源没有可用字段',
}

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
  tracks,
  close,
}: {
  kind: BatchKind
  tracks: TrackResponse[]
  close: () => void
}) {
  const sources = useMatchSources()
  const compatible =
    sources.data?.filter(
      (s) => kind === 'tags' || s.capabilities.includes(kind === 'lyrics' ? 'lyrics' : 'cover'),
    ) ?? []
  const preview = useServerFn(batchPreviewFn)
  const apply = useServerFn(applyMatchFn)
  const client = useQueryClient()
  const router = useRouter()
  const [options, setOptions] = useState(() => initialOptions(kind))
  const providers = activeSources(compatible, options)
  const [rows, setRows] = useState<Record<string, BatchRow>>({})
  const [page, setPage] = useState(1)
  const [manual, inspect] = useState<TrackResponse>()
  const [review, setReview] = useState(false)
  const [progress, setProgress] = useState<{ saving: boolean; done: number; total: number }>()
  const [stopping, setStopping] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const results = tracks.map((t) => rows[t.id]).filter(Boolean)
  const pending = results.filter((row) => row.result?.previewId && !row.saved && !row.error)
  const chosen = pending.filter((row) => row.selected)
  const saved = results.filter((row) => row.saved).length
  const errors = results.filter((row) => row.error)
  const busy = !!progress
  const allowed = providers.length > 0 && Object.keys(options.fields).length > 0
  const update = useCallback(
    (row: BatchRow) => setRows((old) => ({ ...old, [row.track.id]: row })),
    [],
  )
  async function run(items: TrackResponse[], saving = false) {
    if (controller.current || !items.length) return
    const current = new AbortController()
    controller.current = current
    setReview(true)
    setStopping(false)
    setProgress({ saving, done: 0, total: items.length })
    // Publish snapshots at a bounded rate even when thousands of tracks are skipped locally.
    const next = { ...rows }
    let done = 0
    let lastPaint = 0
    try {
      await runQueue(items, saving ? 1 : options.concurrent, current.signal, async (track) => {
        const id = track.id
        const row = rows[id]
        const lookup = async (providerId: string) =>
          unwrap(
            await preview({
              data: { id, providerId, filename: options.filename, fields: options.fields },
            }),
          )
        try {
          if (saving) {
            const plan = row.result!
            const commit = (revision: number, previewId: string) =>
              apply({ data: { id, revision, previewId } })
            let response = await commit(plan.revision, plan.previewId!)
            if (!response.ok && response.error.code === 'SCRAPE_EXPIRED' && row.providerId) {
              const fresh = await lookup(row.providerId)
              if (!samePreview(plan, fresh)) throw Error('匹配内容已变化，请重新核对')
              response = await commit(fresh.revision, fresh.previewId!)
            }
            unwrap(response)
            next[id] = { ...row, selected: false, saved: true }
          } else {
            next[id] = await matchTrack(track, providers, lookup, current.signal)
          }
        } catch (e) {
          next[id] = { track, error: (e as Error).message }
        }
        done++
        if (performance.now() - lastPaint > 150) {
          lastPaint = performance.now()
          setRows({ ...next })
          setProgress({ saving, done, total: items.length })
        }
      })
      setRows(next)
    } finally {
      controller.current = null
      setProgress(undefined)
      if (saving) {
        void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'online-match' })
        void router.invalidate()
      }
    }
  }
  const unprocessed = tracks.filter(
    (track) => !rows[track.id]?.result && !rows[track.id]?.error && !rows[track.id]?.saved,
  )
  const skipped = results.length - pending.length - saved - errors.length
  const summary = [
    pending.length && `待保存 ${pending.length} 首`,
    saved && `已保存 ${saved} 首`,
    skipped && `跳过 ${skipped} 首`,
    errors.length && `失败 ${errors.length} 首`,
  ]
    .filter(Boolean)
    .join(' · ')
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
                : `已选 ${tracks.length} 首`}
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
          key={review ? `results-${page}` : 'options'}
          className="space-y-4 [--card:var(--background)]"
        >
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
                    <Button size="sm" variant="secondary" onClick={() => void run(unprocessed)}>
                      继续匹配 {unprocessed.length} 首
                    </Button>
                  )}
                  {!!errors.length && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void run(errors.map((row) => row.track))}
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
              <PaginationBar
                page={page}
                limit={pageSize}
                total={results.length}
                onPageChange={setPage}
              />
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
          {busy ? (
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
                onClick={() => {
                  setPage(1)
                  setRows({})
                  setReview(false)
                }}
              >
                返回设置
              </Button>
              {chosen.length ? (
                <Button
                  onClick={() =>
                    void run(
                      chosen.map((r) => r.track),
                      true,
                    )
                  }
                >
                  保存到曲库（{chosen.length}）
                </Button>
              ) : (
                <Button onClick={close}>完成</Button>
              )}
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                取消
              </Button>
              <Button disabled={!allowed} onClick={() => void run(tracks)}>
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
