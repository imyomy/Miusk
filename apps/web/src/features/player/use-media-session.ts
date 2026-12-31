import { useCallback, useEffect, type RefObject } from 'react'
import { useImage } from '@/api/use-image'
import type { PlayerContextValue } from './player-context'

interface Options extends Pick<PlayerContextValue, 'currentTrack' | 'isPlaying' | 'togglePlay' | 'prev' | 'next' | 'seek'> {
  audioRef: RefObject<HTMLAudioElement | null>
  cancelAutoplay: () => boolean
}

export function useMediaSession({
  currentTrack, isPlaying, audioRef, togglePlay, prev, next, seek, cancelAutoplay,
}: Options) {
  const clearMediaSession = useCallback(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    session.metadata = null
    session.playbackState = 'none'
    try {
      session.setPositionState?.()
    } catch {
      // Ignore unsupported position state resets.
    }
  }, [])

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
  }, [audioRef])

  // 切歌、清空队列或登出后，系统播放器不能继续展示上一首的进度和封面。
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    return () => clearMediaSession()
  }, [currentTrack?.id, clearMediaSession])

  const { url: artworkUrl } = useImage(
    currentTrack?.artworkId && typeof navigator !== 'undefined' && 'mediaSession' in navigator
      ? { kind: 'artwork', id: currentTrack.artworkId, size: null }
      : null,
  )

  // Media Session API integration.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }
    const ms = navigator.mediaSession
    if (!currentTrack) return
    try {
      ms.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.displayArtist,
        artwork: artworkUrl ? [{ src: artworkUrl }] : [],
      })
    } catch {
      // Ignore unsupported metadata.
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
    safeSetAction('pause', () => {
      cancelAutoplay()
      audioRef.current?.pause()
    })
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
  }, [audioRef, currentTrack, artworkUrl, togglePlay, prev, next, seek, syncPositionState, cancelAutoplay])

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

  return syncPositionState
}
