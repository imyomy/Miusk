import { createRef, useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Lyrics, buildLyricsTimeline, parseLyrics } from '@miusk/lyrics'
import { PlayerProvider, usePlayer } from '../src/features/player/player-context'
import { PlaybackProgress } from '../src/features/player/playback-controls'
import { QueueDrawer } from '../src/features/player/queue-drawer'
import { LyricsDrawer } from '../src/features/player/lyrics-drawer'
import { VolumeControl } from '../src/features/player/volume-control'

const wait = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))
const shownSeconds = () => {
  const text = [...document.querySelectorAll('span')].map(node => node.textContent?.trim()).find(value => /^\d+:\d{2}$/.test(value || ''))
  if (!text) return Number.NaN
  const [minutes, seconds] = text.split(':').map(Number)
  return minutes * 60 + seconds
}
const track = (id, title = id, durationMs = 120000) => ({
  id, title, sortTitle: title, displayArtist: 'Artist', displayAlbumArtist: 'Artist',
  relativePath: id + '.flac', directoryPath: '', artworkId: null,
  isLossless: true, codec: 'FLAC', containerFormat: 'FLAC', sampleRate: 48000,
  bitDepth: 16, bitrateKbps: 900, channels: 2, durationMs,
  trackNumber: 1, discNumber: 1, discTotal: 1, libraryId: 'lib', mediaType: 'MUSIC',
  storageType: 'LOCAL', fileSize: 1, fileMtimeMs: 0, mimeType: 'audio/flac',
  streamUrl: '', hasEmbeddedCover: false, hasLyrics: false, metadataSource: 'FILE_TAG',
  writebackStatus: 'SYNCED', createdAt: 0, updatedAt: 0,
})
const a = track('a', 'Alpha', 100000)
const b = track('b', 'Beta', 100000)
const c = track('c', 'Gamma', 100000)

let plays = 0
Object.defineProperty(HTMLMediaElement.prototype, 'error', {
  configurable: true,
  get() { return null },
})
Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
  configurable: true,
  get() { return this.__paused ?? true },
})
Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
  configurable: true,
  get() { return this.__duration ?? 100 },
})
Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
  configurable: true,
  get() { return this.__readyState ?? 4 },
})
Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
  configurable: true,
  get() { return this.__currentTime ?? 0 },
  set(value) { this.__currentTime = Number(value) || 0 },
})
HTMLMediaElement.prototype.play = async function () {
  this.__paused = false
  plays++
  const target = this
  queueMicrotask(() => {
    target.dispatchEvent(new Event('play'))
    target.dispatchEvent(new Event('playing'))
  })
}
HTMLMediaElement.prototype.pause = function () {
  this.__paused = true
  this.dispatchEvent(new Event('pause'))
}
HTMLMediaElement.prototype.load = function () {}
Element.prototype.setPointerCapture = function () {}
Element.prototype.releasePointerCapture = function () {}
window.__plays = () => plays

function check(condition, message) {
  if (!condition) throw new Error(message)
}
const waitUntil = async (fn, message, tries = 80) => {
  for (let i = 0; i < tries; i++) {
    if (fn()) return
    await wait(20)
  }
  throw new Error(message)
}

let player
function Probe() {
  player = usePlayer()
  return null
}

function ClickButton({ id, onClick, children }) {
  return <button id={id} onClick={onClick} type="button">{children}</button>
}

const container = document.body.appendChild(document.createElement('main'))
let root

