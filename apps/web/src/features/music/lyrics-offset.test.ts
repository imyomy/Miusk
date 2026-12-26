import { expect, test } from 'bun:test'
import { shiftLyrics } from './lyrics-offset'

test('combines the last LRC offset without changing inline word times', () => {
  const words = '[00:01.00]<00:01.00>One<00:01.50>two'
  expect(shiftLyrics('[offset:15]\r\n[OFFSET:200]\r\n' + words, -500))
    .toBe('[offset:-300]\n' + words)
  expect(shiftLyrics(words, 100)).toBe('[offset:100]\n' + words)
})
