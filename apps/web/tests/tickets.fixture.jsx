import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { PlayerProvider, usePlayer } from '../src/features/player/player-context'

const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
let plays = 0
HTMLMediaElement.prototype.play = async () => { plays++ }
HTMLMediaElement.prototype.pause = function () {
  window.__pauses = (window.__pauses ?? 0) + 1
  this.dispatchEvent(new Event('pause'))
}
HTMLMediaElement.prototype.load = () => {}
const mediaSrc = new WeakMap()
const originalGetAttribute = HTMLMediaElement.prototype.getAttribute
const originalSetAttribute = HTMLMediaElement.prototype.setAttribute
const originalRemoveAttribute = HTMLMediaElement.prototype.removeAttribute
HTMLMediaElement.prototype.getAttribute = function (name) {
  if (name === 'src') return mediaSrc.get(this) ?? null
  return originalGetAttribute.call(this, name)
}
HTMLMediaElement.prototype.setAttribute = function (name, value) {
  if (name === 'src') {
    mediaSrc.set(this, String(value))
    return
  }
  return originalSetAttribute.call(this, name, value)
}
HTMLMediaElement.prototype.removeAttribute = function (name) {
  if (name === 'src') {
    mediaSrc.delete(this)
    return
  }
  return originalRemoveAttribute.call(this, name)
}
Object.defineProperty(HTMLMediaElement.prototype, 'src', {
  configurable: true,
  get() { return mediaSrc.get(this) ?? '' },
  set(value) { mediaSrc.set(this, value) },
})

let player
function Probe() {
  player = usePlayer()
  return null
}

function check(condition, message) {
  if (!condition) {
    document.body.dataset.result = message
    throw new Error(message)
  }
}

