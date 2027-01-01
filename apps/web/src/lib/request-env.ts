import { getDesktopPlatform } from './desktop'

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(document.cookie)?.[1]
}

export function isSidebarInitiallyOpen(): boolean {
  try {
    const saved = window.localStorage.getItem('sidebar_state')
    if (saved !== null) return saved !== 'false'
  } catch {
    // Fall back to the cookie when local storage is unavailable.
  }
  try {
    return readCookie('sidebar_state') !== 'false'
  } catch {
    return true
  }
}

export function getCommandPaletteShortcut(): string {
  const platform = getDesktopPlatform()
  if (platform) return platform === 'darwin' ? '⌘K' : 'Ctrl K'
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent
  return /Mac|iPhone|iPad/.test(userAgent) ? '⌘K' : 'Ctrl K'
}
