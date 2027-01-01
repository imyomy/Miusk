import { createRef, useEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Lyrics, buildLyricsTimeline, parseLyrics } from '@miusk/lyrics'
import { PlayerProvider, usePlayer } from '../src/features/player/player-context'

// Drive the real provider and DOM events without depending on audio codecs.
let player
let plays = 0
HTMLMediaElement.prototype.play = async () => { plays++ }
HTMLMediaElement.prototype.load = () => {}
Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
  configurable: true,
  get() { return this.__currentTime ?? 0 },
  set(value) { this.__currentTime = Number(value) || 0 },
})
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function Probe() {
  player = usePlayer()
  return null
}

const audio = createRef()
const lines = buildLyricsTimeline(parseLyrics([
  '[00:00]first',
  '[00:04]',
  '[00:10]second',
  '[00:14]<00:14>مرحبا <00:16>بكم<00:18>',
  '[00:14]Welcome',
].join('\n')).lines, 20000)
const root = createRoot(document.body)
function render(mounted) {
  flushSync(() => root.render(
    <PlayerProvider serverUrl="https://music.example" userId="test">
      <Probe />
      <Lyrics lines={lines} audio={audio} />
      {mounted && <audio ref={audio} />}
    </PlayerProvider>,
  ))
}

function check(condition, message) {
  if (!condition) {
    document.body.dataset.result = message
    throw new Error(message)
  }
}