async function runSpace() {
  root.render(
    <PlayerProvider serverUrl="https://music.example" userId="space">
      <Probe />
      <PlaybackProgress />
      <input id="space-input" defaultValue="x" />
      <button id="space-button" type="button">button</button>
      <button id="start-space" type="button" onClick={() => player.playQueue([a, b])}>start</button>
    </PlayerProvider>,
  )
  await waitUntil(() => player, 'space player missing')
  flushSync(() => player.playQueue([a, b]))
  await waitUntil(() => player.isPlaying, 'space playback did not start')
  const media = document.querySelector('audio')
  check(!media.paused, 'initial playback missing paused=' + media.paused + ' plays=' + plays)
  const before = plays
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await waitUntil(() => !player.isPlaying, 'space pause did not settle')
  check(media.paused && plays === before, 'space did not pause')
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await waitUntil(() => player.isPlaying, 'space resume did not settle')
  check(!media.paused && plays === before + 1, 'space did not play')
  const count = plays
  document.querySelector('#space-input').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  document.querySelector('#space-button').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(plays === count, 'space ignored input/button guard')
  const menu = document.createElement('div')
  menu.setAttribute('data-slot', 'menu-popup')
  menu.setAttribute('data-open', '')
  document.body.appendChild(menu)
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(plays === count, 'space fired over menu')
  menu.setAttribute('data-slot', 'dialog-popup')
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(plays === count, 'space fired over dialog')
  menu.remove()
  const editable = document.createElement('div')
  editable.setAttribute('contenteditable', 'true')
  editable.textContent = 'x'
  document.body.appendChild(editable)
  editable.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(plays === count, 'space fired in contenteditable')
  editable.remove()
  const composing = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
  Object.defineProperty(composing, 'isComposing', { value: true })
  document.body.dispatchEvent(composing)
  await wait()
  check(plays === count, 'space fired during composition')
  const overlay = document.createElement('div')
  overlay.setAttribute('role', 'dialog')
  overlay.style.cssText = 'width:100px;height:100px'
  overlay.textContent = 'dialog'
  document.body.appendChild(overlay)
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(plays === count, 'space fired over role=dialog')
  overlay.setAttribute('role', 'menu')
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(plays === count, 'space fired over role=menu')
  overlay.remove()
  return 'ok'
}

async function runSlider() {
  root.render(
    <PlayerProvider serverUrl="https://music.example" userId="slider">
      <Probe />
      <div style={{ width: '400px' }}>
        <PlaybackProgress />
      </div>
    </PlayerProvider>,
  )
  await waitUntil(() => player, 'slider player missing')
  flushSync(() => player.playQueue([a]))
  await waitUntil(() => player.isPlaying, 'slider playback did not start')
  const media = document.querySelector('audio')
  media.dispatchEvent(new Event('loadedmetadata'))
  media.currentTime = 10
  flushSync(() => media.dispatchEvent(new Event('timeupdate')))
  await waitUntil(() => shownSeconds() === 10, 'slider initial value ' + shownSeconds())
  const thumb = document.querySelector('[data-slot="slider-thumb"]')
  const control = document.querySelector('[data-slot="slider-control"]')
  check(thumb && control, 'slider missing')
  const rect = control.getBoundingClientRect()
  check(rect.width > 0, 'slider has no width')
  const pointer = (type, ratio, buttons) => control.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    buttons,
    clientX: rect.left + rect.width * ratio,
    clientY: rect.top + rect.height / 2,
  }))
  pointer('pointerdown', 0.2, 1)
  await wait()
  pointer('pointermove', 0.6, 1)
  await wait()
  const during = shownSeconds()
  media.currentTime = 25
  flushSync(() => media.dispatchEvent(new Event('timeupdate')))
  await wait()
  const afterProgress = shownSeconds()
  check(Math.abs(during - 60) <= 1, 'slider drag value ' + during)
  check(Math.abs(afterProgress - during) <= 0.5, 'playback progress stole slider ' + during + ' -> ' + afterProgress)
  pointer('pointerup', 0.6, 0)
  await wait(60)
  check(Math.abs(media.currentTime - 60) <= 1, 'seek did not commit final position ' + media.currentTime)
  const committed = shownSeconds()
  check(Math.abs(committed - 60) <= 1, 'slider did not settle at final position ' + committed)

  const dragThroughSwitch = async (queue, switchFn, label) => {
    flushSync(() => player.playQueue(queue, 0))
    await wait(60)
    media.dispatchEvent(new Event('loadedmetadata'))
    media.currentTime = 10
    flushSync(() => media.dispatchEvent(new Event('timeupdate')))
    await wait()
    const freshControl = document.querySelector('[data-slot="slider-control"]')
    const rectNow = freshControl.getBoundingClientRect()
    const send = (type, ratio, buttons) => freshControl.dispatchEvent(new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 2,
      pointerType: 'mouse',
      button: 0,
      buttons,
      clientX: rectNow.left + rectNow.width * ratio,
      clientY: rectNow.top + rectNow.height / 2,
    }))
    send('pointerdown', 0.2, 1)
    await wait()
    send('pointermove', 0.55, 1)
    await wait()
    check(shownSeconds() > 45, label + ' drag preview missing: ' + shownSeconds())
    flushSync(switchFn)
    await wait(60)
    const stable = media.currentTime
    send('pointerup', 0.55, 0)
    await wait(80)
    check(Math.abs(media.currentTime - stable) < 0.5, label + ' old release seeked new track: ' + stable + ' -> ' + media.currentTime)
  }
  await dragThroughSwitch([a, b], () => player.jumpToIndex(1), 'different track')
  await dragThroughSwitch([a, a, b], () => player.jumpToIndex(1), 'same id different queue index')
  return 'ok'
}

