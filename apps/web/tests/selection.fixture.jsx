import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TrackTable } from '../src/features/music/track-table'
import { BatchMatchDialog } from '../src/features/music/batch-match-dialog'
import { useTrackSelection } from '../src/features/music/track-actions'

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
const tracks = [track('t1', 'One'), track('t2', 'Two')]
const root = createRoot(document.body.appendChild(document.createElement('main')))
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
const skipped = { ok: true, data: { status: 'SKIPPED', revision: 1, previewId: null, candidate: null, before: {}, changes: {}, lyrics: null } }

window.created = []
window.pages = []
window.previews = []
window.applies = []
window.createHandler = undefined
window.pageHandler = undefined
window.previewHandler = undefined
window.applyHandler = undefined
window.createGate = undefined
window.pageGate = undefined

function reset() {
  window.created = []
  window.pages = []
  window.previews = []
  window.applies = []
  window.createHandler = undefined
  window.pageHandler = undefined
  window.previewHandler = undefined
  window.applyHandler = undefined
  window.createGate = undefined
  window.pageGate = undefined
    window.filteredTotal = 2
}

window.TrackTagDialog = function TrackTagDialog({ track, selection, onClose }) {
  return (
    <div data-tag-dialog={track?.id}>
      {selection?.map(t => t.id).join(',')}
      <button id="close-tag" onClick={onClose}>close</button>
    </div>
  )
}

function SelectionHarness() {
  const selection = useTrackSelection('scope')
  const [, setTick] = useState(0)
  return (
    <div>
      <button id="manual" onClick={() => selection.select([tracks[0], tracks[1]])}>manual</button>
      <button id="filtered" onClick={() => selection.selectFiltered({ q: 'x' }, window.filteredTotal ?? 2)}>filtered</button>
      <button id="filtered-b" onClick={() => selection.selectFiltered({ q: 'y' }, window.filteredTotal ?? 2)}>filtered-b</button>
      <button id="rerender" onClick={() => setTick((value) => value + 1)}>rerender</button>
      <button id="clear" onClick={() => selection.clear()}>clear</button>
      <TrackTable
        selection={selection}
        tracks={tracks}
        onInspectTrack={() => {}}
        onAddToPlaylist={() => {}}
      />
    </div>
  )
}

function DirectSelectionHarness() {
  const [state, setState] = useState({
    filters: { q: 'x' },
    excludedIds: ['t1'],
    total: 3,
  })
  window.setDirectSelection = (excludedIds) => setState((previous) => ({ ...previous, excludedIds }))
  const selection = {
    active: true,
    kind: 'filtered',
    tracks: null,
    filters: state.filters,
    excludedIds: state.excludedIds,
    total: state.total,
    count: Math.max(0, state.total - state.excludedIds.length),
    select() {},
    selectFiltered() {},
    selectAllFiltered() {},
    toggle() {},
    togglePage() {},
    isSelected: (id) => !state.excludedIds.includes(id),
    clear() {},
  }
  return (
    <TrackTable
      selection={selection}
      tracks={tracks}
      onInspectTrack={() => {}}
      onAddToPlaylist={() => {}}
    />
  )
}

const button = label => [...document.querySelectorAll('button')].find(el => el.textContent?.trim() === label)
async function click(label) {
  const target = button(label)
  if (!target || target.disabled) throw new Error('Unavailable button: ' + label)
  target.click()
  await wait()
}
async function until(check, message, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (check()) return
    await wait(20)
  }
  throw new Error(message)
}

function renderDialog(source, key) {
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <BatchMatchDialog key={key} kind="tags" source={source} close={() => {}} />
    </QueryClientProvider>,
  )
}

async function waitForDialog() {
  await until(() => {
    const start = button('开始匹配')
    return start && !start.disabled
  }, 'start button missing or disabled')
}

