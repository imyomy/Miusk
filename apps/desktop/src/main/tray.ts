import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { DesktopPlaybackState } from '@miusk/shared'
import { playbackItems } from './menu'

export function createTray(win: BrowserWindow, show: () => void) {
  if (process.env.MIUSK_DESKTOP_DISABLE_TRAY === '1') return
  const size = process.platform === 'darwin' ? 18 : 24
  let tray: Tray
  try {
    const icon = nativeImage.createFromPath(join(app.getAppPath(), 'dist/assets/tray-icon.png'))
    if (icon.isEmpty()) return
    tray = new Tray(icon.resize({ width: size, height: size, quality: 'best' }))
  } catch {
    return
  }
  tray.setToolTip('Miusk')
  tray.on('click', show)
  return {
    destroy: () => tray.destroy(),
    update(state: DesktopPlaybackState) {
      tray.setToolTip(state.isPlaying && state.title ? `Miusk — ${state.title}` : 'Miusk')
      const label = state.hasTrack ? `正在播放: ${state.title} — ${state.artist}` : '未在播放'
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: label.replaceAll('&', '&&'), enabled: false },
        ...playbackItems(win, state),
        { type: 'separator' },
        { label: '显示主窗口', click: show },
        { label: '退出 Miusk', click: () => app.quit() },
      ]))
    },
  }
}