async function runCatalog() {
  root.render(
    <PlayerProvider serverUrl="https://music.example" userId="catalog">
      <Probe />
    </PlayerProvider>,
  )
  await wait(50)
  let release
  const gate = new Promise(resolve => { release = resolve })
  const loading = player.playCatalog({
    total: 4,
    start: 0,
    shuffle: false,
    page: async () => {
      await gate
      return [a, b, c, track('d', 'Delta')]
    },
  })
  await wait()
  flushSync(() => player.playQueue([c]))
  await wait()
  check(player.currentTrack?.id === 'c', 'new track missing before late load')
  release()
  await loading
  await wait()
  check(player.currentTrack?.id === 'c' && player.queue.length === 1, 'late catalog response replaced current track')
  return 'ok'
}

async function runQueue() {
  const tracks = Array.from({ length: 60 }, (_, i) =>
    i === 0 ? a : i === 1 ? a : track('q' + i, 'Queue ' + i),
  )
  root.render(
    <div>
      <div style={{ height: '2000px' }} />
      <PlayerProvider serverUrl="https://music.example" userId="queue">
        <Probe />
        <QueueToggle />
      </PlayerProvider>
    </div>,
  )
  function QueueToggle() {
    const [open, setOpen] = useState(true)
    useEffect(() => { window.setQueueOpen = setOpen })
    return <QueueDrawer open={open} onOpenChange={setOpen} />
  }
  await wait(50)
  flushSync(() => player.playQueue(tracks, 0))
  await wait(100)
  check(player.currentIndex === 0 && player.currentTrack?.id === 'a', 'queue start')
  const rows = () => [...document.querySelectorAll('[data-slot="segmented-list-action"]')]
  check(rows().length >= 2, 'queue rows missing')
  check(rows()[0].textContent.includes('Alpha') && rows()[1].textContent.includes('Alpha'), 'duplicate queue rows missing')
  check(rows()[0].getAttribute('aria-current') === 'true' && rows()[1].getAttribute('aria-current') === null, 'duplicate queue active position')
  rows()[1].click()
  await wait(50)
  check(player.currentIndex === 1 && player.currentTrack?.id === 'a', 'duplicate jump used index wrong: ' + player.currentIndex)
  await waitUntil(() => rows()[1].getAttribute('aria-current') === 'true', 'duplicate second row not active')
  check(rows()[1].closest('li').textContent.includes('播放中') || rows()[1].closest('li').textContent.includes('已暂停'), 'duplicate row state')

  const viewport = document.querySelector('[data-slot="drawer-popup"] [data-slot="scroll-area-viewport"]')
  check(viewport, 'queue viewport missing')
  window.scrollTo(0, 300)
  viewport.scrollTop = 360
  viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 1 }))
  viewport.dispatchEvent(new Event('scroll'))
  await wait(50)
  const browsed = viewport.scrollTop
  check(browsed > 100, 'queue did not scroll: ' + browsed)
  flushSync(() => player.jumpToIndex(20))
  await wait(80)
  check(Math.abs(viewport.scrollTop - browsed) <= 2, 'queue browsing was stolen: ' + browsed + ' -> ' + viewport.scrollTop)
  const locate = document.querySelector('button[aria-label="定位当前曲目"]')
  locate.click()
  await wait(300)
  const row20 = rows()[20]
  const vr = viewport.getBoundingClientRect()
  const rr = row20.getBoundingClientRect()
  check(Math.abs((rr.top + rr.height / 2) - (vr.top + vr.height / 2)) <= 4, 'locate did not center current row')
  check(Math.round(window.scrollY) === 300, 'locate scrolled page ' + window.scrollY)

  // Locate is one-shot: manual browsing after locate must survive later track changes.
  viewport.scrollTop = 120
  viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -20 }))
  viewport.dispatchEvent(new Event('scroll'))
  await wait(50)
  const manual = viewport.scrollTop
  flushSync(() => player.jumpToIndex(25))
  await wait(100)
  check(Math.abs(viewport.scrollTop - manual) <= 2, 'locate re-centered after manual scrolling: ' + manual + ' -> ' + viewport.scrollTop)

  // Locate followed by track change without browsing follows the current item again.
  locate.click()
  await wait(300)
  const locatedTop = viewport.scrollTop
  flushSync(() => player.jumpToIndex(45))
  await wait(150)
  const row45 = rows()[45]
  const vrect = viewport.getBoundingClientRect()
  const rrect = row45.getBoundingClientRect()
  check(rrect.top >= vrect.top - 6 && rrect.bottom <= vrect.bottom + 6, 'non-browsing follow did not reveal current row')
  check(viewport.scrollTop > locatedTop, 'non-browsing follow did not scroll')

  return 'ok'
}