async function runTrackTable() {
  reset()
  root.render(<SelectionHarness />)
  await wait(50)
  await click('manual')
  await click('编辑标签')
  await until(() => document.querySelector('[data-tag-dialog]'), 'manual tag dialog did not open')
  if (document.querySelector('[data-tag-dialog]').getAttribute('data-tag-dialog') !== 't1')
    return 'manual tag track'
  if (!document.querySelector('[data-tag-dialog]').textContent.includes('t1,t2'))
    return 'manual tag selection'
  document.querySelector('#close-tag').click()
  await until(() => !document.querySelector('[data-tag-dialog]'), 'tag dialog did not close')

  reset()
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-ok', total: 2 } })
  window.pageHandler = data => ({ ok: true, data: { items: data.offset ? [] : tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null } })
  await click('filtered')
  await click('编辑标签')
  await until(() => document.querySelector('[data-tag-dialog]'), 'filtered tag dialog did not open')
  if (document.querySelector('[data-tag-dialog]').getAttribute('data-tag-dialog') !== 't1')
    return 'filtered resolved track'
  document.querySelector('#close-tag').click()
  await until(() => !document.querySelector('[data-tag-dialog]'), 'filtered tag dialog did not close')

  reset()
  const gate = deferred()
  window.createGate = gate.promise
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-stale', total: 2 } })
  window.pageHandler = () => ({ ok: true, data: { items: tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null } })
  await click('filtered')
  await click('编辑标签')
  await until(() => window.created.length === 1, 'create did not start')
  await click('clear')
  gate.resolve()
  await wait(60)
  if (document.querySelector('[data-tag-dialog]')) return 'cancelled edit opened'
  if (window.pages.length) return 'cancelled edit fetched page'

  reset()
  const unmountGate = deferred()
  window.createGate = unmountGate.promise
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-unmount', total: 2 } })
  window.pageHandler = () => ({ ok: true, data: { items: tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null } })
  await click('filtered')
  await click('编辑标签')
  await until(() => window.created.length === 1, 'create did not start before unmount')
  root.render(null)
  await wait(20)
  unmountGate.resolve()
  await wait(60)
  if (window.pages.length) return 'unmounted edit fetched page'
  return 'ok'
}

async function runSelectionIdentity() {
  reset()
  root.render(<SelectionHarness />)
  await wait(50)
  const filterGate = deferred()
  window.createGate = filterGate.promise
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-old-filter', total: 2 } })
  window.pageHandler = () => ({
    ok: true,
    data: { items: tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null },
  })
  await click('filtered')
  await click('编辑标签')
  await until(() => window.created.length === 1, 'filtered edit create did not start')
  await click('filtered-b')
  filterGate.resolve()
  await wait(60)
  if (document.querySelector('[data-tag-dialog]')) return 'stale filter edit opened'
  if (window.pages.length) return 'stale filter edit fetched page'

  reset()
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-rerender', total: 2 } })
  window.pageHandler = () => ({
    ok: true,
    data: { items: tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null },
  })
  await click('filtered')
  await click('编辑标签')
  await until(() => document.querySelector('[data-tag-dialog]'), 'filtered tag dialog did not open')
  document.querySelector('#rerender').click()
  await wait(40)
  if (!document.querySelector('[data-tag-dialog]')) return 'rerender closed tag dialog'
  document.querySelector('#close-tag').click()
  await until(() => !document.querySelector('[data-tag-dialog]'), 'tag dialog did not close')

  reset()
  root.render(<DirectSelectionHarness />)
  await wait(50)
  const exclusionGate = deferred()
  window.createGate = exclusionGate.promise
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-old-exclusion', total: 2 } })
  window.pageHandler = () => ({
    ok: true,
    data: { items: tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null },
  })
  await click('编辑标签')
  await until(() => window.created.length === 1, 'exclusion edit create did not start')
  window.setDirectSelection(['t2'])
  await wait(40)
  exclusionGate.resolve()
  await wait(60)
  if (document.querySelector('[data-tag-dialog]')) return 'stale exclusion edit opened'
  if (window.pages.length) return 'stale exclusion edit fetched page'
  root.render(null)
  return 'ok'
}