async function main() {
  let command
  window.miuskDesktop = {
    playback: {
      onCommand(listener) {
        command = listener
        return () => { command = null }
      },
      updateState() {},
    },
  }
  render(false)
  const pressM = target => flushSync(() => target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }),
  ))
  pressM(document.body)
  check(!player.muted, 'M without a track muted the player')
  const a = { id: 'a', durationMs: 20000, title: 'A', displayArtist: '', streamUrl: '' }
  const b = { ...a, id: 'b' }
  const media = document.querySelector('audio')
  flushSync(() => player.playTrack(b, [a, b], 1, 6))
  await settle()
  const field = document.body.appendChild(document.createElement('input'))
  pressM(field)
  field.remove()
  check(!player.muted, 'typing M muted the player')
  pressM(document.body)
  check(player.muted, 'M did not mute the loaded track')
  flushSync(() => command('volume-up'))
  check(!player.muted && Math.abs(player.volume - 0.9) < 1e-6, 'volume up did not unmute')
  flushSync(() => {
    for (let i = 0; i < 4; i++) command('volume-up')
  })
  check(player.volume === 1, 'volume exceeded maximum or lost repeated commands')
  flushSync(() => command('toggle-mute'))
  flushSync(() => command('volume-down'))
  check(player.muted && player.volume === 0.95, 'volume down unmuted the player')
  flushSync(() => {
    for (let i = 0; i < 20; i++) command('volume-down')
  })
  check(player.volume === 0, 'volume below minimum')
  flushSync(() => player.setVolume(0.85))
  Object.defineProperty(media, 'readyState', { configurable: true, value: 1 })
  flushSync(() => media.dispatchEvent(new Event('loadedmetadata')))
  check(media.currentTime === 6 && player.currentTime === 6, 'lyric seek lost on load')
  flushSync(() => player.playTrack(b, [a, b], 1, 9))
  check(media.currentTime === 9, 'same-track lyric seek failed')
  flushSync(() => player.playTrack(b, [a, b], 1, 0))
  check(media.currentTime === 0, 'normal selection did not restart')
  Object.defineProperty(media, 'paused', { configurable: true, value: false })
  function advance(seconds) {
    media.currentTime = seconds
    flushSync(() => media.dispatchEvent(new Event('timeupdate')))
  }
  advance(1)
  const started = Date.now()
  advance(11)
  advance(12)
  check(window.playEvents.length === 1, 'duplicate listening event')
  const event = window.playEvents[0]
  check(event.source === 'NATIVE', 'desktop listening event reported as web')
  check(event.expectedUserId === 'test' && event.trackId === 'b' && event.eventId && event.playedAtMs <= started &&
    event.timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone &&
    event.listenedMs === undefined, 'invalid listening event')
  delete media.paused
  delete media.readyState
  flushSync(() => player.playQueue([a, a, b]))
  await settle()
  flushSync(() => player.seek(15))
  const before = plays
  flushSync(() => media.dispatchEvent(new Event('ended')))
  await settle()
  check(player.currentIndex === 1 && plays === before + 1 && player.currentTime === 0,
    'duplicate did not restart')
  flushSync(() => player.seek(8))
  flushSync(() => player.removeFromQueue(0))
  check(player.currentIndex === 0 && player.currentTime === 8 && plays === before + 1,
    'reindex restarted the track')
  flushSync(() => player.next())
  await settle()
  check(player.currentTrack.id === 'b' && plays === before + 2, 'failed to advance')

  render(true)
  let mirror
  function Mirror() {
    mirror = usePlayer()
    useEffect(() => {
      if (mirror.currentTrack?.id !== 'a') return
      check(player.currentIndex === 0 && mirror.currentIndex === 0 && plays === before + 3,
        'remote click failed or played twice')
      document.body.dataset.result = 'passed'
    }, [mirror.currentTrack])
    return <button id="remote-next" onClick={mirror.next}>Next</button>
  }
  const other = createRoot(document.body.appendChild(document.createElement('section')))
  flushSync(() => other.render(<PlayerProvider serverUrl="https://music.example" userId="test"><Mirror /></PlayerProvider>))
  audio.current.currentTime = 12
  setTimeout(() => {
    try {
      check(document.querySelector('[aria-current]')?.textContent === 'second',
        'late audio did not bind')
      const viewport = document.querySelector('.miusk-lc')
      const activeRow = viewport.querySelector('[aria-current]')
      check(Math.abs(activeRow.offsetTop - viewport.scrollTop - viewport.clientHeight * 0.3) <= 1,
        'late audio did not align the current row')
      const seekLyrics = seconds => flushSync(() => {
        audio.current.currentTime = seconds
        audio.current.dispatchEvent(new Event('seeked'))
      })
      seekLyrics(7)
      const gap = document.querySelector('.miusk-lc-break[data-active]')
      check(gap && !document.querySelector('[aria-current]'), 'missing instrumental break')
      const dots = gap.getAnimations({ subtree: true })
      check(dots.length === 3 && dots[1].currentTime === 3000 && dots[1].playState === 'paused',
        'instrumental progress did not follow paused seek')
      seekLyrics(5)
      check(dots[1].currentTime === 1000, 'instrumental rewind drifted')
      seekLyrics(10)
      check(!gap.hasAttribute('data-active') && !gap.getAnimations({ subtree: true }).length,
        'instrumental animations survived the next line')
      seekLyrics(15)
      const current = document.querySelector('.miusk-lc-row[aria-current]')
      const word = current.querySelector('.miusk-lc-word')
      check(getComputedStyle(word).direction === 'rtl' &&
        getComputedStyle(word).backgroundPositionX === '100%' &&
        getComputedStyle(current.querySelector('.miusk-lc-translation')).direction === 'ltr',
        'wrong lyric or translation direction')
      current.click()
      check(audio.current.currentTime === 14, 'wrong seek target after instrumental break')
      check(mirror.currentTrack?.id === 'b' && mirror.queue.length === 2, 'late tab missed queue')
      const waitForMirror = setInterval(() => {
        if (document.body.dataset.result) clearInterval(waitForMirror)
      }, 10)
      document.querySelector('#remote-next').click()
    } catch (error) {
      document.body.dataset.result = error instanceof Error ? error.message : String(error)
      throw error
    }
  }, 500)
}

main().catch(error => {
  document.body.dataset.result = error instanceof Error ? error.message : String(error)
  throw error
})