async function runQueueOpenFar() {
  const items = Array.from({ length: 60 }, (_, i) => track('far' + i, 'Far ' + i, 100000))
  function QueueAutoOpen() {
    const [open, setOpen] = useState(false)
    useEffect(() => { window.setQueueOpen = setOpen })
    return <QueueDrawer open={open} onOpenChange={setOpen} />
  }
  root.render(
    <div>
      <div style={{ height: '2000px' }} />
      <PlayerProvider serverUrl="https://music.example" userId="queue-open-far">
        <Probe />
        <QueueAutoOpen />
      </PlayerProvider>
    </div>,
  )
  await wait(50)
  flushSync(() => player.playQueue(items, 40))
  await wait(80)
  window.setQueueOpen(true)
  await wait(100)
  await waitUntil(() => {
    const viewport = document.querySelector('[data-slot="drawer-popup"] [data-slot="scroll-area-viewport"]')
    const row = document.querySelector('[data-slot="drawer-popup"] [data-slot="segmented-list-action"][aria-current="true"]')
    if (!(viewport instanceof HTMLElement) || !(row instanceof HTMLElement)) return false
    const vr = viewport.getBoundingClientRect()
    const rr = row.getBoundingClientRect()
    return row.textContent.includes('Far 40') && rr.top >= vr.top - 2 && rr.bottom <= vr.bottom + 2
  }, 'initially opened queue did not reveal far current item')
  const viewport = document.querySelector('[data-slot="drawer-popup"] [data-slot="scroll-area-viewport"]')
  check(viewport instanceof HTMLElement && viewport.scrollTop > 0, 'initially opened queue did not scroll to current item')
  return 'ok'
}

