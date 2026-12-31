import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { TrackTable } from '../src/features/music/track-table'
import { SelectTracksButton, useTrackSelection } from '../src/features/music/track-actions'

const wait = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))
const track = (id, title = id) => ({
  id, title, sortTitle: title, displayArtist: 'Artist', displayAlbumArtist: 'Artist',
  relativePath: id + '.flac', directoryPath: '', artworkId: null,
  isLossless: true, codec: 'FLAC', containerFormat: 'FLAC', sampleRate: 48000,
  bitDepth: 16, bitrateKbps: 900, channels: 2, durationMs: 60000,
  trackNumber: 1, discNumber: 1, discTotal: 1, libraryId: 'lib', mediaType: 'MUSIC',
  storageType: 'LOCAL', fileSize: 1, fileMtimeMs: 0, mimeType: 'audio/flac',
  streamUrl: '', hasEmbeddedCover: false, hasLyrics: false, metadataSource: 'FILE_TAG',
  writebackStatus: 'SYNCED', createdAt: 0, updatedAt: 0,
})
const allTracks = Array.from({ length: 10 }, (_, i) => track('t' + (i + 1), 'T' + (i + 1)))

window.inspected = []
window.enqueued = []
window.queued = []
window.playlist = []
window.player = undefined
window.TrackTagDialog = function TrackTagDialog({ track, selection, onClose }) {
  return (
    <div data-tag-dialog={track?.id}>
      {selection?.map(t => t.id).join(',')}
      <button id="close-tag" onClick={onClose}>close</button>
    </div>
  )
}

function SelectionHarness({ catalog = false }) {
  const [scope, setScope] = useState('scope-a')
  const [reversed, setReversed] = useState(false)
  const [showInput, setShowInput] = useState(true)
  const [paged, setPaged] = useState(false)
  const selection = useTrackSelection(scope)
  const ordered = reversed ? [...allTracks].reverse() : allTracks
  const visible = paged ? ordered.slice(5) : ordered
  useEffect(() => {
    selection.resetAnchor()
  }, [reversed, selection.resetAnchor])
  return (
    <div>
      <SelectTracksButton selection={selection} />
      <button id="multi" onClick={() => selection.select([])}>multi</button>
      <button id="clear" onClick={() => selection.clear()}>clear</button>
      <button id="sort" onClick={() => setReversed(v => !v)}>sort</button>
      <button id="filter" onClick={() => setScope('scope-b')}>filter</button>
      <button id="page2" onClick={() => setPaged(true)}>page2</button>
      <button id="hide-input" onClick={() => setShowInput(false)}>hide-input</button>
      {showInput && <input id="search-input" defaultValue="abc" />}
      <TrackTable
        selection={selection}
        tracks={visible}
        onSelectAllResults={catalog ? () => selection.selectFiltered({ q: 'T' }, 541) : undefined}
        onInspectTrack={(id) => window.inspected.push(id)}
        onAddToPlaylist={(item) => window.playlist.push(item.id)}
      />
    </div>
  )
}

let root = createRoot(document.body.appendChild(document.createElement('main')))

function check(condition, message) {
  if (!condition) throw new Error(message)
}
const button = label => [...document.querySelectorAll('button')].find(el => el.textContent?.trim() === label)
const rows = () => [...document.querySelectorAll('tbody tr[data-slot="table-row"]')]
const rowActions = () => rows().map(row => row.querySelector('[data-slot="table-row-action"]'))
const selectedIds = () => rows().filter(row => row.getAttribute('data-state') === 'selected').map(row => row.querySelector('[data-slot="table-row-action"] span')?.textContent?.trim())
const statusText = () => [...document.querySelectorAll('[role="status"]')].map(el => el.textContent).join('|')
async function clickButton(label) {
  const target = button(label)
  if (!target) throw new Error('missing button ' + label)
  target.click()
  await wait()
}
function clickRow(index, modifiers = {}) {
  const action = rowActions()[index]
  if (!action) throw new Error('missing row ' + index)
  action.focus()
  action.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 7, pointerType: 'mouse' }))
  action.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...modifiers }))
}
async function waitUntil(fn, message, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (fn()) return
    await wait(20)
  }
  throw new Error(message)
}
function keydown(target, key, modifiers = {}) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }))
}

