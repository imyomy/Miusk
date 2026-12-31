function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(document.cookie)?.[1]
}

export function isSidebarInitiallyOpen(): boolean {
  return readCookie('sidebar_state') !== 'false'
}

export function getCommandPaletteShortcut(): string {
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent
  return /Mac|iPhone|iPad/.test(userAgent) ? '⌘K' : 'Ctrl K'
}
