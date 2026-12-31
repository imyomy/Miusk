import type {
  ListeningReportBucket,
  ListeningReportGranularity as Granularity,
} from '@miusk/shared'

const pad = (n: number) => String(n).padStart(2, '0')
const yearKey = (n: number) => String(n).padStart(4, '0')

// Use UTC for arithmetic on local calendar fields so a DST change never shifts a day.
function calendarDate(year: number, month: number, day: number) {
  const date = new Date(0)
  date.setUTCFullYear(year, month, day)
  return date
}

function isoWeek(date: Date) {
  // The Thursday of each ISO week determines its week-year.
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7))
  const year = date.getUTCFullYear()
  const week = 1 + Math.floor((date.getTime() - calendarDate(year, 0, 1).getTime()) / 604800000)
  return { year, week }
}

function weeksInYear(year: number) {
  return isoWeek(calendarDate(year, 11, 28)).week
}

export function currentPeriodForDate(granularity: Granularity, date = new Date()) {
  const y = date.getFullYear()
  const m = date.getMonth()
  if (granularity === 'YEAR') return yearKey(y)
  if (granularity === 'MONTH') return `${yearKey(y)}-${pad(m + 1)}`
  const { year, week } = isoWeek(calendarDate(y, m, date.getDate()))
  return `${yearKey(year)}-W${pad(week)}`
}

export function isValidPeriod(granularity: Granularity, period: string) {
  if (period.startsWith('0000')) return false
  if (granularity === 'YEAR') return /^\d{4}$/.test(period)
  if (granularity === 'MONTH') return /^\d{4}-(0[1-9]|1[0-2])$/.test(period)
  const match = /^(\d{4})-W(\d{2})$/.exec(period)
  return !!match && Number(match[2]) >= 1 && Number(match[2]) <= weeksInYear(Number(match[1]))
}

export function stepPeriod(granularity: Granularity, period: string, delta: -1 | 1) {
  let year = Number(period.slice(0, 4))
  if (granularity === 'YEAR') return yearKey(year + delta)
  const weeks = granularity === 'WEEK'
  let index = Number(period.slice(-2)) + delta
  if (index === 0) {
    year--
    index = weeks ? weeksInYear(year) : 12
  } else if (index > (weeks ? weeksInYear(year) : 12)) {
    year++
    index = 1
  }
  return `${yearKey(year)}-${weeks ? 'W' : ''}${pad(index)}`
}

export function formatPeriodLabel(granularity: Granularity, period: string) {
  const year = period.slice(0, 4)
  const index = Number(period.slice(-2))
  if (granularity === 'YEAR') return `${year} 年`
  return granularity === 'WEEK' ? `${year} 年第 ${index} 周` : `${year} 年 ${index} 月`
}

export function formatBucketShortLabel(granularity: Granularity, bucket: ListeningReportBucket) {
  const [year, month, day] = bucket.startDate.split('-').map(Number)
  if (granularity === 'YEAR') return `${month}月`
  if (granularity === 'MONTH') return String(day)
  const weekday = calendarDate(year, month - 1, day).getUTCDay()
  return `周${'日一二三四五六'[weekday]} ${month}/${day}`
}

export function formatListenedDuration(ms: number, knownDurationPlayCount: number) {
  if (knownDurationPlayCount === 0) return null
  if (ms > 0 && ms < 60000) return '< 1 分钟'
  const minutes = Math.floor(ms / 60000)
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`
}
