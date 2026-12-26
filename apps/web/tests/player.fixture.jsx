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

function Probe() {
  player = usePlayer()
  return null
}

const audio = createRef()
const lines = buildLyricsTimeline(parseLyrics('[00:00]first\n[00:04]\n[00:10]second').lines, 20000)
const root = createRoot(document.body)
function render(mounted) {
  flushSync(() => root.render(
    <PlayerProvider userId="test">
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

render(false)
const a = { id: 'a', durationMs: 20000, title: 'A', displayArtist: '', streamUrl: '' }
const b = { ...a, id: 'b' }
flushSync(() => player.playQueue([a, a, b]))
const media = document.querySelector('audio')
flushSync(() => player.seek(15))
const before = plays
flushSync(() => media.dispatchEvent(new Event('ended')))
check(player.currentIndex === 1 && plays === before + 1 && player.currentTime === 0,
  'duplicate did not restart')
flushSync(() => player.seek(8))
flushSync(() => player.removeFromQueue(0))
check(player.currentIndex === 0 && player.currentTime === 8 && plays === before + 1,
  'reindex restarted the track')
flushSync(() => player.next())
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
flushSync(() => other.render(<PlayerProvider userId="test"><Mirror /></PlayerProvider>))
audio.current.currentTime = 12
setTimeout(() => {
  check(document.querySelector('[aria-current]')?.textContent === 'second',
    'late audio did not bind')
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
  check(mirror.currentTrack?.id === 'b' && mirror.queue.length === 2, 'late tab missed queue')
  document.querySelector('#remote-next').click()
}, 500)
