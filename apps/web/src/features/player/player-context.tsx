import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useServerFn } from '@tanstack/react-start'
import type { ReactNode } from 'react'
import type { TrackResponse } from '@miusk/shared'
import { toastManager } from '@/components/ui/toast'
import { scrobbleTrackFn } from '@/server/collection.functions'
import {
  DEFAULT_PLAY_MODE,
  getNextPlayMode,
  parseStoredPlayMode,
  PLAY_MODE_STORAGE_KEY,
  resolveNextIndex,
  resolvePrevIndex,
} from './playback-mode'
import type { PlayMode } from './playback-mode'
import {
  clampRestoredTime,
  loadPersistedPlayback,
  PROGRESS_PERSIST_INTERVAL_MS,
  readStoredMuted,
  writeStoredMuted,
} from './player-storage'
import { loadCatalogQueue, type CatalogQueue } from '../music/catalog-queue'
import { usePlaybackTabs } from './use-playback-tabs'
import { createPlaybackWriter } from './playback-writer'

const VOLUME_STORAGE_KEY = 'miusk.player.volume'

function getTrackStreamUrl(trackId: string): string {
  return `/api/tracks/${encodeURIComponent(trackId)}/stream`
}

export interface PlayerContextValue {
  queue: TrackResponse[]
  currentIndex: number
  currentTrack: TrackResponse | null
  isPlaying: boolean
  isLoading: boolean
  currentTime: number
  duration: number
  volume: number
  muted: boolean
  playMode: PlayMode
  playTrack: (
    track: TrackResponse,
    nextQueue?: TrackResponse[],
    startIndex?: number,
    startSeconds?: number,
  ) => void
  playCatalog: (request: CatalogQueue) => Promise<void>
  playQueue: (tracks: TrackResponse[], startIndex?: number) => void
  enqueueNext: (track: TrackResponse) => void
  appendToQueue: (track: TrackResponse) => void
  togglePlay: () => void
  next: () => void
  prev: () => void
  seek: (seconds: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  setPlayMode: (mode: PlayMode) => void
  cyclePlayMode: () => void
  getAudioElement: () => HTMLAudioElement | null
  jumpToIndex: (index: number) => void
  removeFromQueue: (index: number) => void
  clearQueue: () => void
}

const PlayerContext = createContext<PlayerContextValue | null>(null)

function readStoredVolume(): number {
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY)
    if (raw === null) return 0.85
    const parsed = Number.parseFloat(raw)
    if (!Number.isFinite(parsed)) return 0.85
    return Math.min(1, Math.max(0, parsed))
  } catch {
    return 0.85
  }
}

function readStoredPlayMode(): PlayMode {
  try {
    return parseStoredPlayMode(window.localStorage.getItem(PLAY_MODE_STORAGE_KEY))
  } catch {
    return DEFAULT_PLAY_MODE
  }
}

