import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSettingsStore, resolveWindowBounds } from './settings-store'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'miusk-settings-'))
  file = join(dir, 'settings.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const displays = [
  { workArea: { x: 0, y: 20, width: 1920, height: 1040 } },
  { workArea: { x: -1440, y: 0, width: 1440, height: 900 } },
]
const bounds = { x: -1300, y: 100, width: 1000, height: 700, isMaximized: true }

test('only macOS defaults to minimizing on close', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    const store = createSettingsStore(file, platform)
    expect(store.get()).toEqual({ minimizeToTrayOnClose: platform === 'darwin', preventSleepWhilePlaying: true })
    expect(store.getBounds()).toBeNull()
  }
})

test('partial changes and bounds survive each other and restarts', () => {
  const store = createSettingsStore(file, 'linux')
  store.update({ minimizeToTrayOnClose: true })
  store.saveBounds(bounds)
  const next = createSettingsStore(file, 'linux')
  const expected = { minimizeToTrayOnClose: true, preventSleepWhilePlaying: false }
  expect(next.update({ preventSleepWhilePlaying: false })).toEqual(expected)
  const restored = createSettingsStore(file, 'linux')
  expect(restored.get()).toEqual(expected)
  expect(restored.getBounds()).toEqual(bounds)
})

test('ignores malformed preferences and invalid geometry', () => {
  writeFileSync(file, '{')
  expect(createSettingsStore(file).get().preventSleepWhilePlaying).toBe(true)
  writeFileSync(file, JSON.stringify({
    minimizeToTrayOnClose: true, preventSleepWhilePlaying: 'false', bounds: { ...bounds, width: -1 },
  }))
  const store = createSettingsStore(file, 'linux')
  expect(store.get()).toEqual({ minimizeToTrayOnClose: true, preventSleepWhilePlaying: true })
  expect(store.getBounds()).toBeNull()
})

test('uses largest intersection and clamps to the secondary work area', () => {
  expect(resolveWindowBounds(bounds, displays)).toEqual(bounds)
  expect(resolveWindowBounds({ ...bounds, x: -800, y: 400 }, displays)).toEqual({
    ...bounds, x: -1000, y: 200,
  })
  expect(resolveWindowBounds({ ...bounds, width: 1600, height: 1100 }, displays)).toEqual({
    ...displays[1].workArea, isMaximized: true,
  })
})

test('centers on first display after disconnect and fits small screens', () => {
  expect(resolveWindowBounds(bounds, [displays[0]])).toEqual({
    x: 320, y: 130, width: 1280, height: 820, isMaximized: false,
  })
  const small = { x: 10, y: 30, width: 1024, height: 768 }
  expect(resolveWindowBounds(null, [{ workArea: small }])).toEqual({ ...small, isMaximized: false })
})
