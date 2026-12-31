import { useEffect, useRef, useState } from 'react'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import SkipNextIcon from '~icons/material-symbols/skip-next-rounded'
import SkipPreviousIcon from '~icons/material-symbols/skip-previous-rounded'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { formatTrackDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { usePlayer } from './player-context'

export function PlaybackProgress({ className }: { className?: string } = {}) {
  const { currentIndex, currentTrack, duration, currentTime, seek } = usePlayer()
  const [preview, setPreview] = useState<number | null>(null)
  const identity = `${currentTrack?.id ?? ''}:${currentIndex}`
  const identityRef = useRef(identity)
  identityRef.current = identity
  const dragKeyRef = useRef<string | null>(null)
  const activePointerRef = useRef<number | null>(null)
  useEffect(() => {
    setPreview(null)
    if (activePointerRef.current === null) dragKeyRef.current = null
  }, [identity])
  if (!currentTrack) return null
  const effectiveDuration =
    duration > 0 ? duration : currentTrack.durationMs / 1000
  const safeMax = effectiveDuration > 0 ? effectiveDuration : 1
  const clampedTime = Math.min(preview ?? currentTime, safeMax)
  return (
    <div
      className={cn(
        'flex h-8 items-center gap-2.5 text-[11px] text-muted-foreground tabular-nums',
        className,
      )}
    >
      <span className="shrink-0">
        {formatTrackDuration(clampedTime * 1000)}
      </span>
      <div
        className="min-w-0 flex-1"
        onPointerCancelCapture={(event) => {
          if (activePointerRef.current === event.pointerId) {
            activePointerRef.current = null
            dragKeyRef.current = null
            setPreview(null)
          }
        }}
        onPointerDownCapture={(event) => {
          activePointerRef.current = event.pointerId
          dragKeyRef.current = identityRef.current
        }}
        onPointerUpCapture={(event) => {
          if (activePointerRef.current === event.pointerId) {
            activePointerRef.current = null
          }
        }}
      >
        <Slider
          aria-label="播放进度"
          className="min-w-0"
          max={safeMax}
          min={0}
          onValueChange={(value, details) => {
            if (
              (details.reason === 'drag' || details.reason === 'track-press') &&
              activePointerRef.current !== null &&
              'pointerId' in details.event &&
              details.event.pointerId !== activePointerRef.current
            ) return
            if (dragKeyRef.current === null) {
              dragKeyRef.current = identityRef.current
            }
            if (dragKeyRef.current !== identityRef.current) return
            const nextVal = Array.isArray(value) ? value[0] : value
            setPreview(nextVal)
          }}
          onValueCommitted={(value) => {
            setPreview(null)
            const dragKey = dragKeyRef.current
            dragKeyRef.current = null
            activePointerRef.current = null
            if (dragKey !== identityRef.current) return
            seek(Array.isArray(value) ? value[0] : value)
          }}
          size="sm"
          step={0.5}
          value={clampedTime}
        />
      </div>
      <span className="shrink-0">
        {formatTrackDuration(effectiveDuration * 1000)}
      </span>
    </div>
  )
}

export function PlaybackControls({ className }: { className?: string } = {}) {
  const { isPlaying, isLoading, prev, next, togglePlay } = usePlayer()
  return (
    <div
      className={cn(
        'flex items-center justify-center gap-1 max-[360px]:gap-0',
        className,
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label="上一首"
              onClick={prev}
              size="icon"
              type="button"
              variant="ghost"
            />
          }
        >
          <SkipPreviousIcon aria-hidden="true" className="size-5" />
        </TooltipTrigger>
        <TooltipPopup>上一首</TooltipPopup>
      </Tooltip>

      <Button
        aria-label={isPlaying ? '暂停' : '播放'}
        loading={isLoading}
        onClick={togglePlay}
        size="icon-lg"
        type="button"
      >
        {isPlaying ? (
          <PauseIcon aria-hidden="true" className="size-6" />
        ) : (
          <PlayIcon aria-hidden="true" className="size-6" />
        )}
      </Button>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label="下一首"
              onClick={next}
              size="icon"
              type="button"
              variant="ghost"
            />
          }
        >
          <SkipNextIcon aria-hidden="true" className="size-5" />
        </TooltipTrigger>
        <TooltipPopup>下一首</TooltipPopup>
      </Tooltip>
    </div>
  )
}