async function runSelectionRange() {
  root.render(<SelectionHarness />)
  await wait(50)
  await clickButton('multi')
  clickRow(3)
  await wait()
  clickRow(7, { shiftKey: true })
  await wait()
  check(selectedIds().join(',') === 'T4,T5,T6,T7,T8', 'forward range: ' + selectedIds().join(','))
  check(statusText().includes('已选 5 首'), 'forward range count: ' + statusText())

  await clickButton('clear')
  await clickButton('multi')
  clickRow(7)
  await wait()
  clickRow(3, { shiftKey: true })
  await wait()
  check(selectedIds().join(',') === 'T4,T5,T6,T7,T8', 'reverse range: ' + selectedIds().join(','))
  check(statusText().includes('已选 5 首'), 'reverse range count: ' + statusText())

  await clickButton('clear')
  await clickButton('multi')
  clickRow(0)
  await wait()
  clickRow(2, { ctrlKey: true })
  await wait()
  check(selectedIds().join(',') === 'T1,T3', 'ctrl add: ' + selectedIds().join(','))
  clickRow(0, { metaKey: true })
  await wait()
  check(selectedIds().join(',') === 'T3', 'meta remove: ' + selectedIds().join(','))
  check(statusText().includes('已选 1 首'), 'ctrl count: ' + statusText())

  // Sorting preserves chosen objects but resets the range anchor.
  await clickButton('clear')
  await clickButton('multi')
  clickRow(3)
  await wait()
  clickRow(7, { shiftKey: true })
  await wait()
  await clickButton('sort')
  check(selectedIds().sort().join(',') === 'T4,T5,T6,T7,T8', 'sort dropped selection: ' + selectedIds().join(','))
  check(statusText().includes('已选 5 首'), 'sort count: ' + statusText())
  clickRow(7, { shiftKey: true })
  await wait()
  check(selectedIds().join(',') === 'T3', 'sort did not reset anchor: ' + selectedIds().join(','))
  check(statusText().includes('已选 1 首'), 'sort anchor count: ' + statusText())

  // Cross-page shift selection resets the stale anchor after the first click.
  await clickButton('sort')
  await clickButton('clear')
  await clickButton('multi')
  clickRow(1)
  await wait()
  check(selectedIds().join(',') === 'T2', 'cross-page initial anchor: ' + selectedIds().join(','))
  await clickButton('page2')
  await wait()
  clickRow(0, { shiftKey: true })
  await wait()
  check(selectedIds().join(',') === 'T6', 'cross-page stale anchor first shift: ' + selectedIds().join(','))
  check(statusText().includes('已选 1 首'), 'cross-page first shift count: ' + statusText())
  clickRow(2, { shiftKey: true })
  await wait()
  check(selectedIds().join(',') === 'T6,T7,T8', 'cross-page anchor not reset: ' + selectedIds().join(','))
  check(statusText().includes('已选 3 首'), 'cross-page range count: ' + statusText())

  // Changing the filter clears stale selection and range state.
  await clickButton('filter')
  await wait()
  check(selectedIds().length === 0, 'filter kept selection')
  check(!statusText().includes('已选'), 'filter kept status: ' + statusText())
  return 'ok'
}