async function runQueueCrossPage() {
  const items = Array.from({ length: 120 }, (_, i) => track('cp' + i, 'Page ' + i, 100000))
  root.render(
    <div>
      <div style={{ height: '2000px' }} />
      <PlayerProvider serverUrl="https://music.example" userId="queue-cross-page">
        <Probe />
        <QueueCrossToggle />
      </PlayerProvider>
    </div>,
  )
  function QueueCrossToggle() {
    const [open, setOpen] = useState(true)
    useEffect(() => { window.setQueueOpen = setOpen })
    return <QueueDrawer open={open} onOpenChange={setOpen} />
  }
  await wait(50)
  flushSync(() => player.playQueue(items, 48))
  await wait(100)
  const currentVisible = () => {
    const viewport = document.querySelector('[data-slot="drawer-popup"] [data-slot="scroll-area-viewport"]')
    const row = document.querySelector('[data-slot="drawer-popup"] [data-slot="segmented-list-action"][aria-current="true"]')
    if (!(viewport instanceof HTMLElement) || !(row instanceof HTMLElement)) return false
    const vr = viewport.getBoundingClientRect()
    const rr = row.getBoundingClientRect()
    return rr.top >= vr.top - 2 && rr.bottom <= vr.bottom + 2
  }
  await waitUntil(() => currentVisible(), 'queue did not reveal initial current item')
  const media = document.querySelector('audio')
  flushSync(() => media.dispatchEvent(new Event('ended')))
  await wait(120)
  flushSync(() => media.dispatchEvent(new Event('ended')))
  await wait(150)
  check(player.currentIndex === 50, 'auto advance did not reach next page: ' + player.currentIndex)
  const drawer = document.querySelector('[data-slot="drawer-popup"]')
  check(drawer.textContent.includes('第 2 / 3 页'), 'auto advance did not switch queue page: ' + drawer.textContent.slice(0, 80))
  await waitUntil(() => currentVisible(), 'auto page follow did not reveal current item')
  check(document.querySelector('[data-slot="drawer-popup"] [aria-current="true"]').textContent.includes('Page 50'), 'auto page follow current item wrong')

  // Manual page selection is not pulled back by an automatic advance.
  const nextPage = document.querySelector('[data-slot="drawer-popup"] button[aria-label="下一页"]')
  nextPage.click()
  await wait(100)
  check(drawer.textContent.includes('第 3 / 3 页'), 'manual page change failed')
  flushSync(() => media.dispatchEvent(new Event('ended')))
  await wait(150)
  check(player.currentIndex === 51, 'auto advance after manual page failed')
  check(drawer.textContent.includes('第 3 / 3 页'), 'manual page was pulled back: ' + drawer.textContent.slice(0, 80))
  check(!document.querySelector('[data-slot="drawer-popup"] [aria-current="true"]'), 'current row appeared on manual page')

  // Locate still returns to the current item after a manual page selection.
  document.querySelector('button[aria-label="定位当前曲目"]').click()
  await wait(300)
  check(drawer.textContent.includes('第 2 / 3 页'), 'locate did not return to current page')
  await waitUntil(() => currentVisible(), 'locate after manual page did not reveal current item')
  check(document.querySelector('[data-slot="drawer-popup"] [aria-current="true"]').textContent.includes('Page 51'), 'locate current item wrong')
  return 'ok'
}

