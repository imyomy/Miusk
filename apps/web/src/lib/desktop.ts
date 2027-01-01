import type { DesktopPlatform, MiuskDesktopBridge } from '@miusk/shared'

declare global {
  interface Window {
    miuskDesktop?: MiuskDesktopBridge
  }
}

export function getDesktopBridge(): MiuskDesktopBridge | null {
  return typeof window === 'undefined' ? null : window.miuskDesktop ?? null
}

export function isDesktopApp(): boolean {
  return getDesktopBridge() !== null
}

export function getDesktopPlatform(): DesktopPlatform | null {
  return getDesktopBridge()?.platform ?? null
}