async function runRetryBlocked() {
  reset()
  let attempts = 0
  window.createHandler = () => {
    attempts++
    if (attempts === 1) return { ok: false, error: { code: 'PROVIDER_FAILED', message: 'offline' } }
    return { ok: true, data: { selectionId: 'sel-retry-ok', total: 2 } }
  }
  window.pageHandler = () => ({
    ok: true,
    data: { items: tracks.map(t => ({ track: t, revision: 0 })), total: 2, offset: 0, nextOffset: null },
  })
  renderDialog({ kind: 'selection', filters: {}, excludeIds: [], total: 2 }, 'retry-blocked')
  await waitForDialog()
  await click('开始匹配')
  await until(() => button('重试'), 'start retry missing')
  const errorBefore = document.querySelector('[data-slot="alert"]')?.textContent?.trim() ?? ''
  if (!errorBefore) return 'start error missing before skip'
  await click('全部跳过')
  const blocked = button('重试')
  if (!blocked) return 'retry disappeared while fields skipped'
  if (!blocked.disabled) return 'retry enabled with no fields selected'
  blocked.click()
  await wait(40)
  if (window.created.length !== 1) return 'disabled retry created selection'
  const errorAfter = document.querySelector('[data-slot="alert"]')?.textContent?.trim() ?? ''
  if (!errorAfter) return 'error disappeared after blocked retry'
  if (errorAfter !== errorBefore) return 'error changed after blocked retry'
  await click('全部补空')
  const restored = button('重试')
  if (!restored || restored.disabled) return 'retry still disabled after fields restored'
  await click('重试')
  await until(
    () => window.created.length === 2 && window.previews.includes('t1') && window.previews.includes('t2'),
    'restored retry did not match tracks',
  )
  root.render(null)
  return 'ok'
}

async function runChangedTotal() {
  reset()
  window.createHandler = () => ({ ok: true, data: { selectionId: 'sel-big', total: 5 } })
  renderDialog({ kind: 'selection', filters: {}, excludeIds: [], total: 3 }, 'changed')
  await waitForDialog()
  await click('开始匹配')
  await until(() => document.body.innerText.includes('请刷新列表后重新全选'), 'changed total message missing')
  if (window.previews.length) return 'changed total dispatched preview'
  const start = button('开始匹配')
  if (!start?.disabled) return 'changed total start not blocked'
  return 'ok'
}

async function runRetryAndExpired() {
  reset()
  let offset2Calls = 0
  window.createHandler = () => ({ ok: true, data: { selectionId: 's-retry', total: 4 } })
  window.pageHandler = data => {
    if (data.offset === 0)
      return { ok: true, data: { items: [{ track: track('t1'), revision: 0 }, { track: track('t2'), revision: 0 }], total: 4, offset: 0, nextOffset: 2 } }
    offset2Calls++
    if (offset2Calls === 1) return { ok: false, error: { code: 'PROVIDER_FAILED', message: 'offline' } }
    return { ok: true, data: { items: [{ track: track('t3'), revision: 0 }, { track: track('t4'), revision: 0 }], total: 4, offset: 2, nextOffset: null } }
  }
  renderDialog({ kind: 'selection', filters: {}, excludeIds: [], total: 4 }, 'retry')
  await waitForDialog()
  await click('开始匹配')
  await until(() => button('匹配下一批'), 'next batch missing')
  await click('匹配下一批')
  await until(() => button('重试加载本批'), 'retry page button missing')
  if (window.created.length !== 1) return 'retry rebuilt snapshot'
  await click('重试加载本批')
  await until(() => window.previews.includes('t3') && window.previews.includes('t4'), 'retry did not load same page')
  if (window.created.length !== 1) return 'retry rebuilt snapshot after retry'
  if (window.pages.map(p => p.selectionId + ':' + p.offset).join() !== 's-retry:0,s-retry:2,s-retry:2')
    return 'retry page target ' + JSON.stringify(window.pages)

  reset()
  window.createHandler = () => ({ ok: true, data: { selectionId: 's-' + window.created.length, total: 2 } })
  window.pageHandler = data => {
    if (window.created.length === 1) {
      if (data.offset === 0)
        return { ok: true, data: { items: [{ track: track('e1'), revision: 0 }], total: 2, offset: 0, nextOffset: 1 } }
      return { ok: false, error: { code: 'TRACK_SELECTION_EXPIRED', message: 'expired' } }
    }
    return { ok: true, data: { items: [{ track: track('e2'), revision: 0 }], total: 2, offset: 0, nextOffset: null } }
  }
  renderDialog({ kind: 'selection', filters: {}, excludeIds: [], total: 2 }, 'expired')
  await waitForDialog()
  await click('开始匹配')
  await until(() => button('匹配下一批'), 'expired next batch missing')
  await click('匹配下一批')
  await until(() => button('重新开始') && document.body.innerText.includes('所选曲目已失效'), 'expired restart missing')
  await click('重新开始')
  await until(() => window.created.length === 2 && window.previews.includes('e2'), 'restart did not create new snapshot')
  if (window.created.length !== 2) return 'expired restart count'
  return 'ok'
}