async function runLyrics() {
  const audioRef = createRef()
  const linesA = buildLyricsTimeline(parseLyrics(
    Array.from({ length: 60 }, (_, i) => `[00:${String(i).padStart(2, '0')}.00]line ${i}`).join('\n'),
  ).lines, 60000)
  const linesB = buildLyricsTimeline(parseLyrics(
    Array.from({ length: 60 }, (_, i) => `[00:${String(i).padStart(2, '0')}.00]other ${i}`).join('\n'),
  ).lines, 60000)
  let setVersion
  function LyricsHarness() {
    const [version, update] = useState(0)
    setVersion = update
    return (
      <div>
        <audio ref={audioRef} style={{ display: 'none' }} />
        <div style={{ height: '240px', display: 'flex', flexDirection: 'column' }}>
          <Lyrics
            ref={window.lyricsRef}
            lines={version === 0 ? linesA : linesB}
            audio={audioRef}
          />
        </div>
        <div style={{ height: '2000px' }} />
      </div>
    )
  }
  window.lyricsRef = createRef()
  root.render(<LyricsHarness />)
  await wait(50)
  window.scrollTo(0, 300)
  const media = audioRef.current
  check(media, 'lyrics audio missing')
  media.currentTime = 10
  flushSync(() => media.dispatchEvent(new Event('timeupdate')))
  await wait(50)
  const viewport = document.querySelector('.miusk-lc')
  check(viewport, 'lyrics viewport missing')
  viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -100 }))
  viewport.scrollTop = 400
  viewport.dispatchEvent(new Event('scroll'))
  await wait(30)
  check(Math.abs(viewport.scrollTop - 400) <= 2, 'lyrics browse scroll failed: ' + viewport.scrollTop)
  media.currentTime = 45
  flushSync(() => media.dispatchEvent(new Event('timeupdate')))
  await wait(80)
  check(Math.abs(viewport.scrollTop - 400) <= 2, 'lyrics progress stole position: ' + viewport.scrollTop)
  flushSync(() => setVersion(1))
  await wait(80)
  check(Math.abs(viewport.scrollTop - 400) <= 2, 'lyrics auto switch stole position: ' + viewport.scrollTop)
  check(document.querySelector('.miusk-lc-row')?.textContent === 'other 0', 'lyrics did not switch')
  window.lyricsRef.current.scrollToCurrent()
  await wait(80)
  const current = viewport.querySelector('[aria-current]')
  check(current?.textContent === 'other 45', 'lyrics current line wrong: ' + current?.textContent)
  const expected = current.offsetTop - viewport.clientHeight * 0.3
  check(Math.abs(viewport.scrollTop - expected) <= 2, 'locate did not scroll lyrics: ' + viewport.scrollTop + ' vs ' + expected)
  check(Math.round(window.scrollY) === 300, 'lyrics locate scrolled page ' + window.scrollY)
  return 'ok'
}

