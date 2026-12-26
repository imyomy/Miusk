import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlayerContextValue } from './player-context'
import type { createPlaybackWriter } from './playback-writer'

type Writer = ReturnType<typeof createPlaybackWriter>
type Status = Pick<PlayerContextValue,
  'currentIndex' | 'currentTime' | 'duration' | 'isLoading' | 'isPlaying' |
  'volume' | 'muted' | 'playMode'>
type Snapshot = Status & Pick<PlayerContextValue, 'queue'>
type Command = 'next' | 'prev' | 'togglePlay' | 'seek' | 'jumpToIndex' |
  'removeFromQueue' | 'enqueueNext' | 'appendToQueue' | 'clearQueue' |
  'cyclePlayMode' | 'setPlayMode' | 'toggleMute' | 'setVolume'
type Message =
  | { type: 'request' }
  | { type: 'release'; owner: string }
  | { type: 'status'; owner: string; status: Status; queue?: Snapshot['queue'] }
  | { type: 'command'; owner: string; action: Command; args: unknown[] }

// Only the writer runs a media stream. Other tabs send transport commands back
// to it. A new playQueue is a local gesture and transfers ownership instead.
export function usePlaybackTabs(
  writer: Writer,
  player: PlayerContextValue,
  follow: (snapshot: Snapshot | null) => void,
): PlayerContextValue {
  const latest = useRef(player)
  latest.current = player
  const channel = useRef<BroadcastChannel | null>(null)
  const lastQueue = useRef<Snapshot['queue'] | null>(null)
  const [remote, setRemote] = useState<Snapshot | null>(null)
  const peer = useRef<string | null>(null)
  const clock = useRef<HTMLAudioElement | null>(null)
  const getClock = useCallback(() => clock.current, [])

  const publish = useCallback((full = false) => {
    if (!channel.current || !writer.ownsPlayback()) return
    const owner = writer.currentOwner()
    if (!owner) return
    const { queue, currentIndex, currentTime, duration, isLoading, isPlaying,
      volume, muted, playMode } = latest.current
    const message: Message = {
      type: 'status', owner,
      status: { currentIndex, currentTime, duration, isLoading, isPlaying, volume, muted, playMode },
      queue: full || queue !== lastQueue.current ? queue : undefined,
    }
    channel.current.postMessage(message)
    lastQueue.current = queue
  }, [writer])

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const bus = new BroadcastChannel(writer.key)
    channel.current = bus
    let snapshot: Snapshot | null = null
    const request = () => bus.postMessage({ type: 'request' })
    const release = () => {
      if (writer.ownsPlayback()) {
        bus.postMessage({ type: 'release', owner: writer.currentOwner() })
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== writer.key || writer.ownsPlayback()) return
      latest.current.getAudioElement()?.pause()
      lastQueue.current = null
      if (writer.currentOwner()) request()
      else {
        peer.current = null
        snapshot = null
        setRemote(null)
        follow(null)
      }
    }
    bus.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.type === 'request') return publish(true)
      if (data.owner !== writer.currentOwner()) return
      if (data.type === 'command') {
        if (writer.ownsPlayback()) {
          Reflect.apply(latest.current[data.action], undefined, data.args)
        }
        return
      }
      if (writer.ownsPlayback()) return
      if (data.type === 'release') {
        if (peer.current === data.owner && snapshot) {
          follow(snapshot)
          setRemote(null)
          peer.current = null
        }
        return
      }
      const queue = data.queue ?? (peer.current === data.owner ? snapshot?.queue : null)
      if (!queue) return request()
      if (peer.current !== data.owner) follow(null)
      peer.current = data.owner
      snapshot = { ...data.status, queue }
      // A source-less clock keeps synchronized lyrics moving without loading audio.
      clock.current ??= new Audio()
      clock.current.currentTime = snapshot.currentTime
      clock.current.dispatchEvent(new Event('timeupdate'))
      setRemote(snapshot)
    }
    request()
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', release)
    window.addEventListener('pageshow', request)
    return () => {
      release()
      bus.close()
      channel.current = null
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', release)
      window.removeEventListener('pageshow', request)
    }
  }, [writer, follow, publish])

  useEffect(() => {
    if (writer.ownsPlayback()) {
      peer.current = null
      setRemote(null)
      publish()
    }
  }, [player, writer, publish])

  if (!remote || writer.ownsPlayback()) return player
  const send = <K extends Command>(action: K) =>
    (...args: Parameters<PlayerContextValue[K]>) => {
      channel.current?.postMessage({ type: 'command', owner: peer.current, action, args })
    }
  // React passes a synthetic event to click handlers. Only send command payloads.
  const click = (action: 'togglePlay' | 'next' | 'prev' | 'toggleMute' | 'cyclePlayMode' | 'clearQueue') =>
    () => send(action)()
  return {
    ...player, ...remote, currentTrack: remote.queue[remote.currentIndex] ?? null,
    getAudioElement: getClock,
    togglePlay: click('togglePlay'), next: click('next'), prev: click('prev'),
    seek: send('seek'), jumpToIndex: send('jumpToIndex'),
    setVolume: send('setVolume'), toggleMute: click('toggleMute'),
    setPlayMode: send('setPlayMode'), cyclePlayMode: click('cyclePlayMode'),
    appendToQueue: send('appendToQueue'), enqueueNext: send('enqueueNext'),
    removeFromQueue: send('removeFromQueue'), clearQueue: click('clearQueue'),
    closePlayer: click('clearQueue'),
  }
}