async function runKeyboard() {
  root.render(<SelectionHarness />)
  await wait(50)
  await clickButton('clear')
  await clickButton('hide-input')
  await wait()
  rowActions()[1].focus()
  keydown(rowActions()[1], 'ArrowDown')
  await wait()
  check(document.activeElement === rowActions()[2], 'arrow down focus')
  keydown(rowActions()[2], 'ArrowUp')
  await wait()
  check(document.activeElement === rowActions()[1], 'arrow up focus')

  // Shift+Arrow extends selection without moving the playing track marker.
  window.player = {
    currentIndex: 2, queue: allTracks, currentTrack: allTracks[2], isPlaying: true,
    playTrack() { window.played = true }, togglePlay() { window.played = true },
    enqueueNext() {}, appendToQueue() {},
  }
  root.render(<SelectionHarness key="playing" />)
  await wait(50)
  await clickButton('hide-input')
  await wait()
  const isCurrentRow = index => rowActions()[index].closest('tr').querySelector('[data-slot="table-row-action"] span')?.className.includes('text-primary')
  check(isCurrentRow(2), 'current playing marker missing')
  rowActions()[1].focus()
  keydown(rowActions()[1], 'Shift+ArrowDown')
  rowActions()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }))
  await wait()
  check(selectedIds().length === 2, 'shift arrow selection: ' + selectedIds().join(','))
  check(document.activeElement === rowActions()[2], 'shift arrow focus')
  check(isCurrentRow(2), 'selection replaced playing marker')
  check(!isCurrentRow(1), 'focused row became current')
  check(!window.played, 'keyboard selection started playback')

  // Enter opens details rather than playing or toggling selection.
  const before = window.inspected.length
  keydown(rowActions()[2], 'Enter')
  await wait()
  check(window.inspected.length === before + 1 && window.inspected.at(-1) === 't3', 'enter did not inspect')
  check(selectedIds().length === 2, 'enter changed selection')
  check(!window.played, 'enter played track')

  // Ctrl/Cmd+A selects the visible list and leaves input text selection alone.
  await clickButton('clear')
  await clickButton('hide-input')
  await wait()
  rowActions()[0].focus()
  keydown(rowActions()[0], 'a', { ctrlKey: true })
  await wait()
  check(selectedIds().length === 10, 'ctrl+a selected ' + selectedIds().length)
  check(statusText().includes('已选 10 首'), 'ctrl+a count: ' + statusText())
  check(!document.querySelector('thead').textContent.includes('Ctrl'), 'shortcut leaked into header')
  const headerCheck = document.querySelector('thead [role="checkbox"]')
  check(headerCheck?.getAttribute('data-checked') != null || headerCheck?.getAttribute('aria-checked') === 'true', 'ctrl+a did not check header')

  root.render(<SelectionHarness key="input" catalog />)
  await wait(50)
  const input = document.querySelector('#search-input')
  const event = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })
  input.dispatchEvent(event)
  await wait()
  check(!event.defaultPrevented, 'input ctrl+a was intercepted')
  check(document.querySelector('thead th:nth-child(2)').textContent === '曲目', 'unexpected track header')
  const drawer = document.createElement('div')
  drawer.setAttribute('role', 'dialog')
  drawer.setAttribute('data-open', '')
  document.body.append(drawer)
  keydown(drawer, 'a', { ctrlKey: true })
  await wait()
  check(!selectedIds().length, 'shortcut changed selection behind drawer')
  drawer.remove()
  keydown(document.body, 'a', { ctrlKey: true })
  await wait()
  check(statusText().includes('已选 541 首'), 'page shortcut missed filtered results')
  await clickButton('clear')
  rowActions()[0].focus()
  keydown(rowActions()[0], 'a', { metaKey: true })
  await wait()
  check(statusText().includes('已选 541 首'), 'row shortcut selected only the visible page')
  document.body.append(drawer)
  keydown(drawer, 'Escape')
  await wait()
  check(statusText().includes('已选 541 首'), 'escape cleared selection behind drawer')
  drawer.remove()
  keydown(document.body, 'Escape')
  await wait()
  check(!statusText().includes('已选') && !document.querySelector('thead [role="checkbox"]'), 'escape did not exit selection')
  return 'ok'
}

function contextMenuDispatch(target, opts = {}) {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 2, pointerId: 1, pointerType: 'mouse', ...opts }))
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120, ...opts }))
}
const popup = () => [...document.querySelectorAll('[data-slot="context-menu-popup"]')].find(el => !el.hasAttribute('data-closed'))

