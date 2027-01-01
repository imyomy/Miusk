import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopPlatform, MiuskDesktopBridge } from '@miusk/shared'
import { ipc } from '../shared/ipc'

function argument(prefix: string) {
  return process.argv.find(arg => arg.startsWith(prefix))?.slice(prefix.length)
}

function subscribe<T>(channel: string, listener: (value: T) => void) {
  if (typeof listener !== 'function') throw new TypeError('Expected a listener')
  const receive = (_event: IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, receive)
  return () => { ipcRenderer.off(channel, receive) }
}

const bridge: MiuskDesktopBridge = {
  platform: process.platform as DesktopPlatform,
  appVersion: argument('--miusk-app-version=') ?? '',
  electronVersion: process.versions.electron,
  defaultServerUrl: argument('--miusk-default-server-url=') ?? null,
  probeServer: url => ipcRenderer.invoke(ipc.probe, url),
  resetServer: () => ipcRenderer.send(ipc.reset),
  session: {
    load: () => ipcRenderer.invoke(ipc.load),
    save: ({ serverUrl, refreshToken, sessionId, userId }) =>
      ipcRenderer.invoke(ipc.save, { serverUrl, refreshToken, sessionId, userId }),
    clear: () => ipcRenderer.invoke(ipc.clear),
  },
  theme: {
    sync: ({ mode, resolved, backgroundColor }) => ipcRenderer.send(ipc.theme, { mode, resolved, backgroundColor }),
  },
  playback: {
    updateState: ({ hasTrack, isPlaying, title, artist, canPrev, canNext }) =>
      ipcRenderer.send(ipc.playback, { hasTrack, isPlaying, title, artist, canPrev, canNext }),
    onCommand: listener => subscribe(ipc.command, listener),
  },
  contextMenu: {
    onEditMenu: listener => subscribe(ipc.editMenu, listener),
    performEdit: action => ipcRenderer.send(ipc.editAction, action),
  },
  settings: {
    get: () => ipcRenderer.invoke(ipc.settings),
    update: patch => ipcRenderer.invoke(ipc.update, patch),
  },
  window: {
    getState: () => ipcRenderer.invoke(ipc.window),
    minimize: () => ipcRenderer.send(ipc.minimize),
    toggleMaximize: () => ipcRenderer.send(ipc.toggleMaximize),
    close: () => ipcRenderer.send(ipc.close),
    onStateChange: listener => subscribe(ipc.state, listener),
    onNavigate: listener => subscribe(ipc.navigate, listener),
  },
}

contextBridge.exposeInMainWorld('miuskDesktop', bridge)
