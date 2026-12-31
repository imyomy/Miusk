import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import type {
  ListeningReportGranularity,
  ListeningReportResponse,
  UserProfileResponse,
} from '@miusk/shared'
import CloseIcon from '~icons/material-symbols/close-rounded'
import InfoIcon from '~icons/material-symbols/info-outline-rounded'
import { getScopedStorageKey } from '@/api/storage'
import { useConnectionSnapshot } from '@/api/use-connection'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  ButtonGroup,
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  currentPeriodForDate,
  formatListenedDuration,
  formatPeriodLabel,
  isValidPeriod,
  stepPeriod,
} from './period'
import { Distribution } from './distribution'
import { ReportLists } from './report-lists'

interface ReportControls {
  report: ListeningReportResponse
  onChange: (granularity: ListeningReportGranularity, period: string) => void
}

const currentLabels = { WEEK: '本周', MONTH: '本月', YEAR: '今年' }

function Toolbar({ report, onChange }: ReportControls) {
  const { granularity, period, availablePeriods, startDate, endDate } = report
  const current = currentPeriodForDate(granularity)
  const previous = stepPeriod(granularity, period, -1)
  const next = stepPeriod(granularity, period, 1)
  const items = [...new Set([period, ...availablePeriods])]
    .sort()
    .reverse()
    .map(value => ({
      value,
      label: formatPeriodLabel(granularity, value),
    }))
  const select = (key: string) => onChange(granularity, key)

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ConnectedButtonGroup<ListeningReportGranularity>
        aria-label="报告周期"
        onValueChange={value => onChange(value, currentPeriodForDate(value))}
        size="sm"
        value={granularity}
      >
        <ConnectedButtonGroupItem value="WEEK">周</ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="MONTH">月</ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="YEAR">年</ConnectedButtonGroupItem>
      </ConnectedButtonGroup>
      <div className="contents sm:flex sm:flex-wrap sm:items-center sm:justify-end sm:gap-2">
        <span className="text-muted-foreground text-xs tabular-nums sm:me-2">
          {startDate} – {endDate}
        </span>
        {period !== current && (
          <Button
            className="order-last sm:order-none"
            onClick={() => select(current)}
            size="sm"
            variant="ghost"
          >
            {currentLabels[granularity]}
          </Button>
        )}
        <div className="flex min-w-0 items-center gap-2">
          <Select items={items} onValueChange={value => value && select(value)} value={period}>
            <SelectTrigger aria-label="选择周期" className="w-40 min-w-0" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {items.map(item => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <ButtonGroup aria-label="切换周期">
            <Button
              disabled={!isValidPeriod(granularity, previous)}
              onClick={() => select(previous)}
              size="sm"
              variant="secondary"
            >
              上期
            </Button>
            <Button
              disabled={!isValidPeriod(granularity, next)}
              onClick={() => select(next)}
              size="sm"
              variant="secondary"
            >
              下期
            </Button>
          </ButtonGroup>
        </div>
      </div>
    </div>
  )
}

function Metrics({ report }: { report: ListeningReportResponse }) {
  const { summary, devices } = report
  const { knownDurationPlayCount: known, unknownDurationPlayCount: unknown } = summary
  const duration = formatListenedDuration(summary.totalListenedMs, known)
  const coverage = !known
    ? `${unknown} 次未提供时长`
    : unknown
      ? `来自 ${known} 次，另有 ${unknown} 次未记录`
      : `覆盖全部 ${known} 次`
  const metrics = [
    ['播放次数', `${summary.playCount} 次`, `活跃 ${summary.activeDays} 天`],
    ['已知聆听时长', duration ?? '未记录', coverage],
    ['曲目', `${summary.uniqueTrackCount} 首`, `${summary.uniqueAlbumCount} 张专辑`],
    ['艺术家', `${summary.uniqueArtistCount} 位`, `${devices.length} 项设备分组`],
  ]
  return (
    <dl className="grid grid-cols-2 gap-2.5 tabular-nums sm:gap-4 xl:grid-cols-4">
      {metrics.map(([label, value, note]) => (
        <div
          className="flex min-w-0 flex-col gap-1.5 rounded-[20px] bg-card p-3.5 sm:gap-3 sm:p-5"
          key={label}
        >
          <dt className="font-medium text-primary text-sm">{label}</dt>
          <dd className="font-semibold text-xl tracking-tight sm:text-2xl">{value}</dd>
          <dd className="mt-auto text-muted-foreground text-xs">{note}</dd>
        </div>
      ))}
    </dl>
  )
}

function readDismissed(key: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

export function ReportsPage({
  report,
  user,
  onChange,
}: ReportControls & { user: UserProfileResponse }) {
  const { granularity, period, summary, unattributedPlayCount, availablePeriods } = report
  const { connection } = useConnectionSnapshot()
  const dismissKey = getScopedStorageKey(
    connection?.serverUrl ?? '',
    user.id ?? null,
    'reports.unattributed-alert.dismissed.v1',
  )
  const [dismissed, setDismissed] = useState(() => readDismissed(dismissKey))

  useEffect(() => {
    setDismissed(readDismissed(dismissKey))
  }, [dismissKey])

  const dismissAlert = () => {
    setDismissed(true)
    try {
      window.localStorage.setItem(dismissKey, '1')
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }

  const latest = availablePeriods[0]
  return (
    <div className="flex flex-col gap-6">
      <Toolbar onChange={onChange} report={report} />
      {unattributedPlayCount > 0 && !dismissed && (
        <Alert>
          <InfoIcon aria-hidden="true" />
          <AlertDescription>
            另有 {unattributedPlayCount} 条未报告时区的播放记录未归入任何日历周期。
          </AlertDescription>
          <AlertAction>
            <Button
              aria-label="关闭提示"
              onClick={dismissAlert}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <CloseIcon aria-hidden="true" />
            </Button>
          </AlertAction>
        </Alert>
      )}
      {summary.playCount === 0 ? (
        <Empty className="w-full rounded-[20px] bg-card py-12">
          <EmptyHeader>
            <EmptyTitle>本周期暂无播放记录</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            {latest ? (
              <Button onClick={() => onChange(granularity, latest)} size="sm" variant="secondary">
                查看最近有记录的周期（{formatPeriodLabel(granularity, latest)}）
              </Button>
            ) : (
              <Button render={<Link to="/tracks" />} size="sm" variant="secondary">
                浏览曲目
              </Button>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <Metrics report={report} />
          <Distribution key={period} report={report} />
          <ReportLists report={report} user={user} />
        </>
      )}
    </div>
  )
}
