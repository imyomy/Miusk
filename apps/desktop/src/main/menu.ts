import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { DesktopPlaybackCommand, DesktopPlaybackState } from '@miusk/shared'
import { ipc } from '../shared/ipc'

const mac = process.platform === 'darwin'

export function playbackItems(win: BrowserWindow, state: DesktopPlaybackState): MenuItemConstructorOptions[] {
  return playbackMenu(win, state, false)
}

function playbackMenu(win: BrowserWindow, state: DesktopPlaybackState, application: boolean): MenuItemConstructorOptions[] {
  const item = (label: string, command: DesktopPlaybackCommand, enabled: boolean, key?: string): MenuItemConstructorOptions => ({
    label,
    enabled,
    accelerator: application && key ? `CmdOrCtrl+Alt+${key}` : undefined,
    click: () => win.webContents.send(ipc.command, command),
  })
  const items = [
    item(application ? '播放 / 暂停' : state.isPlaying ? '暂停' : '播放', 'toggle-play', state.hasTrack),
    item('上一首', 'prev', state.canPrev, 'Left'),
    item('下一首', 'next', state.canNext, 'Right'),
  ]
  if (application) items.push(
    { type: 'separator' },
    item('增大音量', 'volume-up', true, 'Up'),
    item('减小音量', 'volume-down', true, 'Down'),
    item('静音 / 取消静音', 'toggle-mute', true, 'M'),
  )
  return items
}

export function navigateHistory(win: BrowserWindow, back: boolean) {
  const history = win.webContents.navigationHistory
  if (back && history.canGoBack()) history.goBack()
  if (!back && history.canGoForward()) history.goForward()
}

export function installMenu(win: BrowserWindow, state: DesktopPlaybackState) {
  const navigationItem = (label: string, path: string, accelerator: string): MenuItemConstructorOptions => ({
    label, accelerator,
    click: () => {
      win.show()
      win.webContents.send(ipc.navigate, path)
    },
  })
  const settings = navigationItem('设置…', '/settings', 'CmdOrCtrl+,')
  const template: MenuItemConstructorOptions[] = []
  if (mac) template.push({
    label: 'Miusk',
    submenu: [{ role: 'about' }, settings, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }],
  })
  template.push(
    { label: '文件', submenu: mac ? [{ role: 'close' }] : [settings, { role: 'close' }, { role: 'quit' }] },
    { role: 'editMenu', label: '编辑' },
    { label: '视图', submenu: [
      { label: '后退', accelerator: mac ? 'Cmd+[' : 'Alt+Left', click: () => navigateHistory(win, true) },
      { label: '前进', accelerator: mac ? 'Cmd+]' : 'Alt+Right', click: () => navigateHistory(win, false) },
      { type: 'separator' },
      navigationItem('概览', '/dashboard', 'CmdOrCtrl+1'),
      navigationItem('专辑', '/albums', 'CmdOrCtrl+2'),
      navigationItem('艺术家', '/artists', 'CmdOrCtrl+3'),
      navigationItem('曲目', '/tracks', 'CmdOrCtrl+4'),
      navigationItem('歌单', '/playlists', 'CmdOrCtrl+5'),
      { type: 'separator' }, { role: 'reload' },
      { label: '切换开发者工具', role: 'toggleDevTools' },
      { role: 'resetZoom' },
      { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' },
    ] },
    { label: '播放', submenu: playbackMenu(win, state, true) },
    { role: 'windowMenu', label: '窗口' },
  )
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  if (mac) app.dock?.setMenu(Menu.buildFromTemplate(playbackItems(win, state)))
}