async function runLyricsSlow() {
  let resolveGate
  const gate = new Promise(resolve => { resolveGate = resolve })
  window.lyricsRequests = []
  const makeLyrics = (id, label) => ({
    lyrics: [{
      id: 'ly-' + id,
      trackId: id,
      lang: 'und',
      format: 'LRC',
      isSynced: true,
      content: Array.from({ length: 60 }, (_, i) => `[00:${String(i).padStart(2, '0')}.00]${label} ${i}`).join('\n'),
      sourceType: 'SIDECAR',
      isPrimary: true,
      updatedAt: 0,
    }],
  })
  window.getLyricsHandler = async (data) => {
    window.lyricsRequests.push(data.id)
    if (data.id === 'b') await gate
    return { ok: true, data: makeLyrics(data.id, data.id === 'a' ? 'alpha' : 'beta') }
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  root.render(
    <QueryClientProvider client={client}>
      <PlayerProvider serverUrl="https://music.example" userId="lyrics-slow">
        <Probe />
        <LyricsDrawer open fullscreen={false} onOpenChange={() => {}} />
      </PlayerProvider>
    </QueryClientProvider>,
  )
  await wait(50)
  flushSync(() => player.playQueue([a]))
  await wait(100)
  await waitUntil(() => document.querySelector('.miusk-lc-row')?.textContent?.includes('alpha 0'), 'slow lyrics A missing')
  const viewport = document.querySelector('.miusk-lc')
  viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -80 }))
  viewport.scrollTop = 300
  viewport.dispatchEvent(new Event('scroll'))
  await wait(30)
  check(Math.abs(viewport.scrollTop - 300) <= 2, 'slow lyrics initial scroll failed: ' + viewport.scrollTop)
  const media = document.querySelector('audio')
  const beforeSwitch = media.currentTime
  flushSync(() => player.playQueue([b]))
  await waitUntil(() => window.lyricsRequests.includes('b'), 'lyrics B request missing')
  await wait(50)
  check(document.querySelector('[aria-busy="true"]'), 'stale lyrics not marked busy')
  const oldLyrics = document.querySelector('.miusk-lc')
  const hiddenHost = oldLyrics?.closest('[inert]')
  check(hiddenHost && hiddenHost.getAttribute('aria-hidden') === 'true', 'stale lyrics not inert')
  check(getComputedStyle(hiddenHost).pointerEvents === 'none', 'stale lyrics accepts pointer input')
  const oldRow = oldLyrics.querySelectorAll('.miusk-lc-row')[10]
  const rowRect = oldRow.getBoundingClientRect()
  const hit = document.elementFromPoint(rowRect.left + rowRect.width / 2, rowRect.top + rowRect.height / 2)
  check(!hit || !oldRow.contains(hit), 'stale lyric row is clickable through loading overlay')
  check(Math.abs(media.currentTime - beforeSwitch) < 0.5, 'stale lyrics changed audio time')
  resolveGate()
  await waitUntil(() => document.querySelector('.miusk-lc-row')?.textContent?.includes('beta 0'), 'new lyrics did not load')
  await wait(60)
  const currentViewport = document.querySelector('.miusk-lc')
  check(!currentViewport.closest('[inert]'), 'new lyrics remain inert')
  check(Math.abs(currentViewport.scrollTop - 300) <= 2, 'slow lyrics lost reading position: ' + currentViewport.scrollTop)
  const newRow = currentViewport.querySelectorAll('.miusk-lc-row')[20]
  newRow.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await wait(40)
  check(Math.abs(media.currentTime - 20) <= 1, 'new lyric click did not seek: ' + media.currentTime)
  return 'ok'
}

