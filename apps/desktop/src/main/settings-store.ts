import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DesktopSettings } from '@miusk/shared'

interface Rectangle {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowBounds extends Rectangle {
  isMaximized: boolean
}

function isBounds(value: unknown): value is WindowBounds {
  if (!value || typeof value !== 'object') return false
  const { x, y, width, height, isMaximized } = value as WindowBounds
  return [x, y, width, height].every(Number.isSafeInteger)
    && width > 0 && height > 0 && typeof isMaximized === 'boolean'
}

function mergeSettings(current: DesktopSettings, patch: Partial<DesktopSettings>): DesktopSettings {
  return {
    minimizeToTrayOnClose: typeof patch.minimizeToTrayOnClose === 'boolean'
      ? patch.minimizeToTrayOnClose : current.minimizeToTrayOnClose,
    preventSleepWhilePlaying: typeof patch.preventSleepWhilePlaying === 'boolean'
      ? patch.preventSleepWhilePlaying : current.preventSleepWhilePlaying,
  }
}

export function createSettingsStore(filePath: string, platform = process.platform) {
  let settings: DesktopSettings = {
    minimizeToTrayOnClose: platform === 'darwin',
    preventSleepWhilePlaying: true,
  }
  let bounds: WindowBounds | null = null
  try {
    const saved = JSON.parse(readFileSync(filePath, 'utf8'))
    settings = mergeSettings(settings, saved)
    if (isBounds(saved.bounds)) bounds = saved.bounds
  } catch {
    // Missing or unreadable preferences use platform defaults.
  }

  function persist(next: DesktopSettings, windowBounds: WindowBounds | null) {
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, JSON.stringify({ ...next, bounds: windowBounds }))
    settings = next
    bounds = windowBounds
  }

  return {
    get: () => ({ ...settings }),
    update(patch: Partial<DesktopSettings>): DesktopSettings {
      persist(mergeSettings(settings, patch), bounds)
      return { ...settings }
    },
    getBounds: () => bounds && { ...bounds },
    saveBounds(next: WindowBounds): void {
      if (isBounds(next)) persist(settings, { ...next })
    },
  }
}

export function resolveWindowBounds(
  saved: WindowBounds | null | undefined,
  displays: readonly { workArea: Rectangle }[],
): WindowBounds {
  let target: Rectangle | undefined
  let largestOverlap = 0
  if (isBounds(saved)) {
    for (const { workArea: area } of displays) {
      const w = Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)
      const h = Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y)
      if (w > 0 && h > 0 && w * h > largestOverlap) {
        largestOverlap = w * h
        target = area
      }
    }
  }

  if (!target || !saved) {
    const area = displays[0]?.workArea ?? { x: 0, y: 0, width: 1280, height: 820 }
    const width = Math.min(1280, area.width)
    const height = Math.min(820, area.height)
    return {
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      width, height, isMaximized: false,
    }
  }

  const width = Math.min(saved.width, target.width)
  const height = Math.min(saved.height, target.height)
  return {
    x: Math.max(target.x, Math.min(saved.x, target.x + target.width - width)),
    y: Math.max(target.y, Math.min(saved.y, target.y + target.height - height)),
    width, height, isMaximized: saved.isMaximized,
  }
}
