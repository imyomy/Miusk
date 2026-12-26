import { useState } from 'react'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import SkipNextIcon from '~icons/material-symbols/skip-next-rounded'
import SkipPreviousIcon from '~icons/material-symbols/skip-previous-rounded'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { formatTrackDuration } from '@/lib/format'
import { usePlayer } from './player-context'

export function PlaybackProgress() {
  const { currentTrack, duration, currentTime, seek } = usePlayer()
  const [preview, setPreview] = useState<number | null>(null)
  if (!currentTrack) return null
  const effectiveDuration =
    duration > 0 ? duration : currentTrack.durationMs / 1000
  const safeMax = effectiveDuration > 0 ? effectiveDuration : 1
  const clampedTime = Math.min(preview ?? currentTime, safeMax)
  return (
    <div className="flex h-8 items-center gap-2.5 text-[11px] text-muted-foreground tabular-nums">
      <span className="shrink-0">
        {formatTrackDuration(clampedTime * 1000)}
      </span>
      <Slider
        aria-label="播放进度"
        className="min-w-0 [&_[data-slot=slider-control]]:min-w-0! [&_[data-slot=slider-control]]:py-3 [&_[data-slot=slider-thumb]]:size-3 [&_[data-slot=slider-thumb]]:border-0 [&_[data-slot=slider-thumb]]:bg-primary"
        max={safeMax}
        min={0}
        onValueChange={(value) => {
          const nextVal = Array.isArray(value) ? value[0] : value
          setPreview(nextVal)
        }}
        onValueCommitted={(value) => {
          setPreview(null)
          seek(Array.isArray(value) ? value[0] : value)
        }}
        step={0.5}
        value={clampedTime}
      />
      <span className="shrink-0">
        {formatTrackDuration(effectiveDuration * 1000)}
      </span>
    </div>
  )
}

export function PlaybackControls() {
  const { isPlaying, isLoading, prev, next, togglePlay } = usePlayer()
  return (
    <div className="flex items-center justify-center gap-1 max-[360px]:gap-0">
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