async function runContextMenu() {
  window.player = undefined
  window.inspected = []
  root.render(<SelectionHarness />)
  await wait(50)
  await clickButton('clear')
  await clickButton('hide-input')
  await wait()
  const singleTarget = rowActions()[1]
  window.getSelection()?.removeAllRanges()
  contextMenuDispatch(singleTarget)
  await waitUntil(() => popup(), 'single context menu missing')
  const singleText = popup().textContent
  check(singleText.includes('单项 · T2'), 'single header: ' + singleText)
  check(singleText.includes('查看详情') && singleText.includes('下一首播放') && singleText.includes('加入队列') && singleText.includes('添加到歌单'), 'single actions: ' + singleText)
  const inspectItem = [...popup().querySelectorAll('[role="menuitem"]')].find(el => el.textContent.includes('查看详情'))
  inspectItem.click()
  await waitUntil(() => window.inspected.at(-1) === 't2', 'context inspect failed')
  await waitUntil(() => !popup(), 'single context menu did not close')

  // Text selection keeps the native browser menu.
  const titleSpan = rowActions()[1].querySelector('span')
  const range = document.createRange()
  range.selectNodeContents(titleSpan)
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  const textTarget = rowActions()[1]
  textTarget.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 2, pointerId: 2, pointerType: 'mouse' }))
  await wait()
  const nativeEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 })
  textTarget.dispatchEvent(nativeEvent)
  await wait(80)
  check(!nativeEvent.defaultPrevented, 'selected text context menu was hijacked')
  check(!popup(), 'custom menu opened over selected text')
  selection.removeAllRanges()

  // Selected collection vs an unselected single item.
  await clickButton('multi')
  clickRow(3)
  await wait()
  clickRow(4, { ctrlKey: true })
  await wait()
  check(statusText().includes('已选 2 首'), 'collection selection count')
  contextMenuDispatch(rowActions()[3])
  await waitUntil(() => popup(), 'collection context menu missing')
  const collectionText = popup().textContent
  check(collectionText.includes('已选 2 首') && collectionText.includes('编辑标签') && collectionText.includes('在线匹配'), 'collection menu: ' + collectionText)
  check(!collectionText.includes('查看详情'), 'collection menu mixed single actions')
  const editItem = [...popup().querySelectorAll('[role="menuitem"]')].find(el => el.textContent.includes('编辑标签'))
  editItem.click()
  await waitUntil(() => document.querySelector('[data-tag-dialog]'), 'collection edit did not open')
  await waitUntil(() => !popup(), 'collection context menu did not close')
  check(document.querySelector('[data-tag-dialog]').textContent.includes('t4,t5'), 'collection edit ids: ' + document.querySelector('[data-tag-dialog]').textContent)
  document.querySelector('#close-tag').click()
  await waitUntil(() => !document.querySelector('[data-tag-dialog]'), 'collection edit did not close')

  contextMenuDispatch(rowActions()[7])
  await waitUntil(() => popup(), 'unselected single context menu missing')
  check(popup().textContent.includes('单项 · T8'), 'unselected row not single: ' + popup().textContent)
  const beforeUnselected = window.inspected.length
  ;[...popup().querySelectorAll('[role="menuitem"]')].find(el => el.textContent.includes('查看详情')).click()
  await waitUntil(() => window.inspected.length === beforeUnselected + 1 && window.inspected.at(-1) === 't8', 'unselected context inspect failed')
  await waitUntil(() => !popup(), 'unselected context menu did not close')

  // Touch scroll cancels long press, stationary long press opens it.
  await clickButton('clear')
  await clickButton('multi')
  await wait()
  const touchTarget = rowActions()[1]
  const touch = (x, y) => new Touch({ identifier: 1, target: touchTarget, clientX: x, clientY: y })
  const startEvent = new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch(100, 100)], targetTouches: [touch(100, 100)], changedTouches: [touch(100, 100)] })
  touchTarget.dispatchEvent(startEvent)
  touchTarget.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [touch(100, 160)], targetTouches: [touch(100, 160)], changedTouches: [touch(100, 160)] }))
  await wait(650)
  check(!popup(), 'long press opened after scroll')
  touchTarget.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch(100, 100)], targetTouches: [touch(100, 100)], changedTouches: [touch(100, 100)] }))
  await wait(650)
  check(Boolean(popup()), 'stationary long press did not open')
  touchTarget.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [touch(100, 100)] }))
  return 'ok'
}

async function runPermission() {
  window.permissions = ['LIBRARY_READ']
  root.render(<SelectionHarness key="restricted" />)
  await wait(50)
  await clickButton('hide-input')
  await wait()
  const trigger = rowActions()[0]
  contextMenuDispatch(trigger)
  await waitUntil(() => popup(), 'restricted context menu missing')
  check(popup().textContent.includes('单项 · T1') && !popup().textContent.includes('编辑标签'), 'permission leak: ' + popup().textContent)
  check(!document.querySelector('[aria-label="多选曲目"]'), 'permission button leak')
  return 'ok'
}

async function run() {
  window.permissions = ['LIBRARY_READ', 'METADATA_EDIT']
  for (const [name, fn] of [
    ['range', runSelectionRange],
    ['keyboard', runKeyboard],
    ['context', runContextMenu],
    ['permission', runPermission],
  ]) {
    try {
      const result = await fn()
      if (result !== 'ok') throw new Error(result)
    } catch (error) {
      document.body.dataset.result = name + ': ' + error.message
      return
    }
  }
  document.body.dataset.result = 'passed'
}
run().catch(error => { document.body.dataset.result = error.message })