async function runStopAndUnmount() {
  reset()
  window.createHandler = () => ({ ok: true, data: { selectionId: 's-stop', total: 4 } })
  window.pageHandler = () => ({ ok: true, data: { items: [1, 2, 3, 4].map(n => ({ track: track('s' + n), revision: 0 })), total: 4, offset: 0, nextOffset: 4 } })
  const pending = []
  window.previewHandler = data => {
    const d = deferred()
    pending.push({ id: data.id, resolve: d.resolve })
    return d.promise
  }
  renderDialog({ kind: 'selection', filters: {}, excludeIds: [], total: 4 }, 'stop')
  await waitForDialog()
  await click('开始匹配')
  await until(() => pending.length === 2, 'preview did not start')
  await click('停止匹配')
  for (const item of pending) item.resolve(skipped)
  await until(() => button('继续匹配 2 首'), 'unprocessed continue missing')
  if (button('匹配下一批')) return 'stop allowed next batch'
  if (window.previews.length !== 2) return 'stop dispatched more ' + window.previews.join()

  reset()
  window.createHandler = () => ({ ok: true, data: { selectionId: 's-unmount', total: 2 } })
  window.pageHandler = data => {
    if (data.offset === 0)
      return { ok: true, data: { items: [{ track: track('u1'), revision: 0 }], total: 2, offset: 0, nextOffset: 1 } }
    return window.pageGate
  }
  window.previewHandler = () => skipped
  renderDialog({ kind: 'selection', filters: {}, excludeIds: [], total: 2 }, 'unmount-page')
  await waitForDialog()
  await click('开始匹配')
  await until(() => button('匹配下一批'), 'unmount next missing')
  const pageGate = deferred()
  window.pageGate = pageGate.promise
  await click('匹配下一批')
  await until(() => window.pages.filter(p => p.offset === 1).length === 1, 'page request missing')
  root.render(null)
  await wait(20)
  pageGate.resolve({ ok: true, data: { items: [{ track: track('u2'), revision: 0 }], total: 2, offset: 1, nextOffset: null } })
  await wait(80)
  if (window.previews.includes('u2')) return 'unmounted page dispatched preview'
  return 'ok'
}

async function runSaveStopDuringLookup() {
  reset()
  let previewCalls = 0
  const lookupGate = deferred()
  const ready = {
    ok: true,
    data: {
      status: 'READY', revision: 1, previewId: 'plan-1', candidate: { title: 'One' },
      before: { comment: '' }, changes: { comment: 'x' }, lyrics: null,
    },
  }
  window.previewHandler = () => {
    previewCalls++
    if (previewCalls === 1) return ready
    return lookupGate.promise
  }
  window.applyHandler = () => ({ ok: false, error: { code: 'SCRAPE_EXPIRED', message: 'expired' } })
  renderDialog({ kind: 'tracks', tracks: [tracks[0]] }, 'save-stop')
  await waitForDialog()
  await click('开始匹配')
  await until(() => button('保存到曲库（1）'), 'save button missing')
  await click('保存到曲库（1）')
  await until(() => previewCalls === 2 && button('停止保存'), 'lookup did not start')
  await click('停止保存')
  lookupGate.resolve(ready)
  await until(() => button('保存到曲库（1）') && !button('停止保存'), 'pending row was not preserved')
  if (window.applies.length !== 1) return 'aborted lookup committed again: ' + window.applies.length
  return 'ok'
}

async function run() {
  for (const [name, fn] of [
    ['table', runTrackTable],
    ['selection-identity', runSelectionIdentity],
    ['retry-blocked', runRetryBlocked],
    ['changed', runChangedTotal],
    ['retry-expired', runRetryAndExpired],
    ['stop-unmount', runStopAndUnmount],
    ['save-stop', runSaveStopDuringLookup],
  ]) {
    const result = await fn()
    if (result !== 'ok') throw new Error(name + ': ' + result)
  }
  document.body.dataset.result = 'passed'
}
run().catch(error => { document.body.dataset.result = error.message })