async function main() {
  window.__tickets = []
  window.__ticketRequests = []
  window.__toasts = []
  window.__pauses = 0
  const metadataWrites = []
  const mediaSession = {
    get metadata() { return metadataWrites.at(-1) ?? null },
    set metadata(value) { metadataWrites.push(value) },
    playbackState: 'none',
    handlers: new Map(),
    setPositionState(state) { this.position = state?.position },
    setActionHandler(action, handler) {
      if (handler) this.handlers.set(action, handler)
      else this.handlers.delete(action)
    },
  }
  window.__mediaSession = mediaSession
  try {
    Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: mediaSession })
  } catch {
    // Keep the browser's native MediaSession when it cannot be replaced.
  }
  const createPlaybackTicket = (trackId) => {
    window.__tickets.push(trackId)
    return new Promise((resolve) => {
      window.__ticketRequests.push({ trackId, resolve })
    })
  }
  const cover = Promise.withResolvers()
  const requests = []
  window.__ticketClient = {
    catalog: {
      getAlbumDetail(id) {
        requests.push('album:' + id)
        return Promise.resolve({ album: { title: 'Unexpected fetch' } })
      },
    },
    media: {
      createPlaybackTicket,
      requestArtwork(id, options) {
        requests.push('cover:' + id + ':' + options.size)
        return cover.promise
      },
    },
  }
  const resolveTicket = (index, expiresAt = Date.now() + 120000) => {
    const request = window.__ticketRequests[index]
    request.resolve({
      trackId: request.trackId,
      url: 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==',
      expiresAt,
    })
  }

  const root = createRoot(document.body)
  flushSync(() => root.render(
    <PlayerProvider serverUrl="https://music.example" userId="u1">
      <Probe />
    </PlayerProvider>,
  ))
  await wait()
  const a = { id: 'a', durationMs: 100000, title: 'A', displayArtist: '', streamUrl: '', artworkId: null }
  const b = { ...a, id: 'b', title: 'B', displayArtist: 'Artist', albumId: 'lp', albumTitle: 'Record', artworkId: 'art' }
  const media = document.querySelector('audio')
  check(media, 'audio element missing')
  Object.defineProperty(media, 'readyState', { configurable: true, value: 1 })

  // Race: a stale ticket must not override a newer track or play twice.
  flushSync(() => player.playTrack(a))
  await wait()
  check(window.__tickets.length === 1 && window.__tickets[0] === 'a', 'missing initial ticket')
  flushSync(() => player.playTrack(b))
  await wait()
  check(window.__tickets.length === 2 && window.__tickets[1] === 'b', 'missing new track ticket')
  // The album is available immediately, before the thumbnail arrives.
  const initial = mediaSession.metadata
  check(initial?.title === 'B' && initial.artist === 'Artist' && initial.album === 'Record', 'missing immediate metadata')
  const writes = metadataWrites.length
  const stop = mediaSession.handlers.get('stop')
  check(requests.join() === 'cover:art:384', 'wrong metadata requests: ' + requests)
  cover.resolve(new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', {
    headers: { 'Content-Type': 'image/svg+xml' },
  }))
  for (let i = 0; i < 100 && !mediaSession.metadata?.artwork.length; i++) await wait(10)
  const image = mediaSession.metadata?.artwork[0]
  check(image?.src.startsWith('blob:') && image.sizes === '384x384', 'missing thumbnail metadata')
  check(mediaSession.metadata?.album === 'Record', 'artwork update dropped album')
  check(metadataWrites.slice(writes).every(value => value?.title === 'B'), 'metadata flashed empty')
  check(stop && mediaSession.handlers.get('stop') === stop, 'enrichment replaced stop handler')

  resolveTicket(1, Date.now() - 1000) // expired immediately for the next step
  await wait()
  check(plays === 1, 'new track did not start once: ' + plays)
  resolveTicket(0)
  await wait()
  check(plays === 1, 'stale ticket started playback again: ' + plays)
  check(player.currentTrack?.id === 'b', 'stale ticket changed current track')

  // Expired source requests a fresh ticket on seek and preserves progress.
  media.currentTime = 20
  flushSync(() => player.seek(42))
  await wait()
  check(window.__tickets.length === 3 && window.__tickets[2] === 'b', 'seek did not renew expired ticket')
  flushSync(() => player.seek(68))
  await wait()
  resolveTicket(2)
  await wait()
  flushSync(() => media.dispatchEvent(new Event('loadedmetadata')))
  check(media.currentTime === 68 && player.currentTime === 68, 'ticket renewal lost seek progress')
  check(plays === 1, 'renewing ticket restarted unexpectedly')

  // A decode error retries one fresh ticket, then stops instead of looping,
  // even after the replacement briefly reaches the playing state.
  flushSync(() => media.dispatchEvent(new Event('error')))
  await wait()
  check(window.__tickets.length === 4, 'audio error did not request replacement ticket')
  resolveTicket(3)
  await wait()
  flushSync(() => media.dispatchEvent(new Event('loadedmetadata')))
  flushSync(() => media.dispatchEvent(new Event('playing')))
  flushSync(() => media.dispatchEvent(new Event('error')))
  await wait()
  check(window.__tickets.length === 4, 'playing reset retry budget and renewed tickets in a loop')
  check(window.__toasts.length === 1, 'repeated audio errors did not toast')

  // Switching tracks while the new ticket is pending detaches the old source
  // and ignores late events from the previous track.
  flushSync(() => player.playTrack(a))
  await wait()
  check(window.__tickets.length === 5 && window.__tickets[4] === 'a', 'missing new track ticket')
  check(media.getAttribute('src') === null, 'old audio source remained attached while waiting')
  check(player.currentTime === 0, 'old time leaked into the new track: ' + player.currentTime)
  media.currentTime = 99
  flushSync(() => media.dispatchEvent(new Event('timeupdate')))
  flushSync(() => media.dispatchEvent(new Event('loadedmetadata')))
  flushSync(() => media.dispatchEvent(new Event('ended')))
  flushSync(() => media.dispatchEvent(new Event('error')))
  await wait()
  check(player.currentTime === 0, 'stale media event changed new track time: ' + player.currentTime)
  check(player.currentTrack?.id === 'a', 'stale media event changed current track')
  check(window.__tickets.length === 5, 'stale error renewed a ticket for the new track')
  check(window.__toasts.length === 1, 'stale error toasted the new track')
  resolveTicket(4)
  await wait()
  check(media.getAttribute('src') === 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==', 'new audio source missing')
  check(plays === 2, 'new track did not start once: ' + plays)
  flushSync(() => media.dispatchEvent(new Event('loadedmetadata')))
  flushSync(() => media.dispatchEvent(new Event('playing')))
  await wait()

  Object.defineProperty(media, 'duration', { configurable: true, value: 100 })
  media.currentTime = 25
  const pausesBeforeStop = window.__pauses
  flushSync(() => mediaSession.handlers.get('stop')())
  check(window.__pauses > pausesBeforeStop && media.currentTime === 0 && mediaSession.position === 0,
    'stop did not pause and reset system position')
  check(!player.isPlaying && player.currentTime === 0, 'stop left stale player state')

  // Unmounting stops audio and clears system media state.
  const pausesBeforeUnmount = window.__pauses
  root.unmount()
  await wait()
  check(window.__pauses > pausesBeforeUnmount, 'unmount did not pause audio')
  check(media.getAttribute('src') === null, 'unmount left audio src attached')
  check(mediaSession.metadata === null && mediaSession.playbackState === 'none', 'unmount left media session metadata')
  check(mediaSession.handlers.size === 0, 'unmount left media session handlers')

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    const value = key ? localStorage.getItem(key) ?? '' : ''
    check(!value.includes('data:audio') && !value.includes('/playback/'), 'ticket persisted')
  }

  // Passive restore keeps the saved track and cursor without requesting a short-lived ticket
  // until the user actively plays or seeks.
  const restoreTickets = []
  window.__ticketClient.media.createPlaybackTicket = async (trackId) => {
    restoreTickets.push(trackId)
    return {
      trackId,
      url: 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==',
      expiresAt: Date.now() + 120000,
    }
  }
  const restoredRoot = createRoot(document.body.appendChild(document.createElement('section')))
  flushSync(() => restoredRoot.render(
    <PlayerProvider serverUrl="https://music.example" userId="u1">
      <Probe />
    </PlayerProvider>,
  ))
  await wait()
  check(player.currentTrack?.id === 'a', 'persisted queue did not restore')
  check(restoreTickets.length === 0, 'passive restore issued a playback ticket eagerly')
  flushSync(() => player.togglePlay())
  await wait()
  check(restoreTickets.length === 1 && restoreTickets[0] === 'a', 'play after passive restore did not issue a ticket')
  restoredRoot.unmount()

  // A session change stops a resumed player immediately.
  window.__ticketClient.media.createPlaybackTicket = async (trackId) => ({
    trackId,
    url: 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==',
    expiresAt: Date.now() + 120000,
  })
  const secondRoot = createRoot(document.body.appendChild(document.createElement('main')))
  flushSync(() => secondRoot.render(
    <PlayerProvider serverUrl="https://music.example" userId="u2">
      <Probe />
    </PlayerProvider>,
  ))
  await wait()
  const secondMedia = document.querySelector('main audio')
  check(secondMedia, 'second audio element missing')
  const playsBeforeStop = plays
  flushSync(() => player.playTrack(a, [a], 0, 35))
  flushSync(() => mediaSession.handlers.get('stop')())
  await wait()
  Object.defineProperty(secondMedia, 'readyState', { configurable: true, value: 1 })
  flushSync(() => secondMedia.dispatchEvent(new Event('loadedmetadata')))
  check(plays === playsBeforeStop && secondMedia.currentTime === 0 && player.currentTime === 0,
    'late ticket resumed playback or restored a seek after stop')
  check(secondMedia.getAttribute('src') === 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==', 'second track did not start')
  const pausesBeforeSession = window.__pauses
  flushSync(() => secondRoot.render(
    <PlayerProvider key="u3" serverUrl="https://music.example" userId="u3">
      <Probe />
    </PlayerProvider>,
  ))
  await wait()
  check(window.__pauses > pausesBeforeSession, 'session change did not pause audio')
  check(secondMedia.getAttribute('src') === null, 'session change left audio src attached')
  check(player.currentTrack === null && player.queue.length === 0, 'session change left player state')
  check(mediaSession.metadata === null && mediaSession.playbackState === 'none', 'session change left media session state')
  check(mediaSession.handlers.size === 0, 'session change left media session handlers')
  secondRoot.unmount()

  document.body.dataset.result = 'passed'
}

main().catch(error => {
  document.body.dataset.result = error instanceof Error ? error.message : String(error)
  throw error
})
