import { useState } from 'react'
import type { BatchMatchRule, MetadataProvider } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConnectedButtonGroup, ConnectedButtonGroupItem } from '@/components/ui/button-group'
import {
  SegmentedList,
  SegmentedListItem,
  SegmentedListSwitchItem,
} from '@/components/ui/segmented-list'
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from '@/components/ui/select'
import { type BatchKind, type Options } from './batch-match'
import { label, onlineFields } from './match-selection'

export function BatchOptions({
  kind,
  sources,
  options,
  change,
}: {
  kind: BatchKind
  sources: MetadataProvider[]
  options: Options
  change: (value: Options) => void
}) {
  const [tab, setTab] = useState('rules')
  const { fields, filename, concurrent, manual, excluded, limit } = options
  const items = sources.map((_, i) => ({ value: i + 1, label: String(i + 1) }))
  return (
    <>
      <ConnectedButtonGroup<string>
        aria-label="匹配设置"
        className="w-full"
        value={tab}
        onValueChange={setTab}
      >
        <ConnectedButtonGroupItem value="rules">匹配选项</ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="sources">搜索源</ConnectedButtonGroupItem>
      </ConnectedButtonGroup>
      {tab === 'rules' ? (
        <>
          {kind === 'tags' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">已锁定的字段始终跳过。</p>
              <div className="ms-auto flex gap-1">
                {(
                  [
                    ['SKIP', '全部跳过'],
                    ['FILL', '全部补空'],
                    ['OVERWRITE', '全部覆盖'],
                  ] as const
                ).map(([mode, title]) => (
                  <Button
                    key={mode}
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      change({
                        ...options,
                        fields:
                          mode === 'SKIP'
                            ? {}
                            : Object.fromEntries(onlineFields.map((k) => [k, mode])),
                      })
                    }
                  >
                    {title}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <SegmentedList>
            {(kind === 'tags' ? onlineFields : ([kind] as const)).map((key) => (
              <SegmentedListItem
                key={key}
                title={label(key)}
                className="gap-2 [&>div:first-child]:min-w-16"
                trailing={
                  <ConnectedButtonGroup<BatchMatchRule | 'SKIP'>
                    aria-label={label(key)}
                    size="sm"
                    className="max-sm:[--group-px:--spacing(2)]"
                    value={fields[key] ?? 'SKIP'}
                    onValueChange={(mode) => {
                      const next = { ...fields }
                      if (mode === 'SKIP') delete next[key]
                      else next[key] = mode
                      change({ ...options, fields: next })
                    }}
                  >
                    {kind === 'tags' && (
                      <ConnectedButtonGroupItem value="SKIP">跳过</ConnectedButtonGroupItem>
                    )}
                    <ConnectedButtonGroupItem value="FILL">仅补空</ConnectedButtonGroupItem>
                    <ConnectedButtonGroupItem value="OVERWRITE">覆盖</ConnectedButtonGroupItem>
                  </ConnectedButtonGroup>
                }
              />
            ))}
          </SegmentedList>
          <SegmentedList>
            <SegmentedListSwitchItem
              title="按文件名匹配"
              description="使用文件名代替曲名和艺术家搜索"
              checked={filename}
              onCheckedChange={(value) => change({ ...options, filename: value })}
            />
            <SegmentedListItem
              title="同时匹配"
              trailing={
                <ConnectedButtonGroup<string>
                  size="sm"
                  aria-label="同时匹配"
                  value={String(concurrent)}
                  onValueChange={(v) => change({ ...options, concurrent: Number(v) })}
                >
                  {[1, 2, 4].map((n) => (
                    <ConnectedButtonGroupItem key={n} value={String(n)}>
                      {n} 首
                    </ConnectedButtonGroupItem>
                  ))}
                </ConnectedButtonGroup>
              }
            />
          </SegmentedList>
        </>
      ) : (
        <>
          <SegmentedList>
            <SegmentedListItem
              title="搜索方式"
              trailing={
                <ConnectedButtonGroup<string>
                  aria-label="搜索方式"
                  size="sm"
                  value={manual ? 'manual' : 'auto'}
                  onValueChange={(v) => change({ ...options, manual: v === 'manual' })}
                >
                  <ConnectedButtonGroupItem value="auto">按优先级</ConnectedButtonGroupItem>
                  <ConnectedButtonGroupItem value="manual">指定来源</ConnectedButtonGroupItem>
                </ConnectedButtonGroup>
              }
            />
            {!manual && (
              <SegmentedListItem
                title="最多尝试"
                trailing={
                  <Select
                    items={items}
                    value={Math.min(sources.length, limit)}
                    onValueChange={(v) => v && change({ ...options, limit: v })}
                  >
                    <SelectTrigger aria-label="最多尝试的来源数" size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {items.map((i) => (
                        <SelectItem key={i.value} value={i.value}>
                          {i.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                }
              />
            )}
          </SegmentedList>
          <p className="text-sm text-muted-foreground">依次尝试以下来源，匹配到明确版本后停止。</p>
          <SegmentedList>
            {(manual ? sources : sources.slice(0, limit)).map((s, i) => (
              <SegmentedListItem
                key={s.id}
                title={
                  manual ? (
                    <label className="flex cursor-pointer items-center gap-3">
                      <Checkbox
                        aria-label={s.name}
                        checked={!excluded.includes(s.id)}
                        onCheckedChange={(on) =>
                          change({
                            ...options,
                            excluded: on ? excluded.filter((v) => v !== s.id) : [...excluded, s.id],
                          })
                        }
                      />
                      {s.name}
                    </label>
                  ) : (
                    <>
                      {i + 1} · {s.name}
                    </>
                  )
                }
              />
            ))}
          </SegmentedList>
        </>
      )}
    </>
  )
}
