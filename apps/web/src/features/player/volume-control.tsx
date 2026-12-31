import { useState } from 'react'
import VolumeDownIcon from '~icons/material-symbols/volume-down-rounded'
import VolumeOffIcon from '~icons/material-symbols/volume-off-rounded'
import VolumeUpIcon from '~icons/material-symbols/volume-up-rounded'
import { Button } from '@/components/ui/button'
import { Popover, PopoverPopup, PopoverTrigger } from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { usePlayer } from './player-context'

export function VolumeControl() {
  const { volume, muted, setVolume, toggleMute } = usePlayer()
  const [open, setOpen] = useState(false)

  const volumePercent = muted ? 0 : Math.round(volume * 100)
  const isMuted = muted || volumePercent === 0
  const label = isMuted ? '音量（已静音）' : `音量（${volumePercent}%）`
  const VolumeIcon = isMuted
    ? VolumeOffIcon
    : volumePercent < 50
      ? VolumeDownIcon
      : VolumeUpIcon

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tooltip disabled={open}>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  aria-label={label}
                  size="icon"
                  type="button"
                  variant={open ? 'secondary' : 'ghost'}
                />
              }
            />
          }
        >
          <VolumeIcon aria-hidden="true" />
        </TooltipTrigger>
        <TooltipPopup>{label}</TooltipPopup>
      </Tooltip>

      <PopoverPopup
        align="center"
        className="w-14 *:data-[slot=popover-viewport]:py-3 *:data-[slot=popover-viewport]:[--viewport-inline-padding:--spacing(1.5)]"
        side="top"
        sideOffset={16}
      >
        <div className="flex flex-col items-center gap-2.5">
          <span className="whitespace-nowrap font-medium text-muted-foreground text-xs tabular-nums">
            {volumePercent}%
          </span>
          <Slider
            aria-label="音量"
            className="h-28"
            max={100}
            min={0}
            onValueChange={(value) => {
              const next = Array.isArray(value) ? value[0] : value
              setVolume(next / 100)
            }}
            orientation="vertical"
            size="sm"
            step={1}
            value={volumePercent}
          />
          <Button
            aria-label={isMuted ? '取消静音' : '静音'}
            aria-pressed={isMuted}
            onClick={toggleMute}
            size="icon-sm"
            type="button"
            variant={isMuted ? 'secondary' : 'ghost'}
          >
            <VolumeIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  )
}