async function runVolume() {
  window.localStorage.removeItem('miusk.player.volume')
  window.localStorage.removeItem('miusk.player.muted')
  root.render(
    <PlayerProvider serverUrl="https://music.example" userId="volume">
      <Probe />
      <div style={{ position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)' }}>
        <VolumeControl />
      </div>
    </PlayerProvider>,
  )
  await wait(50)
  flushSync(() => player.playQueue([a, b]))
  await wait(50)
  const media = document.querySelector('audio')
  check(media && !media.paused, 'volume initial playback missing')

  const trigger = document.querySelector('button[aria-label^="音量（"]')
  check(trigger, 'volume trigger missing')
  trigger.click()
  await waitUntil(() => document.querySelector('[data-slot="popover-popup"][data-open]'), 'volume popover did not open')
  await wait(50)
  const popup = document.querySelector('[data-slot="popover-popup"][data-open]')
  const triggerRect = trigger.getBoundingClientRect()
  const popupRect = popup.getBoundingClientRect()
  check(popupRect.bottom <= triggerRect.top + 1, 'volume popover not above trigger: popupBottom=' + popupRect.bottom + ' triggerTop=' + triggerRect.top)

  const percentText = () => [...popup.querySelectorAll('span')].map(el => el.textContent?.trim()).find(v => /^\d+%$/.test(v || ''))
  check(percentText() === '85%', 'volume initial percent mismatch: ' + percentText())

  const beforeSpacePlays = plays
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
  await wait()
  check(!media.paused && plays === beforeSpacePlays, 'space toggled playback while volume popover open')

  const control = popup.querySelector('[data-slot="slider-control"]')
  check(control, 'volume slider control missing')
  const rect = control.getBoundingClientRect()
  check(rect.height > 0, 'volume slider has no height')
  const dragTo = async (ratioFromTop) => {
    const send = (type, buttons) => control.dispatchEvent(new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 3,
      pointerType: 'mouse',
      button: 0,
      buttons,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height * ratioFromTop,
    }))
    send('pointerdown', 1)
    await wait()
    send('pointermove', 1)
    await wait()
    send('pointerup', 0)
    await wait(50)
  }

  await dragTo(0.6)
  const draggedVol = player.volume
  check(draggedVol > 0.2 && draggedVol < 0.6, 'volume drag value out of range: ' + draggedVol)
  check(Math.abs(media.volume - draggedVol) < 0.001, 'audio.volume not synced: ' + media.volume + ' vs ' + draggedVol)
  check(percentText() === Math.round(draggedVol * 100) + '%', 'volume percent not synced: ' + percentText() + ' vs ' + draggedVol)
  check(window.localStorage.getItem('miusk.player.volume') === String(draggedVol), 'volume not persisted to localStorage')

  const muteBtn = popup.querySelector('button[aria-label="静音"]')
  check(muteBtn, 'mute button missing')
  muteBtn.click()
  await wait(50)
  check(player.muted && media.muted, 'mute did not activate')
  check(percentText() === '0%', 'muted percent not 0%: ' + percentText())
  check(window.localStorage.getItem('miusk.player.muted') === '1', 'muted state not persisted')
  const unmuteBtn = popup.querySelector('button[aria-label="取消静音"]')
  check(unmuteBtn && unmuteBtn.getAttribute('aria-pressed') === 'true', 'unmute button state missing')

  unmuteBtn.click()
  await wait(50)
  check(!player.muted && !media.muted, 'unmute did not restore')
  check(Math.abs(player.volume - draggedVol) < 0.001, 'unmute did not restore previous volume: ' + player.volume + ' vs ' + draggedVol)
  check(percentText() === Math.round(draggedVol * 100) + '%', 'unmuted percent not restored: ' + percentText())
  check(window.localStorage.getItem('miusk.player.muted') === '0', 'unmuted state not persisted')

  popup.querySelector('button[aria-label="静音"]').click()
  await wait(50)
  check(player.muted && media.muted, 're-mute failed')
  await dragTo(0.25)
  check(!player.muted && !media.muted, 'dragging slider above 0 while muted did not unmute')
  check(player.volume > 0.5, 'volume after unmute drag too low: ' + player.volume)
  check(Math.abs(media.volume - player.volume) < 0.001, 'audio.volume not synced after unmute drag')
  check(percentText() === Math.round(player.volume * 100) + '%', 'percent not synced after unmute drag: ' + percentText())
  check(window.localStorage.getItem('miusk.player.muted') === '0', 'unmuted state after drag not persisted')
  check(window.localStorage.getItem('miusk.player.volume') === String(player.volume), 'volume after unmute drag not persisted')

  return 'ok'
}

async function run() {
  for (const [name, fn] of [
    ['space', runSpace],
    ['slider', runSlider],
    ['volume', runVolume],
    ['catalog', runCatalog],
    ['queue', runQueue],
    ['queue-open-far', runQueueOpenFar],
    ['queue-cross-page', runQueueCrossPage],
    ['lyrics', runLyrics],
    ['lyrics-slow', runLyricsSlow],
  ]) {
    try {
      player = undefined
      root = createRoot(container)
      const result = await fn()
      if (result !== 'ok') throw new Error(result)
      root.unmount()
      await wait(20)
    } catch (error) {
      document.body.dataset.result = name + ': ' + error.message
      return
    }
  }
  document.body.dataset.result = 'passed'
}
run().catch(error => { document.body.dataset.result = error.message })
