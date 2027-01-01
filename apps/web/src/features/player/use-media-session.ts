import { useCallback, useEffect, type RefObject } from 'react'
import { useImage } from '@/api/use-image'
import type { PlayerContextValue } from './player-context'

interface Options extends Pick<PlayerContextValue, 'currentTrack' | 'isPlaying' | 'togglePlay' | 'prev' | 'next' | 'seek'> {
  audioRef: RefObject<HTMLAudioElement | null>
  cancelAutoplay: () => boolean
  resetPosition: () => void
}

export function useMediaSession({
  currentTrack, isPlaying, audioRef, togglePlay, prev, next, seek, cancelAutoplay, resetPosition,
}: Options) {
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined

  const syncPositionState = useCallback(() => {
    if (!ms) return
    const audio = audioRef.current
    if (!audio) return
    const total = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : 0
    if (total <= 0 || !ms.setPositionState) return
    try {
      ms.setPositionState({
        duration: total,
        playbackRate: audio.playbackRate > 0 ? audio.playbackRate : 1,
        position: Math.min(Math.max(audio.currentTime || 0, 0), total),
      })
    } catch {
      // Ignore invalid position state errors.
    }
  }, [audioRef, ms])

  // 切歌、清空队列或登出后，系统播放器不能继续展示上一首的进度和封面。
  useEffect(() => {
    if (!ms || !currentTrack?.id) return
    return () => {
      ms.metadata = null
      ms.playbackState = 'none'
      try {
        ms.setPositionState?.()
      } catch {
        // Ignore unsupported position state resets.
      }
    }
  }, [currentTrack?.id, ms])

  const { url: artworkUrl } = useImage(
    ms && currentTrack?.artworkId
      ? { kind: 'artwork', id: currentTrack.artworkId, size: 384 }
      : null,
  )

  // Late artwork updates must not clear metadata or detach controls.
  useEffect(() => {
    if (!ms || !currentTrack) return
    try {
      ms.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.displayArtist,
        album: currentTrack.albumTitle ?? '',
        artwork: artworkUrl ? [{ src: artworkUrl, sizes: '384x384' }] : [],
      })
    } catch {
      // Ignore unsupported metadata.
    }
  }, [ms, currentTrack, artworkUrl])

  useEffect(() => {
    if (!ms || !currentTrack) return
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
    safeSetAction('stop', () => {
      cancelAutoplay()
      const audio = audioRef.current
      if (audio) {
        audio.pause()
        audio.currentTime = 0
      }
      resetPosition()
      syncPositionState()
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
      safeSetAction('stop', null)
      safeSetAction('previoustrack', null)
      safeSetAction('nexttrack', null)
      safeSetAction('seekbackward', null)
      safeSetAction('seekforward', null)
      safeSetAction('seekto', null)
    }
  }, [ms, audioRef, currentTrack, togglePlay, prev, next, seek, syncPositionState, cancelAutoplay, resetPosition])

  // Sync playback state & periodic position calibration (1s while playing).
  useEffect(() => {
    if (!ms) return
    if (!currentTrack) {
      ms.playbackState = 'none'
      return
    }
    ms.playbackState = isPlaying ? 'playing' : 'paused'
    syncPositionState()
    if (!isPlaying) return
    const timer = window.setInterval(syncPositionState, 1000)
    return () => window.clearInterval(timer)
  }, [ms, currentTrack, isPlaying, syncPositionState])

  return syncPositionState
}
