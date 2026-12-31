import { useState } from 'react'
import type { ListeningReportBucket, ListeningReportResponse } from '@miusk/shared'
import { ConnectedButtonGroup, ConnectedButtonGroupItem } from '@/components/ui/button-group'
import { cn } from '@/lib/utils'
import { formatBucketShortLabel, formatListenedDuration } from './period'

function describe(bucket: ListeningReportBucket) {
  const duration = formatListenedDuration(bucket.totalListenedMs, bucket.knownDurationPlayCount)
  return `${bucket.key} · ${bucket.playCount} 次 · 已知聆听时长 ${duration ?? '未记录'}`
}

export function Distribution({ report }: { report: ListeningReportResponse }) {
  const { granularity, buckets, summary } = report
  const [metric, setMetric] = useState<'playCount' | 'totalListenedMs'>('playCount')
  const [selection, setSelection] = useState<string>()
  const maximum = Math.max(...buckets.map(bucket => bucket[metric]))
  const selected =
    buckets.find(bucket => bucket.key === selection) ??
    buckets.find(bucket => bucket[metric] === maximum)

  return (
    <section className="rounded-[20px] bg-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium text-base text-primary">
          {granularity === 'YEAR' ? '按月分布' : '按日分布'}
        </h2>
        {summary.knownDurationPlayCount > 0 && (
          <ConnectedButtonGroup<'playCount' | 'totalListenedMs'>
            aria-label="分布指标"
            onValueChange={setMetric}
            size="sm"
            value={metric}
          >
            <ConnectedButtonGroupItem value="playCount">次数</ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="totalListenedMs">时长</ConnectedButtonGroupItem>
          </ConnectedButtonGroup>
        )}
      </div>
      <p aria-live="polite" className="mt-2 text-muted-foreground text-xs tabular-nums">
        {selected && describe(selected)}
      </p>
      <div className="mt-5 flex items-start text-xs tabular-nums">
        {buckets.map((bucket, index) => {
          const label = describe(bucket)
          const active = selected === bucket
          const height = maximum ? (bucket[metric] / maximum) * 100 : 0
          return (
            <button
              aria-label={label}
              aria-pressed={active}
              className="group flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
              key={bucket.key}
              onClick={() => setSelection(bucket.key)}
              onFocus={() => setSelection(bucket.key)}
              title={label}
              type="button"
            >
              <span className="flex h-36 w-3/4 max-w-16 items-end overflow-hidden rounded-lg bg-secondary sm:h-44">
                <span
                  className={cn(
                    'w-full rounded-lg bg-primary group-hover:opacity-100',
                    !active && 'opacity-60',
                    height > 0 && 'min-h-1',
                  )}
                  style={{ height: `${height}%` }}
                />
              </span>
              <span
                className={cn(
                  active ? 'font-medium text-primary' : 'text-muted-foreground',
                  granularity === 'MONTH' && index % 5 !== 0 && 'max-sm:invisible',
                  granularity === 'YEAR' && 'whitespace-nowrap text-[10px] sm:text-xs',
                )}
              >
                {formatBucketShortLabel(granularity, bucket)}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
