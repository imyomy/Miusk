import type { ProbeServerResult } from './server'

export type DesktopPlatform = 'darwin' | 'win32' | 'linux'
export type DesktopThemeMode = 'light' | 'dark' | 'system'

export interface DesktopStoredSession {
  serverUrl: string
  refreshToken: string
  sessionId: string
  userId: string
}

export interface DesktopPlaybackState {
  hasTrack: boolean
  isPlaying: boolean
  title: string
  artist: string
  canPrev: boolean
  canNext: boolean
}

export type DesktopPlaybackCommand =
  | 'toggle-play' | 'next' | 'prev'
  | 'volume-up' | 'volume-down' | 'toggle-mute'

export interface DesktopSettings {
  minimizeToTrayOnClose: boolean
  preventSleepWhilePlaying: boolean
}

export interface DesktopWindowState {
  isMaximized: boolean
  isFullScreen: boolean
}

export type DesktopEditAction = 'cut' | 'copy' | 'paste' | 'selectAll'

export interface DesktopEditContextMenuRequest {
  x: number
  y: number
  isEditable: boolean
  selectionText: string
  canCut: boolean
  canCopy: boolean
  canPaste: boolean
  canSelectAll: boolean
}

export interface MiuskDesktopBridge {
  readonly platform: DesktopPlatform
  readonly appVersion: string
  readonly electronVersion: string
  readonly defaultServerUrl: string | null
  probeServer(url: string): Promise<ProbeServerResult>
  resetServer(): void
  session: {
    load(): Promise<DesktopStoredSession | null>
    save(session: DesktopStoredSession): Promise<boolean>
    clear(): Promise<void>
  }
  theme: {
    sync(payload: { mode: DesktopThemeMode; resolved: 'light' | 'dark'; backgroundColor: string }): void
  }
  playback: {
    updateState(state: DesktopPlaybackState): void
    onCommand(listener: (command: DesktopPlaybackCommand) => void): () => void
  }
  contextMenu: {
    onEditMenu(listener: (request: DesktopEditContextMenuRequest) => void): () => void
    performEdit(action: DesktopEditAction): void
  }
  settings: {
    get(): Promise<DesktopSettings>
    update(patch: Partial<DesktopSettings>): Promise<DesktopSettings>
  }
  window: {
    getState(): Promise<DesktopWindowState>
    minimize(): void
    toggleMaximize(): void
    close(): void
    onStateChange(listener: (state: DesktopWindowState) => void): () => void
    onNavigate(listener: (path: string) => void): () => void
  }
}