export function PlayerProvider({
  userId,
  children,
}: {
  userId: string
  children: ReactNode
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const doScrobble = useServerFn(scrobbleTrackFn)
  const scrobbledTrackIdRef = useRef<string | null>(null)
  const playStartRef = useRef<{ playedAtMs: number; timeZone: string } | null>(null)
  const shouldAutoplayRef = useRef(false)
  const currentTrackIdRef = useRef<string | null>(null)
  const hydratedRef = useRef(false)
  const queueRef = useRef<TrackResponse[]>([])
  const currentIndexRef = useRef(-1)
  const writer = useMemo(() => createPlaybackWriter(userId), [userId])
  const pendingRestoreRef = useRef<{
    trackId: string
    time: number
    scrobbled: boolean
  } | null>(null)
  const pendingSeekRef = useRef<{ trackId: string; time: number } | null>(null)
  const isPassiveRestoreLoadRef = useRef(false)
  const lastCursorPersistAtRef = useRef(0)

  const [queue, setQueue] = useState<TrackResponse[]>([])
  const [currentIndex, setCurrentIndex] = useState<number>(-1)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(0.85)
  const [muted, setMuted] = useState(false)
  const [playMode, setPlayModeState] = useState<PlayMode>(DEFAULT_PLAY_MODE)
  const [hydrated, setHydrated] = useState(false)

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length
      ? queue[currentIndex]
      : null

  hydratedRef.current = hydrated
  queueRef.current = queue
  currentIndexRef.current = currentIndex
  currentTrackIdRef.current = currentTrack?.id ?? null

  const persistCursorNow = useCallback(
    (overrideTime?: number) => {
      if (!hydratedRef.current) return
      const activeQueue = queueRef.current
      const activeIndex = currentIndexRef.current
      const activeTrackId = currentTrackIdRef.current
      if (activeQueue.length === 0 || activeIndex < 0 || !activeTrackId) return

      let time = 0
      if (overrideTime !== undefined && Number.isFinite(overrideTime)) {
        time = Math.max(0, overrideTime)
      } else if (pendingSeekRef.current?.trackId === activeTrackId) {
        time = pendingSeekRef.current.time
      } else if (
        audioRef.current &&
        audioRef.current.getAttribute('src') === getTrackStreamUrl(activeTrackId)
      ) {
        time = audioRef.current.currentTime
      }

      writer.save(activeQueue, {
        currentIndex: activeIndex,
        currentTrackId: activeTrackId,
        currentTime: time,
        scrobbled: scrobbledTrackIdRef.current === activeTrackId,
      })
      lastCursorPersistAtRef.current = Date.now()
    },
    [writer],
  )

  const applyPendingSeek = useCallback(
    (audio: HTMLAudioElement, forceClear = false) => {
      const pending = pendingSeekRef.current
      if (!pending || pending.trackId !== currentTrackIdRef.current) return
      if (audio.readyState < 1) return

      const target =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? clampRestoredTime(pending.time, audio.duration * 1000)
          : pending.time
      audio.currentTime = target
      setCurrentTime(target)
      if (
        forceClear ||
        target <= 0.1 ||
        Math.abs(audio.currentTime - target) < 1
      ) {
        pendingSeekRef.current = null
      }
    },
    [],
  )

  // Keep SSR and hydration markup identical, then restore before the client paints.
  // A resumed Suspense tree can reconnect layout effects with a live audio element.
  useLayoutEffect(() => {
    if (hydratedRef.current) return
    setVolumeState(readStoredVolume())
    setMuted(readStoredMuted())
    setPlayModeState(readStoredPlayMode())

    const restored = loadPersistedPlayback(userId)
    if (restored) {
      const track = restored.queue[restored.currentIndex]
      shouldAutoplayRef.current = false
      pendingRestoreRef.current = {
        trackId: track.id,
        time: restored.currentTime,
        scrobbled: restored.scrobbled,
      }
      setQueue(restored.queue)
      setCurrentIndex(restored.currentIndex)
      setCurrentTime(restored.currentTime)
      setDuration(track.durationMs > 0 ? track.durationMs / 1000 : 0)
    }

    setHydrated(true)
  }, [userId])

  // Persist play mode changes on client.
  useEffect(() => {
    if (!hydrated) return
    try {
      window.localStorage.setItem(PLAY_MODE_STORAGE_KEY, playMode)
    } catch {
      // Ignore storage errors (private mode / quota).
    }
  }, [playMode, hydrated])

  // Sync volume & muted state to audio element.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.volume = volume
    audio.muted = muted
    if (hydrated) {
      try {
        window.localStorage.setItem(VOLUME_STORAGE_KEY, String(volume))
      } catch {
        // Ignore storage errors (private mode / quota).
      }
      writeStoredMuted(muted)
    }
  }, [volume, muted, hydrated])

  // Load & optionally play when active track changes.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !hydrated) return

    if (!currentTrack) {
      pendingSeekRef.current = null
      isPassiveRestoreLoadRef.current = false
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      setIsPlaying(false)
      setIsLoading(false)
      setCurrentTime(0)
      setDuration(0)
      scrobbledTrackIdRef.current = null
      return
    }

    const nextSrc = getTrackStreamUrl(currentTrack.id)
    const isSameSrc = audio.getAttribute('src') === nextSrc
    if (!isSameSrc) {
      playStartRef.current = null
      const pendingRestore = pendingRestoreRef.current
      if (pendingRestore && pendingRestore.trackId === currentTrack.id) {
        pendingRestoreRef.current = null
        scrobbledTrackIdRef.current = pendingRestore.scrobbled
          ? currentTrack.id
          : null
        pendingSeekRef.current =
          pendingRestore.time > 0
            ? { trackId: currentTrack.id, time: pendingRestore.time }
            : null
        isPassiveRestoreLoadRef.current = true
        setCurrentTime(pendingRestore.time)
        setDuration(
          currentTrack.durationMs > 0 ? currentTrack.durationMs / 1000 : 0,
        )
        // Do not lock the Play button while passive metadata loads on deferred mobile browsers.
        setIsLoading(false)
        audio.preload = writer.currentOwner() ? 'none' : 'metadata'
        audio.src = nextSrc
      } else {
        pendingRestoreRef.current = null
        if (pendingSeekRef.current?.trackId !== currentTrack.id) pendingSeekRef.current = null
        isPassiveRestoreLoadRef.current = false
        scrobbledTrackIdRef.current = null
        setCurrentTime(pendingSeekRef.current?.time ?? 0)
        setDuration(
          currentTrack.durationMs > 0 ? currentTrack.durationMs / 1000 : 0,
        )
        setIsLoading(true)
        audio.preload = 'metadata'
        audio.src = nextSrc
        audio.load()
      }
    }

    if (shouldAutoplayRef.current) {
      shouldAutoplayRef.current = false
      void audio.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setIsPlaying(false)
        setIsLoading(false)
      })
    }
  }, [currentTrack?.id, hydrated, writer])

  useEffect(() => {
    if (hydrated && currentIndex >= 0) persistCursorNow()
  }, [queue, currentIndex, hydrated, persistCursorNow])

  // Flush playback cursor reliably before reload, hide, or unmount.
  useEffect(() => {
    if (!hydrated) return
    const onPageHide = () => {
      persistCursorNow()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistCursorNow()
      }
    }
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (hydratedRef.current) {
        persistCursorNow()
      }
    }
  }, [hydrated, persistCursorNow])

  const replayCurrentTrack = useCallback((autoplay = true, startSeconds = 0) => {
    const audio = audioRef.current
    if (!audio) return
    pendingSeekRef.current = null
    isPassiveRestoreLoadRef.current = false
    scrobbledTrackIdRef.current = null
    playStartRef.current = null
    if (audio.readyState < 1 && currentTrackIdRef.current) {
      pendingSeekRef.current = { trackId: currentTrackIdRef.current, time: startSeconds }
    } else {
      audio.currentTime = startSeconds
    }
    setCurrentTime(startSeconds)
    persistCursorNow(startSeconds)
    if (!autoplay) return
    void audio.play().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setIsPlaying(false)
      setIsLoading(false)
    })
  }, [persistCursorNow])

  // "Play next" inserts a contiguous run after the current position.
  const queuedNext = useRef(0)
  const catalogRequest = useRef<CatalogQueue | null>(null)
  useEffect(() => () => { catalogRequest.current = null }, [])

  const playQueue = useCallback(
    (tracks: TrackResponse[], startIndex = 0, startSeconds?: number) => {
      if (tracks.length === 0) return
      catalogRequest.current = null
      queuedNext.current = 0
      setPlayModeState(DEFAULT_PLAY_MODE)
      const safeIndex = Math.min(Math.max(startIndex, 0), tracks.length - 1)
      writer.claim()
      const target = tracks[safeIndex]
      const audio = audioRef.current

      pendingRestoreRef.current = null
      isPassiveRestoreLoadRef.current = false

      if (target.id === currentTrackIdRef.current && audio) {
        setQueue(tracks)
        setCurrentIndex(safeIndex)
        if (audio.error) {
          audio.load()
        }
        if (startSeconds == null && audio.paused && safeIndex === currentIndexRef.current) {
          persistCursorNow()
          if (audio.readyState < 3) {
            setIsLoading(true)
          }
          void audio.play().catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'AbortError') return
            setIsLoading(false)
            setIsPlaying(false)
          })
        } else {
          replayCurrentTrack(true, startSeconds)
        }
        return
      }

      pendingSeekRef.current = startSeconds ? { trackId: target.id, time: startSeconds } : null
      shouldAutoplayRef.current = true
      setQueue(tracks)
      setCurrentIndex(safeIndex)
    },
    [persistCursorNow, replayCurrentTrack, writer],
  )

  const playCatalog = useCallback(async (request: CatalogQueue) => {
    catalogRequest.current = request
    const active = () => catalogRequest.current === request
    let started = false
    try {
      const result = await loadCatalogQueue(request, active, (track) => {
        playQueue([track])
        catalogRequest.current = request
        started = true
      })
      if (result && active()) {
        setQueue(result.tracks)
        setCurrentIndex(result.index)
      }
    } catch (error) {
      if (active()) toastManager.add({
        title: started ? '仅播放当前曲目，完整队列加载失败' : '无法加载曲目',
        description: error instanceof Error ? error.message : undefined,
        type: 'error',
      })
    } finally {
      if (active()) catalogRequest.current = null
    }
  }, [playQueue])

  const playTrack = useCallback(
    (track: TrackResponse, nextQueue?: TrackResponse[], startIndex?: number, startSeconds?: number) => {
      if (nextQueue && nextQueue.length > 0) {
        const idx =
          startIndex !== undefined
            ? startIndex
            : nextQueue.findIndex((item) => item.id === track.id)
        playQueue(nextQueue, idx >= 0 ? idx : 0, startSeconds)
        return
      }
      playQueue([track], 0, startSeconds)
    },
    [playQueue],
  )

  const enqueueNext = useCallback((track: TrackResponse) => {
    if (queueRef.current.length) queuedNext.current++
    catalogRequest.current = null
    writer.claim()
    setQueue((prev) => {
      if (prev.length === 0) {
        shouldAutoplayRef.current = true
        setCurrentIndex(0)
        return [track]
      }
      const next = prev.slice()
      const insertAt = Math.min(
        Math.max(currentIndex + 1, 0),
        next.length,
      )
      next.splice(insertAt, 0, track)
      return next
    })
    toastManager.add({
      title: '已加入下一首播放',
      description: track.title,
      type: 'success',
    })
  }, [currentIndex, writer])

  const appendToQueue = useCallback((track: TrackResponse) => {
    catalogRequest.current = null
    writer.claim()
    setQueue((prev) => {
      if (prev.length === 0) {
        shouldAutoplayRef.current = true
        setCurrentIndex(0)
        return [track]
      }
      return [...prev, track]
    })
    toastManager.add({
      title: '已加入播放队列',
      description: track.title,
      type: 'success',
    })
  }, [writer])

  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !currentTrack) return
    if (audio.paused) {
      writer.claim()
      persistCursorNow()
      isPassiveRestoreLoadRef.current = false
      if (audio.error) {
        audio.load()
      }
      if (audio.readyState < 3) {
        setIsLoading(true)
      }
      void audio.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setIsLoading(false)
        if (!audio.error) {
          toastManager.add({
            title: '无法播放音频',
            description: '请确认浏览器的自动播放权限或文件状态。',
            type: 'error',
          })
        }
      })
    } else {
      audio.pause()
    }
  }, [currentTrack, writer, persistCursorNow])

  // A queue position can change without changing the audio URL. Only an
  // actual selection should restart it, never a reindex after removing a row.
  const selectIndex = useCallback(
    (index: number) => {
      if (queue[index].id === currentTrackIdRef.current) {
        replayCurrentTrack()
      } else {
        shouldAutoplayRef.current = true
      }
      setCurrentIndex(index)
    },
    [queue, replayCurrentTrack],
  )

  const advanceTrack = useCallback(
    (reason: 'ended' | 'manual') => {
      const transition = resolveNextIndex({
        queueLength: queue.length,
        currentIndex,
        mode: playMode,
        queuedNext: queuedNext.current,
        reason,
      })
      if (!transition) return
      if (queuedNext.current > 0) queuedNext.current--
      if (reason === 'manual') writer.claim()
      selectIndex(transition.index)
    },
    [queue.length, currentIndex, playMode, selectIndex, writer],
  )

  const next = useCallback(() => {
    advanceTrack('manual')
  }, [advanceTrack])

  const handleTrackEnded = useCallback(() => {
    advanceTrack('ended')
  }, [advanceTrack])

  const prev = useCallback(() => {
    if (!queue.length) return
    writer.claim()
    const audio = audioRef.current
    const effectiveTime =
      pendingSeekRef.current?.trackId === currentTrackIdRef.current
        ? pendingSeekRef.current.time
        : (audio?.currentTime ?? 0)
    if (effectiveTime > 3) {
      pendingSeekRef.current = null
      if (audio && audio.readyState >= 1) {
        audio.currentTime = 0
      }
      setCurrentTime(0)
      persistCursorNow(0)
      return
    }
    const transition = resolvePrevIndex({
      queueLength: queue.length,
      currentIndex,
      mode: playMode,
    })
    if (!transition) return
    if (transition.replayCurrent) {
      pendingSeekRef.current = null
      if (audio && audio.readyState >= 1) {
        audio.currentTime = 0
      }
      setCurrentTime(0)
      persistCursorNow(0)
      return
    }
    queuedNext.current = 0
    selectIndex(transition.index)
  }, [queue.length, currentIndex, playMode, persistCursorNow, selectIndex, writer])

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current
      if (!audio || !currentTrackIdRef.current || !Number.isFinite(seconds)) return
      writer.claim()
      const max =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : duration
      const clamped = max > 0 ? Math.min(Math.max(seconds, 0), max) : 0
      isPassiveRestoreLoadRef.current = false
      if (audio.readyState >= 1) {
        pendingSeekRef.current = null
        audio.currentTime = clamped
      } else if (currentTrackIdRef.current) {
        pendingSeekRef.current = {
          trackId: currentTrackIdRef.current,
          time: clamped,
        }
      }
      setCurrentTime(clamped)
      persistCursorNow(clamped)
    },
    [duration, persistCursorNow, writer],
  )

  const setVolume = useCallback((nextVolume: number) => {
    const clamped = Math.min(1, Math.max(0, nextVolume))
    setVolumeState(clamped)
    if (clamped > 0) {
      setMuted(false)
    }
  }, [])

  const toggleMute = useCallback(() => {
    if (volume === 0) {
      setVolume(0.85)
    } else {
      setMuted((prev) => !prev)
    }
  }, [volume, setVolume])

  const setPlayMode = useCallback((mode: PlayMode) => {
    setPlayModeState(mode)
  }, [])

  const cyclePlayMode = useCallback(() => {
    setPlayModeState((prev) => getNextPlayMode(prev))
  }, [])

  const getAudioElement = useCallback(() => audioRef.current, [])

  const jumpToIndex = useCallback(
    (index: number) => {
      if (index < 0 || index >= queue.length) return
      if (index === currentIndex) {
        togglePlay()
        return
      }
      queuedNext.current = 0
      writer.claim()
      selectIndex(index)
    },
    [queue.length, currentIndex, togglePlay, writer, selectIndex],
  )

  const clearQueue = useCallback(() => {
    catalogRequest.current = null
    queuedNext.current = 0
    writer.clear()
    shouldAutoplayRef.current = false
    pendingRestoreRef.current = null
    pendingSeekRef.current = null
    isPassiveRestoreLoadRef.current = false
    setQueue([])
    setCurrentIndex(-1)
  }, [writer])

  const removeFromQueue = useCallback((index: number) => {
    catalogRequest.current = null
    if (index < 0 || index >= queue.length) return
    if (queue.length === 1) {
      clearQueue()
      return
    }
    writer.claim()
    if (queuedNext.current && index >= currentIndex && index <= currentIndex + queuedNext.current) {
      queuedNext.current--
    }
    const updated = queue.filter((_, i) => i !== index)
    if (index < currentIndex) {
      setCurrentIndex(currentIndex - 1)
    } else if (index === currentIndex) {
      const nextIndex = Math.min(currentIndex, updated.length - 1)
      pendingSeekRef.current = null
      if (updated[nextIndex].id === currentTrackIdRef.current) {
        replayCurrentTrack(isPlaying)
      } else {
        shouldAutoplayRef.current = isPlaying
      }
      setCurrentIndex(nextIndex)
    }
    setQueue(updated)
  }, [queue, currentIndex, isPlaying, writer, clearQueue, replayCurrentTrack])

  const syncPositionState = useCallback(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const audio = audioRef.current
    if (!audio) return
    const total = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : 0
    if (total <= 0 || !navigator.mediaSession.setPositionState) return
    try {
      navigator.mediaSession.setPositionState({
        duration: total,
        playbackRate: audio.playbackRate > 0 ? audio.playbackRate : 1,
        position: Math.min(Math.max(audio.currentTime || 0, 0), total),
      })
    } catch {
      // Ignore invalid position state errors.
    }
  }, [])

  // 切歌、清空队列或登出后，系统播放器不能继续展示上一首的进度和封面。
  useEffect(() => {
    if (!navigator.mediaSession) return
    const session = navigator.mediaSession
    return () => {
      session.metadata = null
      session.playbackState = 'none'
      session.setPositionState?.()
    }
  }, [currentTrack?.id])

  // Media Session API integration.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const ms = navigator.mediaSession
    if (!currentTrack) return
    const artwork = currentTrack.artworkId
      ? [
          {
            src: `${window.location.origin}/api/artworks/${encodeURIComponent(currentTrack.artworkId)}`,
          },
        ]
      : []
    try {
      ms.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.displayArtist,
        artwork,
      })
    } catch {
      // Ignore MediaMetadata errors.
    }
    const SEEK_STEP_SECONDS = 10
    const safeSetAction = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler)
      } catch {
        // Ignore unsupported action handlers.
      }
    }
    safeSetAction('play', () => {
      if (audioRef.current?.paused) togglePlay()
    })
    safeSetAction('pause', () => audioRef.current?.pause())
    safeSetAction('previoustrack', () => prev())
    safeSetAction('nexttrack', () => next())
    safeSetAction('seekbackward', (details) => {
      const audio = audioRef.current
      if (!audio) return
      seek(audio.currentTime - (details.seekOffset ?? SEEK_STEP_SECONDS))
      syncPositionState()
    })
    safeSetAction('seekforward', (details) => {
      const audio = audioRef.current
      if (!audio) return
      seek(audio.currentTime + (details.seekOffset ?? SEEK_STEP_SECONDS))
      syncPositionState()
    })
    safeSetAction('seekto', (details) => {
      if (typeof details.seekTime !== 'number' || !Number.isFinite(details.seekTime)) {
        return
      }
      seek(details.seekTime)
      syncPositionState()
    })
    return () => {
      safeSetAction('play', null)
      safeSetAction('pause', null)
      safeSetAction('previoustrack', null)
      safeSetAction('nexttrack', null)
      safeSetAction('seekbackward', null)
      safeSetAction('seekforward', null)
      safeSetAction('seekto', null)
    }
  }, [currentTrack, togglePlay, prev, next, seek, syncPositionState])

  // Sync playback state & periodic position calibration (1s while playing).
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const ms = navigator.mediaSession
    if (!currentTrack) {
      ms.playbackState = 'none'
      return
    }
    ms.playbackState = isPlaying ? 'playing' : 'paused'
    syncPositionState()
    if (!isPlaying) return
    const timer = window.setInterval(syncPositionState, 1000)
    return () => window.clearInterval(timer)
  }, [currentTrack, isPlaying, syncPositionState])

  // Space toggles playback outside editable, interactive and open overlay surfaces.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) return
      if (event.code !== 'Space' && event.key !== ' ') return
      const target = event.target
      if (
        target instanceof Element &&
        (target.closest(
          'input, textarea, select, button, a[href], summary, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="button"], [role="menuitem"], [role="option"], [role="combobox"], [role="slider"], [role="switch"]',
        ) ||
          (target instanceof HTMLElement && target.isContentEditable))
      ) return
      if (
        document.querySelector(
          '[data-slot="dialog-popup"][data-open], [data-slot="alert-dialog-popup"][data-open], [data-slot="drawer-popup"][data-open], [data-slot="menu-popup"][data-open], [data-slot="context-menu-popup"][data-open], [data-slot="select-popup"][data-open], [data-slot="popover-popup"][data-open]',
        )
      ) return
      const blockingRoles = document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      )
      for (const overlay of blockingRoles) {
        if (
          overlay.hasAttribute('hidden') ||
          overlay.hasAttribute('data-closed') ||
          overlay.getAttribute('aria-hidden') === 'true'
        ) continue
        if (overlay.getClientRects().length > 0) return
      }
      if (!currentTrackIdRef.current) return
      event.preventDefault()
      togglePlay()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [togglePlay])

  const handleTimeUpdate = () => {
    const audio = audioRef.current
    if (!audio) return
    if (pendingSeekRef.current?.trackId === currentTrackIdRef.current) {
      if (audio.readyState >= 1) {
        applyPendingSeek(audio)
      }
      return
    }
    const now = audio.currentTime
    setCurrentTime(now)

    const track = currentTrack
    if (!audio.paused && track && scrobbledTrackIdRef.current !== track.id) {
      playStartRef.current ??= {
        playedAtMs: Date.now(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }
      const total = Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : track.durationMs / 1000
      const threshold = total > 0 ? Math.min(30, total * 0.5) : 30
      if (now >= threshold) {
        scrobbledTrackIdRef.current = track.id
        persistCursorNow(now)
        void doScrobble({
          data: {
            ...playStartRef.current,
            expectedUserId: userId,
            eventId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
            trackId: track.id,
          },
        }).catch(() => {
          // Scrobble is best-effort.
        })
      }
    }

    if (Date.now() - lastCursorPersistAtRef.current >= PROGRESS_PERSIST_INTERVAL_MS) {
      persistCursorNow(now)
    }
  }

  const handleAudioError = () => {
    if (!currentTrack) return
    if (isPassiveRestoreLoadRef.current) {
      isPassiveRestoreLoadRef.current = false
      setIsLoading(false)
      setIsPlaying(false)
      return
    }
    setIsLoading(false)
    setIsPlaying(false)
    toastManager.add({
      title: '音频播放失败',
      description: `无法解码或读取「${currentTrack.title}」。`,
      type: 'error',
    })
  }

  const value = useMemo<PlayerContextValue>(
    () => ({
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      volume,
      muted,
      playMode,
      playTrack,
      playQueue,
      playCatalog,
      enqueueNext,
      appendToQueue,
      togglePlay,
      next,
      prev,
      seek,
      setVolume,
      toggleMute,
      setPlayMode,
      cyclePlayMode,
      getAudioElement,
      jumpToIndex,
      removeFromQueue,
      clearQueue,
    }),
    [
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      volume,
      muted,
      playMode,
      playTrack,
      playQueue,
      playCatalog,
      enqueueNext,
      appendToQueue,
      togglePlay,
      next,
      prev,
      seek,
      setVolume,
      toggleMute,
      setPlayMode,
      cyclePlayMode,
      getAudioElement,
      jumpToIndex,
      removeFromQueue,
      clearQueue,
    ],
  )

  const followTab = useCallback<Parameters<typeof usePlaybackTabs>[2]>((state) => {
    catalogRequest.current = null
    queuedNext.current = 0
    shouldAutoplayRef.current = false
    pendingSeekRef.current = null
    const track = state?.queue[state.currentIndex]
    pendingRestoreRef.current = state && track ? {
      trackId: track.id,
      time: state.currentTime,
      scrobbled: loadPersistedPlayback(userId)?.scrobbled ?? false,
    } : null
    setQueue(state?.queue ?? [])
    setCurrentIndex(state?.currentIndex ?? -1)
    setIsPlaying(false)
    setIsLoading(false)
    setVolumeState(state?.volume ?? readStoredVolume())
    setMuted(state?.muted ?? readStoredMuted())
    setPlayModeState(state?.playMode ?? readStoredPlayMode())
  }, [userId])
  const sharedPlayer = usePlaybackTabs(writer, value, followTab)

  return (
    <PlayerContext.Provider value={sharedPlayer}>
      {children}
      <audio
        aria-hidden="true"
        className="hidden"
        onCanPlay={(event) => {
          applyPendingSeek(event.currentTarget, true)
          setIsLoading(false)
        }}
        onDurationChange={(event) => {
          const nextDuration = event.currentTarget.duration
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration)
            syncPositionState()
          }
        }}
        onEnded={handleTrackEnded}
        onError={handleAudioError}
        onLoadedMetadata={(event) => {
          const nextDuration = event.currentTarget.duration
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration)
          }
          isPassiveRestoreLoadRef.current = false
          applyPendingSeek(event.currentTarget)
          setIsLoading(false)
          syncPositionState()
        }}
        onPause={() => {
          setIsPlaying(false)
          syncPositionState()
          persistCursorNow()
        }}
        onPlay={() => {
          setIsPlaying(true)
          syncPositionState()
        }}
        onPlaying={() => {
          setIsPlaying(true)
          setIsLoading(false)
          syncPositionState()
        }}
        onRateChange={syncPositionState}
        onSeeked={() => {
          syncPositionState()
          persistCursorNow()
        }}
        onTimeUpdate={handleTimeUpdate}
        onWaiting={() => setIsLoading(true)}
        preload="metadata"
        ref={audioRef}
      />
    </PlayerContext.Provider>
  )
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext)
  if (!ctx) {
    throw new Error('usePlayer must be used within PlayerProvider')
  }
  return ctx
}
