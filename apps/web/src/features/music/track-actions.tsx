import { useState } from 'react'
import { useRouteContext } from '@tanstack/react-router'
import { hasPermission } from '@miusk/shared'
import type { TrackResponse } from '@miusk/shared'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import ShuffleIcon from '~icons/material-symbols/shuffle-rounded'
import SelectIcon from '~icons/material-symbols/checklist-rounded'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { usePlayer } from '@/features/player/player-context'
import { shuffleTracks } from './track-row-utils'

export function useTrackSelection(scope: string) {
  const [state, setState] = useState<{ scope: string; ids: string[] } | null>(null)
  if (state && state.scope !== scope) setState(null)
  return {
    ids: state?.ids ?? null,
    select: (ids: string[] | null) => setState(ids ? { scope, ids } : null),
  }
}

export type TrackSelection = ReturnType<typeof useTrackSelection>

export function SelectTracksButton({ selection }: { selection: TrackSelection }) {
  const { user } = useRouteContext({ from: '/_authenticated' })
  if (!hasPermission(user, 'METADATA_EDIT')) return null
  const active = !!selection.ids
  const label = active ? '取消多选' : '批量编辑标签'
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Button
          aria-label={label}
          aria-pressed={active}
          className="gap-1.5 px-2 aria-pressed:bg-selected aria-pressed:text-selected-foreground @max-[22rem]:w-11"
          variant="ghost"
          onClick={() => selection.select(active ? null : [])}
        />
      }>
        <SelectIcon aria-hidden="true" className="size-5" />
        <span className="hidden @min-[22rem]:inline @xl:hidden">多选</span>
        <span className="hidden @xl:inline">批量编辑</span>
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  )
}

interface PlayButtonsProps {
  tracks: TrackResponse[]
  onPlay?: (shuffle: boolean) => void
  loading?: 'ordered' | 'shuffle' | null
  disabled?: boolean
  compact?: boolean
}

export function PlayButtons({ tracks, onPlay, loading, disabled, compact }: PlayButtonsProps) {
  const { playQueue } = usePlayer()
  const play = onPlay ?? ((shuffle: boolean) => playQueue(shuffle ? shuffleTracks(tracks) : tracks))
  const unavailable = !tracks.length || !!loading || disabled
  return (
    <ButtonGroup
      aria-label="播放曲目"
      className="gap-0.5 [&>button:first-child]:rounded-e-lg [&>button:last-child]:rounded-s-lg"
    >
      <Button
        aria-label="顺序播放全部"
        className="@max-xl:[--button-px:0.9375rem]"
        disabled={unavailable}
        loading={loading === 'ordered'}
        onClick={() => play(false)}
      >
        <PlayIcon aria-hidden="true" />
        <span className={compact ? 'hidden @xl:inline' : '@max-[18rem]:hidden'}>
          播放<span className="hidden @xl:inline">全部</span>
        </span>
      </Button>
      <Button
        aria-label="随机播放全部"
        title="随机播放全部"
        variant="secondary"
        className="@max-xl:[--button-px:0.9375rem]"
        disabled={unavailable}
        loading={loading === 'shuffle'}
        onClick={() => play(true)}
      >
        <ShuffleIcon aria-hidden="true" />
        <span className="hidden @xl:inline">随机播放</span>
      </Button>
    </ButtonGroup>
  )
}
