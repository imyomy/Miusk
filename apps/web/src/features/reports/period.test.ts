import { expect, test } from 'bun:test'
import { currentPeriodForDate, formatListenedDuration, isValidPeriod, stepPeriod } from './period'

test('ISO week uses the local calendar day and Thursday week-year', () => {
  expect(currentPeriodForDate('WEEK', new Date(2023, 11, 31, 23))).toBe('2023-W52')
  expect(currentPeriodForDate('WEEK', new Date(2024, 11, 30))).toBe('2025-W01')
  expect(currentPeriodForDate('WEEK', new Date(2026, 11, 31))).toBe('2026-W53')
  expect(currentPeriodForDate('WEEK', new Date(2027, 0, 1))).toBe('2026-W53')
})

test('calendar steps wrap in both directions', () => {
  expect(stepPeriod('WEEK', '2026-W53', 1)).toBe('2027-W01')
  expect(stepPeriod('WEEK', '2024-W01', -1)).toBe('2023-W52')
  expect(stepPeriod('MONTH', '2026-01', -1)).toBe('2025-12')
  expect(stepPeriod('MONTH', '2025-12', 1)).toBe('2026-01')
  expect(stepPeriod('YEAR', '2026', 1)).toBe('2027')
})

test('only canonical, existing periods are valid', () => {
  expect(isValidPeriod('WEEK', '2026-W53')).toBe(true)
  for (const key of ['2025-W53', '2026-W00', '2026-W1', '2026-01']) {
    expect(isValidPeriod('WEEK', key)).toBe(false)
  }
  expect(isValidPeriod('MONTH', '2026-12')).toBe(true)
  for (const key of ['2026-00', '2026-13', '2026-1', '2026']) {
    expect(isValidPeriod('MONTH', key)).toBe(false)
  }
  expect(isValidPeriod('YEAR', '0000')).toBe(false)
  expect(isValidPeriod('YEAR', '2026')).toBe(true)
})

test('duration distinguishes missing, zero, sub-minute and measured time', () => {
  expect(formatListenedDuration(0, 0)).toBeNull()
  expect(formatListenedDuration(0, 1)).toBe('0 分钟')
  expect(formatListenedDuration(59999, 1)).toBe('< 1 分钟')
  expect(formatListenedDuration(60000, 1)).toBe('1 分钟')
  expect(formatListenedDuration(3660000, 3)).toBe('1 小时 1 分钟')
})
