import { useCallback, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import type { TrackResponse, TrackMatch, MetadataProvider, MatchPreview } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '@/components/ui/dialog'
import { toastManager } from '@/components/ui/toast'
import { formatTrackDuration } from '@/lib/format'
import { callApi, formatApiError, getApiClient } from '@/api/client'
import { MatchFields, type Version } from './match-fields'
import {
  MatchChanges,
  MatchCover,
  MatchError,
  NoSources,
  once,
  useMatchSources,
} from './match-common'
import { MatchSearch } from './match-search'
import { display, label, selectedFields, type MatchField, type Picks } from './match-selection'

export function MatchDialog({
  track,
  close,
  onSaved,
}: {
  track: TrackResponse
  close: () => void
  onSaved?: () => void
}) {
  const sources = useMatchSources()
  const client = useQueryClient()
  const router = useRouter()
  const id = track.id
  const context = useQuery({
    ...once,
    queryKey: ['online-match', 'context', id],
    queryFn: () =>
      callApi(async (api) => {
        const [batch, current] = await Promise.all([
          api.metadata.loadTagBatch({ ids: [id] }),
          api.metadata.loadMedia(id),
        ])
        const meta = batch[id]
        if (meta.revision !== current.revision) throw Error('曲目已更新，请重试')
        return { meta, lyrics: current.lyrics }
      }),
  })
  const [ready, setReady] = useState<Version[]>([])
  const [stage, setStage] = useState<'search' | 'add' | 'fields' | 'confirm'>('search')
  const [replacing, setReplacing] = useState<string>()
  const [picks, pick] = useState<Picks>({})
  const [plan, setPlan] = useState<MatchPreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const data = context.data
  // A batch can outlive edits to a track's title or artist.
  const current = data
    ? {
        ...track,
        title: display(data.meta.values.title) || track.title,
        displayArtist: display(data.meta.values.artists) || track.displayArtist,
      }
    : track
  const target = { id, revision: data?.meta.revision ?? 0 }
  const choices = data
    ? selectedFields(
        data.meta,
        ready.map((v) => v.result),
        ready[0]?.result,
        picks,
      )
    : {}
  const searching = stage === 'search' || stage === 'add'
  function go(step: typeof stage) {
    setError('')
    setReplacing(undefined)
    setPlan(undefined)
    setStage(step)
  }
  async function select(source: MetadataProvider, item: TrackMatch, replace?: Version) {
    setBusy(true)
    setError('')
    try {
      const api = await getApiClient()
      const result = await api.scrape.resolveMatch(target.id, {
        revision: target.revision,
        candidateId: item.candidateId,
      })
      const old = replace ?? ready.find((v) => v.id === replacing)
      const next = { ...source, result, item }
      if (old) {
        setReady(ready.map((v) => (v.id === old.id ? next : v)))
        const keep = { ...picks }
        for (const key of Object.keys(keep) as MatchField[]) {
          if (keep[key] === old.result.resultId) delete keep[key]
        }
        pick(keep)
      } else if (stage === 'add') setReady([...ready, next])
      else {
        setReady([next])
        pick({})
      }
      go('fields')
    } catch (e) {
      setError(formatApiError(e))
    } finally {
      setBusy(false)
    }
  }
  async function submit() {
    setBusy(true)
    setError('')
    try {
      const api = await getApiClient()
      if (!plan) {
        const cleanChoices = Object.fromEntries(
          Object.entries(choices).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        )
        const result = await api.scrape.previewMatch(target.id, {
          revision: target.revision,
          choices: cleanChoices,
        })
        if (!Object.keys(result.changes).length) setError('所选内容与当前曲目相同')
        else {
          setPlan(result)
          setStage('confirm')
        }
        return
      }
      await api.scrape.applyMatch(target.id, {
        revision: target.revision,
        previewId: plan.previewId,
      })
      onSaved?.()
      close()
      if (!onSaved) toastManager.add({ type: 'success', title: '在线元数据已保存到曲库' })
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'online-match' })
      void router.invalidate()
    } catch (e) {
      setError(formatApiError(e))
    } finally {
      setBusy(false)
    }
  }
  const scrollToTop = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) node.closest('[data-slot="scroll-area-viewport"]')?.scrollTo(0, 0)
    },
    [stage],
  )
  const issue = context.error ?? sources.error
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
          <DialogTitle>
            {replacing
              ? '更换版本'
              : {
                  search: '在线匹配',
                  add: '添加其他来源',
                  fields: '选择匹配字段',
                  confirm: '确认修改',
                }[stage]}
          </DialogTitle>
          <DialogDescription className="truncate">
            {current.title} · {current.displayArtist} · {formatTrackDuration(track.durationMs)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel
          className="space-y-3 [--card:var(--background)]"
          render={<div ref={scrollToTop} />}
        >
          {issue ? (
            <MatchError
              message={issue.message}
              retry={() => void (context.error ? context : sources).refetch()}
            />
          ) : !data || !sources.data ? (
            '加载中…'
          ) : !sources.data.length ? (
            <NoSources />
          ) : (
            <>
              <MatchSearch
                track={current}
                revision={target.revision}
                sources={sources.data}
                select={select}
                busy={busy}
                hidden={!searching}
                adding={
                  replacing
                    ? sources.data.filter((s) => s.id !== replacing).map((s) => s.id)
                    : stage === 'add'
                      ? ready.map((v) => v.id)
                      : []
                }
              />
              {stage === 'fields' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                      {ready.map((v) => (
                        <div key={v.id} className="flex items-center justify-between gap-2">
                          <p>
                            <span className="text-primary">{v.name}</span> ·{' '}
                            {display(v.result.tags.title)} · {display(v.result.tags.artists)}
                          </p>
                          {ready.length > 1 && (
                            <Button
                              disabled={busy}
                              variant="ghost"
                              size="xs"
                              aria-label={`更换${v.name}版本`}
                              onClick={() => {
                                go('search')
                                setReplacing(v.id)
                              }}
                            >
                              更换
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                    {sources.data.length > ready.length && (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        size="sm"
                        onClick={() => go('add')}
                      >
                        添加来源
                      </Button>
                    )}
                  </div>
                  {ready.map(
                    (v) =>
                      !!v.result.warnings.length && (
                        <p key={v.id} className="text-sm text-muted-foreground">
                          {v.name} ·{' '}
                          {v.result.warnings
                            .map((k) => (k === 'details' ? '详情' : label(k as MatchField)))
                            .join('、')}
                          获取失败
                          <Button
                            disabled={busy}
                            size="xs"
                            variant="ghost"
                            onClick={() => void select(v, v.item, v)}
                          >
                            重试
                          </Button>
                        </p>
                      ),
                  )}
                  <MatchFields
                    {...data}
                    id={id}
                    ready={ready}
                    choices={choices}
                    choose={(values) => {
                      setError('')
                      pick({ ...picks, ...values })
                    }}
                    busy={busy}
                  />
                </>
              )}
              {plan && (
                <>
                  <MatchChanges
                    before={data.meta.values}
                    changes={plan.changes}
                    media={(key) => {
                      const v = ready.find((s) => s.result.resultId === choices[key])
                      return (
                        <span className="block">
                          {v?.name}
                          {key === 'lyrics' ? (
                            <span className="block max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                              {v?.result.lyrics}
                            </span>
                          ) : (
                            <MatchCover {...target} handle={choices[key]} />
                          )}
                        </span>
                      )
                    }}
                  />
                  <p className="text-sm text-muted-foreground">
                    保存会锁定变更的标签，仅更新曲库。
                    {['artists', 'albumTitle', 'albumArtists'].some((k) => k in plan.changes) &&
                      '曲目的专辑归属可能变化。'}
                  </p>
                </>
              )}
            </>
          )}
        </DialogPanel>
        {error && (
          <div className="px-6 pt-2">
            <MatchError message={error} />
          </div>
        )}
        {(!searching || ready.length > 0 || busy) && (
          <DialogFooter className="flex-row justify-between">
            {!!ready.length && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => go(stage === 'fields' ? 'search' : 'fields')}
              >
                {stage === 'fields' ? '重新选择' : '返回选择'}
              </Button>
            )}
            {!searching ? (
              <Button
                disabled={busy || !Object.keys(choices).length}
                loading={busy}
                onClick={() => void submit()}
              >
                {plan ? '保存到曲库' : `预览修改（${Object.keys(choices).length}）`}
              </Button>
            ) : (
              busy && <p role="status">正在获取详情…</p>
            )}
          </DialogFooter>
        )}
      </DialogPopup>
    </Dialog>
  )
}
