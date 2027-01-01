import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'
import { join } from 'node:path'
import type { DesktopThemeMode } from '@miusk/shared'
import { ipc } from '../shared/ipc'
import { navigateHistory } from './menu'
import { resolveWindowBounds, type WindowBounds } from './settings-store'

export function httpUrl(value?: string) {
  if (!value || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return null
  return value
}

export function trustedUrl(value: string, origin: string) {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  // Node reports a null origin for custom schemes.
  return url.protocol + '//' + url.host === origin
}

function openExternal(url: string) {
  if (httpUrl(url)) void shell.openExternal(url).catch(console.error)
}

export function windowState(win: BrowserWindow) {
  return { isMaximized: win.isMaximized(), isFullScreen: win.isFullScreen() }
}

export function syncTheme(win: BrowserWindow, mode: DesktopThemeMode, dark: boolean, color: string) {
  nativeTheme.themeSource = mode
  win.setBackgroundColor(color)
  if (process.platform === 'win32') {
    win.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#ffffff' : '#1f1f1f', height: 48 })
  }
}

export function createWindow(origin: string, saved: WindowBounds | null) {
  const { isMaximized, ...bounds } = resolveWindowBounds(saved, screen.getAllDisplays())
  const server = httpUrl(process.env.MIUSK_SERVER_URL)
  const additionalArguments = ['--miusk-app-version=' + app.getVersion()]
  if (server) additionalArguments.push('--miusk-default-server-url=' + server)
  const chrome = process.platform === 'darwin'
    ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 12 } }
    : process.platform === 'win32'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#00000000', symbolColor: '#1f1f1f', height: 48 } }
      : { frame: false, autoHideMenuBar: true }
  const win = new BrowserWindow({
    ...bounds, ...chrome,
    minWidth: 860,
    minHeight: 560,
    title: 'Miusk',
    icon: join(app.getAppPath(), 'dist/assets/icon.png'),
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121212' : '#ffffff',
    webPreferences: {
      backgroundThrottling: false,
      preload: join(app.getAppPath(), 'dist/preload/index.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
      spellcheck: false, additionalArguments,
    },
  })
  function cancelReveal() {
    clearTimeout(timer)
    win.off('ready-to-show', reveal)
    win.off('hide', cancelReveal)
  }
  function reveal() {
    cancelReveal()
    if (isMaximized) win.maximize()
    win.show()
  }
  const timer = setTimeout(reveal, 5000)
  win.once('ready-to-show', reveal)
  win.once('hide', cancelReveal)
  win.once('closed', () => clearTimeout(timer))

  const contents = win.webContents
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (trustedUrl(url, origin)) return
    event.preventDefault()
    openExternal(url)
  })
  contents.on('will-redirect', (event, url) => {
    if (!trustedUrl(url, origin)) event.preventDefault()
  })
  contents.on('context-menu', (_, { x, y, isEditable, selectionText, editFlags }) => {
    if (!isEditable && !selectionText.trim()) return
    contents.send(ipc.editMenu, {
      x,
      y,
      isEditable,
      selectionText,
      canCut: editFlags.canCut,
      canCopy: editFlags.canCopy,
      canPaste: editFlags.canPaste,
      canSelectAll: editFlags.canSelectAll,
    })
  })
  win.on('app-command', (_, command) => {
    if (command === 'browser-backward' || command === 'browser-forward') {
      navigateHistory(win, command === 'browser-backward')
    }
  })
  const send = () => contents.send(ipc.state, windowState(win))
  win.on('maximize', send)
  win.on('unmaximize', send)
  win.on('enter-full-screen', send)
  win.on('leave-full-screen', send)
  return win
}
