import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import type { MiuskClient, PlaybackSource } from '@miusk/api-client'
import { toastManager } from '@/components/ui/toast'
import { formatApiError } from '@/api/client'

interface Options {
  client: MiuskClient | null
  audioRef: RefObject<HTMLAudioElement | null>
  currentTrackIdRef: RefObject<string | null>
}

export function usePlaybackSource({
  client,
  audioRef,
  currentTrackIdRef,
}: Options) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const sourceRef = useRef<PlaybackSource | null>(null)
  const pending = useRef<{ trackId: string; controller: AbortController; play: boolean } | null>(
    null,
  )
  // A brief 'playing' event before another decode failure is not recovery.
  const retryStartedAt = useRef<number | null>(null)
  const isPlayingRef = useRef(false)

  const detachAudio = useCallback((audio: HTMLAudioElement | null) => {
    if (!audio) return
    audio.pause()
    audio.removeAttribute('src')
    try {
      audio.currentTime = 0
    } catch {
      // Ignore elements that cannot set currentTime before metadata loads.
    }
    audio.load()
  }, [])

  const resetSource = useCallback(() => {
    pending.current?.controller.abort()
    pending.current = null
    sourceRef.current = null
    retryStartedAt.current = null
    isPlayingRef.current = false
    setIsPlaying(false)
    setIsLoading(false)
  }, [])

  const needsSource = useCallback(
    (trackId: string) => {
      const source = sourceRef.current
      return (
        pending.current?.trackId === trackId ||
        !source ||
        source.trackId !== trackId ||
        Boolean(audioRef.current?.error) ||
        Date.now() >= source.expiresAt - 5000
      )
    },
    [audioRef],
  )

  const hasCurrentSource = useCallback((audio: HTMLAudioElement | null) => {
    const source = sourceRef.current
    return (
      source &&
      audio &&
      source.trackId === currentTrackIdRef.current &&
      audio.getAttribute('src') === source.url
    )
  }, [currentTrackIdRef])

  const startPlayback = useCallback(
    (audio: HTMLAudioElement) => {
      const source = sourceRef.current
      if (audio.readyState < 3) setIsLoading(true)
      void audio.play().catch((error: unknown) => {
        if (
          sourceRef.current !== source ||
          (error instanceof DOMException && error.name === 'AbortError')
        )
          return
        isPlayingRef.current = false
        setIsLoading(false)
        setIsPlaying(false)
        if (!audio.error) {
          toastManager.add({
            title: '无法播放音频',
            description: '请确认浏览器的自动播放权限或文件状态。',
            type: 'error',
          })
        }
      })
    },
    [],
  )

  const requestSource = useCallback(
    async (
      trackId: string,
      {
        play,
        retry = false,
      }: { play: boolean; retry?: boolean },
    ) => {
      if (!client) {
        setIsLoading(false)
        return
      }
      if (pending.current?.trackId === trackId) {
        if (play) {
          pending.current.play = true
          setIsLoading(true)
        }
        return
      }
      // An expired ticket may still have buffered audio. Stop it before
      // relinquishing the source so failures cannot leave it playing untracked.
      const replacing = sourceRef.current !== null
      resetSource()
      if (replacing) detachAudio(audioRef.current)
      setIsLoading(true)
      if (retry) retryStartedAt.current = Date.now()
      const request = { trackId, controller: new AbortController(), play }
      pending.current = request
      try {
        const source = await client.media.createPlaybackTicket(trackId, {
          signal: request.controller.signal,
        })
        if (pending.current !== request || currentTrackIdRef.current !== trackId) return
        const audio = audioRef.current
        if (!audio) return
        sourceRef.current = source
        audio.preload = 'metadata'
        audio.src = source.url
        audio.load()
        pending.current = null
        if (request.play) {
          startPlayback(audio)
        }
      } catch (error) {
        if (pending.current !== request || currentTrackIdRef.current !== trackId) return
        isPlayingRef.current = false
        setIsLoading(false)
        setIsPlaying(false)
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          toastManager.add({
            title: '无法播放音频',
            description: formatApiError(error),
            type: 'error',
          })
        }
      } finally {
        if (pending.current === request) pending.current = null
      }
    },
    [
      client,
      resetSource,
      detachAudio,
      audioRef,
      currentTrackIdRef,
      startPlayback,
    ],
  )

  const retrySource = useCallback(
    (trackId: string) => {
      const shouldPlay =
        isPlayingRef.current || Boolean(audioRef.current && !audioRef.current.paused)
      if (retryStartedAt.current !== null) {
        isPlayingRef.current = false
        setIsLoading(false)
        setIsPlaying(false)
        return false
      }
      void requestSource(trackId, { play: shouldPlay, retry: true })
      return true
    },
    [audioRef, requestSource],
  )

  const cancelAutoplay = useCallback(() => {
    if (!pending.current?.play) return false
    pending.current.play = false
    return true
  }, [])

  const mediaEvents = useMemo(
    () => ({
      play: () => {
        isPlayingRef.current = true
        setIsPlaying(true)
      },
      pause: () => {
        isPlayingRef.current = false
        setIsPlaying(false)
      },
      ready: () => setIsLoading(false),
      wait: () => setIsLoading(true),
      failed: () => {
        isPlayingRef.current = false
        setIsLoading(false)
        setIsPlaying(false)
      },
      progress: (audio: HTMLAudioElement) => {
        if (
          retryStartedAt.current !== null &&
          !audio.paused &&
          !audio.seeking &&
          Date.now() - retryStartedAt.current >= 5000
        ) {
          retryStartedAt.current = null
        }
      },
    }),
    [],
  )

  return {
    isPlaying,
    isLoading,
    mediaEvents,
    hasCurrentSource,
    needsSource,
    resetSource,
    detachAudio,
    requestSource,
    retrySource,
    cancelAutoplay,
    startPlayback,
  }
}
