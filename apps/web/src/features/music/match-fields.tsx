import type { MatchPreview, TrackMetadata, MetadataProvider, ResolvedMatch } from '@miusk/shared'
import { Radio, RadioGroup } from '@/components/ui/radio-group'
import { SegmentedList, SegmentedListItem } from '@/components/ui/segmented-list'
import { ArtworkImage } from './artwork'
import { display, label, type MatchField, type Picks } from './match-selection'

interface Props {
  id: string
  meta: TrackMetadata
  lyrics: string
  plan?: MatchPreview
  ready: Array<MetadataProvider & { result: ResolvedMatch }>
  choices: Picks
  busy: boolean
  choose: (key: MatchField, value: string) => void
}

export function MatchFields({ id, meta, lyrics, plan, ready, choices, busy, choose }: Props) {
  const fields = new Set<MatchField>()
  for (const { result } of ready) {
    for (const field of Object.keys(result.tags) as MatchField[]) fields.add(field)
    if (result.cover) fields.add('artworkId')
    if (result.lyrics) fields.add('lyrics')
  }

  return (
    <>
      {plan ? (
        <section className="space-y-2">
          <h3 className="font-medium">确认修改 · {Object.keys(plan.changes).length} 项</h3>
          <SegmentedList>
            {(Object.keys(plan.changes) as MatchField[]).map((key) => (
              <SegmentedListItem
                key={key}
                title={label(key)}
                trailing={
                  key === 'lyrics' || key === 'artworkId' ? (
                    ready.find((s) => s.result.resultId === choices[key])?.name
                  ) : (
                    <span className="whitespace-normal text-end [overflow-wrap:anywhere]">
                      {display(meta.values[key]) || '空'} → {display(plan.changes[key])}
                    </span>
                  )
                }
              />
            ))}
          </SegmentedList>
          <p className="text-sm text-muted-foreground">
            保存会锁定变更的标签，仅更新曲库。
            {['artists', 'albumTitle', 'albumArtists'].some((k) => k in plan.changes) &&
              '曲目的专辑归属可能变化。'}
          </p>
        </section>
      ) : (
        Array.from(fields).map((key) => {
          const name = label(key)
          const current = key === 'lyrics' ? lyrics : meta.values[key]
          const selectedId = choices[key] ?? ''
          return (
            <section key={key} className="space-y-1.5">
              <h3 className="text-sm font-medium">
                {name}
                {key !== 'lyrics' && meta.lockedFields.includes(key) && ' · 已锁定'}
              </h3>
              <RadioGroup
                aria-label={name}
                value={selectedId}
                onValueChange={(value) => {
                  choose(key, String(value))
                }}
                className="grid gap-1 sm:auto-cols-fr sm:grid-flow-col"
              >
                {[{ name: '当前值', result: undefined }, ...ready].map(({ name: source, result }) => {
                  const value = result ? fieldValue(result, key) : current
                  const unavailable =
                    !!result &&
                    ((key === 'artworkId' && result.sameCover) ||
                      !value ||
                      JSON.stringify(value) === JSON.stringify(current))
                  return (
                    <label
                      key={result?.resultId ?? 'current'}
                      className="flex min-w-0 items-start gap-2 rounded-xl bg-muted/60 p-3 text-sm has-data-checked:bg-selected has-data-checked:text-selected-foreground"
                    >
                      <Radio
                        className="mt-0.5"
                        value={result?.resultId ?? ''}
                        disabled={busy || unavailable}
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className="mb-1 block text-xs opacity-75">{source}</span>
                        {key === 'artworkId' && value ? (
                          result && !result.sameCover ? (
                            <img
                              className="size-20 rounded-lg object-cover"
                              alt={source}
                              src={`/api/match-cover/${id}/${result.resultId}?revision=${meta.revision}`}
                            />
                          ) : (
                            <ArtworkImage artworkId={String(current)} className="size-20" />
                          )
                        ) : (
                          <span className="block max-h-40 overflow-auto whitespace-pre-wrap">
                            {display(value) || '—'}
                          </span>
                        )}
                      </span>
                    </label>
                  )
                })}
              </RadioGroup>
            </section>
          )
        })
      )}
    </>
  )
}

function fieldValue(result: ResolvedMatch, key: MatchField) {
  if (key === 'lyrics') return result.lyrics
  if (key === 'artworkId') return result.cover
  return result.tags[key]
}
