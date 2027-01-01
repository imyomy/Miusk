import { app, ipcMain, protocol, safeStorage, session, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { DesktopPlaybackState } from '@miusk/shared'
import { ipc } from '../shared/ipc'
import { installMenu } from './menu'
import { setupDesktopNetwork } from './network'
import { syncPower } from './power'
import { APP_ORIGIN, APP_SCHEME, registerAppProtocol } from './protocol'
import { createSessionStore, resolveLinuxPasswordStore } from './session-store'
import { createSettingsStore } from './settings-store'
import { createTray } from './tray'
import { createWindow, httpUrl, syncTheme, trustedUrl, windowState } from './window'

app.setName('Miusk')
if (process.platform === 'linux') {
  app.setDesktopName('miusk.desktop')
  if (!process.env.ELECTRON_OZONE_PLATFORM_HINT) {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
    app.commandLine.appendSwitch('enable-wayland-ime')
  }
  if (!app.commandLine.hasSwitch('password-store')) {
    const store = resolveLinuxPasswordStore()
    if (store) app.commandLine.appendSwitch('password-store', store)
  }
} else if (process.platform === 'win32') {
  app.setAppUserModelId('page.yomy.miusk.desktop')
}

const override = process.env.MIUSK_DESKTOP_USER_DATA_DIR
if (override) {
  const dir = resolve(override)
  mkdirSync(dir, { recursive: true })
  app.setPath('userData', dir)
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
protocol.registerSchemesAsPrivileged([{
  scheme: APP_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}])

function start() {
  const dir = app.getPath('userData')
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const sessions = createSessionStore(join(dir, 'session.json'), safeStorage)
  const dev = app.isPackaged ? null : httpUrl(process.env.MIUSK_DESKTOP_DEV_URL)
  const origin = dev ? new URL(dev).origin : APP_ORIGIN
  registerAppProtocol(join(app.getAppPath(), 'dist/renderer'))
  const win = createWindow(origin, settings.getBounds())
  const contents = win.webContents
  const userAgent = session.defaultSession.getUserAgent() + ' MiuskDesktop/' + app.getVersion()
  const network = setupDesktopNetwork(session.defaultSession, {
    fetch: (url, init) => session.defaultSession.fetch(url, init),
    getRendererOrigin: () => origin,
    getMainWebContentsId: () => contents.isDestroyed() ? null : contents.id,
    userAgent,
  })
  contents.setUserAgent(userAgent)

  function show() {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  app.on('second-instance', show)
  app.on('activate', show)
  let quitting = false
  const idle: DesktopPlaybackState = {
    hasTrack: false, isPlaying: false, title: '', artist: '', canPrev: false, canNext: false,
  }
  let playback = idle
  const tray = createTray(win, show)
  updatePlayback(idle)

  function updatePower() {
    syncPower(!quitting && playback.isPlaying, settings.get().preventSleepWhilePlaying)
  }
  function updatePlayback(state: DesktopPlaybackState) {
    playback = state
    updatePower()
    installMenu(win, state)
    tray?.update(state)
  }
  contents.on('render-process-gone', () => {
    network.reset()
    updatePlayback(idle)
  })
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      network.reset()
      if (playback !== idle) updatePlayback(idle)
    }
  })

  function trusted(event: IpcMainInvokeEvent | IpcMainEvent) {
    return !quitting && event.sender === contents && event.senderFrame === contents.mainFrame
      && trustedUrl(contents.getURL(), origin)
  }
  function handle<T>(channel: string, handler: (value: T) => unknown) {
    ipcMain.handle(channel, (event, value) => {
      if (!trusted(event)) throw new Error('Untrusted desktop IPC sender')
      return handler(value)
    })
  }
  handle(ipc.probe, network.probe)
  ipcMain.on(ipc.reset, event => {
    if (trusted(event)) network.reset()
  })
  handle(ipc.load, sessions.load)
  handle(ipc.save, sessions.save)
  handle(ipc.clear, sessions.clear)
  handle(ipc.window, () => windowState(win))
  ipcMain.on(ipc.minimize, event => {
    if (trusted(event)) win.minimize()
  })
  ipcMain.on(ipc.toggleMaximize, event => {
    if (!trusted(event)) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(ipc.close, event => {
    if (trusted(event)) win.close()
  })
  handle(ipc.settings, settings.get)
  handle(ipc.update, patch => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)
      || !Object.entries(patch).every(([key, value]) =>
        (key === 'minimizeToTrayOnClose' || key === 'preventSleepWhilePlaying') && typeof value === 'boolean')) {
      throw new TypeError('Invalid desktop settings')
    }
    const result = settings.update(patch)
    updatePower()
    return result
  })
  ipcMain.on(ipc.theme, (event, payload) => {
    if (!trusted(event) || !payload) return
    const { mode, resolved, backgroundColor } = payload
    if (!['system', 'light', 'dark'].includes(mode) || !['light', 'dark'].includes(resolved)
      || typeof backgroundColor !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(backgroundColor)) return
    syncTheme(win, mode, resolved === 'dark', backgroundColor)
  })
  ipcMain.on(ipc.playback, (event, state) => {
    if (!trusted(event) || !state || typeof state.title !== 'string' || typeof state.artist !== 'string'
      || ![state.hasTrack, state.isPlaying, state.canPrev, state.canNext].every(v => typeof v === 'boolean')) return
    updatePlayback(state)
  })
  ipcMain.on(ipc.editAction, (event, action) => {
    if (!trusted(event)) return
    if (action === 'cut') contents.cut()
    else if (action === 'copy') contents.copy()
    else if (action === 'paste') contents.paste()
    else if (action === 'selectAll') contents.selectAll()
  })

  function saveBounds() {
    try {
      settings.saveBounds({ ...win.getNormalBounds(), isMaximized: win.isMaximized() })
    } catch (error) {
      console.error('Could not save window bounds', error)
    }
  }
  let saveTimer: NodeJS.Timeout | undefined
  function scheduleSave() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveBounds, 300)
  }
  win.on('resize', scheduleSave)
  win.on('move', scheduleSave)
  win.on('ready-to-show', scheduleSave)
  win.on('closed', () => clearTimeout(saveTimer))
  win.on('close', event => {
    clearTimeout(saveTimer)
    saveBounds()
    if (!quitting && tray && settings.get().minimizeToTrayOnClose) {
      event.preventDefault()
      win.hide()
    }
  })
  app.on('before-quit', () => {
    quitting = true
    updatePower()
    tray?.destroy()
  })
  app.on('window-all-closed', () => app.quit())
  return win.loadURL(dev ?? APP_ORIGIN + '/')
}

if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(start).catch(error => {
  console.error(error)
  app.exit(1)
})
