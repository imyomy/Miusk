import { useState } from 'react'
import type { TrackMetadata, MetadataProvider, ResolvedMatch, TrackMatch } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConnectedButtonGroup, ConnectedButtonGroupItem } from '@/components/ui/button-group'
import { SegmentedList, SegmentedListItem } from '@/components/ui/segmented-list'
import { ArtworkImage } from './artwork'
import { MatchCover } from './match-common'
import {
  display,
  label,
  offered,
  onlineFields,
  type MatchField,
  type Picks,
} from './match-selection'

export type Version = MetadataProvider & { result: ResolvedMatch; item: TrackMatch }

interface Props {
  id: string
  meta: TrackMetadata
  lyrics: string
  ready: Version[]
  choices: Picks
  busy: boolean
  choose: (picks: Picks) => void
}

export function MatchFields({ id, meta, lyrics, ready, choices, busy, choose }: Props) {
  const [tab, setTab] = useState('tags')
  const keys: MatchField[] = ['artworkId', ...onlineFields, 'lyrics']
  const rows = keys.flatMap((key) => {
    const versions = ready.filter((v) => offered(meta, lyrics, v.result, key))
    if (!versions.length) return []
    const locked = key !== 'lyrics' && meta.lockedFields.includes(key)
    const selected = versions.find((v) => v.result.resultId === choices[key])
    return [{ key, locked, selected, versions, current: selected ?? versions[0] }]
  })
  const hasLyrics = rows.some((row) => row.key === 'lyrics')
  const showLyrics = hasLyrics && (tab === 'lyrics' || rows.length === 1)
  const unlocked = rows.filter((row) => !row.locked)
  const all = rows.every((row) => row.selected || row.locked) && rows.some((row) => row.selected)
  function select(mode: 'all' | 'none' | 'lyrics') {
    const picks: Picks = {}
    for (const { key, current, locked } of rows) {
      if (mode === 'all' && locked) continue
      picks[key] =
        mode === 'all' || (mode === 'lyrics' && key === 'lyrics') ? current.result.resultId : ''
    }
    choose(picks)
    if (mode === 'lyrics') setTab('lyrics')
  }
  if (!rows.length)
    return <p className="py-8 text-center text-sm text-muted-foreground">没有可更新的内容</p>
  const hasLocked = rows.some((row) => row.locked)
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {hasLyrics && rows.length > 1 && (
          <ConnectedButtonGroup<string>
            aria-label="匹配内容"
            size="sm"
            value={tab}
            onValueChange={setTab}
          >
            <ConnectedButtonGroupItem value="tags">数据</ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="lyrics">歌词</ConnectedButtonGroupItem>
          </ConnectedButtonGroup>
        )}
        <div className="ms-auto flex gap-1">
          {hasLyrics && rows.length > 1 && (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => select('lyrics')}>
              仅歌词
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy || (!unlocked.length && !all)}
            onClick={() => select(all ? 'none' : 'all')}
            className={hasLocked ? 'min-w-24' : 'min-w-16'}
          >
            {all ? '取消全选' : hasLocked ? '全选未锁定项' : '全选'}
          </Button>
        </div>
      </div>
      <SegmentedList>
        {rows
          .filter(({ key }) => (key === 'lyrics') === showLyrics)
          .map(({ key, locked, selected, versions, current }) => {
            const result = current.result
            const value = key === 'lyrics' ? lyrics : meta.values[key]
            return (
              <SegmentedListItem
                key={key}
                className="items-start gap-2 max-sm:flex-col [&>div:first-child]:w-full [&>div:last-child:not(:first-child)]:max-w-full sm:[&>div:last-child:not(:first-child)]:max-w-[55%]"
                title={
                  <label className="flex cursor-pointer items-center gap-3 py-1">
                    <Checkbox
                      aria-label={label(key)}
                      disabled={busy}
                      checked={!!selected}
                      onCheckedChange={(checked) =>
                        choose({ [key]: checked ? result.resultId : '' })
                      }
                    />
                    {label(key)}
                    {locked && <span className="text-xs text-muted-foreground">已锁定</span>}
                  </label>
                }
                description={
                  <span className="ms-8 block space-y-1 [overflow-wrap:anywhere]">
                    {key === 'artworkId' ? (
                      <span className="flex flex-wrap items-center gap-2">
                        {value && (
                          <>
                            <ArtworkImage
                              artworkId={String(value)}
                              alt="当前封面"
                              className="size-20"
                            />
                            →
                          </>
                        )}
                        <MatchCover id={id} revision={meta.revision} handle={result.resultId} />
                      </span>
                    ) : key === 'lyrics' ? (
                      <>
                        <span className="block max-h-80 overflow-auto whitespace-pre-wrap text-foreground">
                          {result.lyrics}
                        </span>
                        {lyrics && (
                          <span className="block max-h-52 overflow-auto whitespace-pre-wrap">
                            当前歌词{'\n'}
                            {lyrics}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="block text-foreground">{display(result.tags[key])}</span>
                        {!!display(value) && (
                          <span className="block text-xs">当前 · {display(value)}</span>
                        )}
                      </>
                    )}
                  </span>
                }
                trailing={
                  ready.length > 1 &&
                  (versions.length === 1 ? (
                    current.name
                  ) : (
                    <ConnectedButtonGroup<string>
                      aria-label={label(key) + '来源'}
                      value={result.resultId}
                      disabled={busy}
                      size="sm"
                      className="max-w-full overflow-x-auto"
                      onValueChange={(v) => choose({ [key]: v })}
                    >
                      {versions.map((v) => (
                        <ConnectedButtonGroupItem key={v.id} value={v.result.resultId}>
                          {v.name}
                        </ConnectedButtonGroupItem>
                      ))}
                    </ConnectedButtonGroup>
                  ))
                }
              />
            )
          })}
      </SegmentedList>
    </>
  )
}
