import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouteContext } from '@tanstack/react-router'
import { hasPermission } from '@miusk/shared'
import type { TrackResponse, TrackSelectionFilters } from '@miusk/shared'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import ShuffleIcon from '~icons/material-symbols/shuffle-rounded'
import SelectIcon from '~icons/material-symbols/checklist-rounded'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { usePlayer } from '@/features/player/player-context'
import { shuffleTracks } from './track-row-utils'
import {
  clearSelectionExclusions,
  createFilteredSelection,
  createManualSelection,
  isTrackSelected,
  selectPageSelection,
  selectTrackRange,
  selectionCount,
  togglePageSelection,
  toggleTrackSelection,
  type TrackSelectionState,
} from './track-selection'

export type { TrackSelectionState }

export function useTrackSelection(
  scope: string,
  options?: {
    initial?: TrackSelectionState | null
    onChange?: (state: TrackSelectionState | null) => void
  },
) {
  const [stored, setStored] = useState<TrackSelectionState | null>(() =>
    options?.initial?.scope === scope ? options.initial : null,
  )
  const onChange = options?.onChange
  const anchorRef = useRef<string | null>(null)
  const state = stored?.scope === scope ? stored : null
  useEffect(() => {
    if (stored && stored.scope !== scope) {
      setStored(null)
      onChange?.(null)
    }
  }, [scope, stored, onChange])
  useEffect(() => {
    anchorRef.current = null
  }, [scope])
  const update = (next: TrackSelectionState | null) => {
    setStored(next)
    onChange?.(next)
  }
  const current = (): TrackSelectionState | null =>
    stored?.scope === scope ? stored : null
  const select = (tracks: TrackResponse[] | null) => {
    anchorRef.current = null
    update(tracks ? createManualSelection(scope, tracks) : null)
  }
  const selectFiltered = (filters: TrackSelectionFilters, total: number) => {
    anchorRef.current = null
    update(createFilteredSelection(scope, filters, total))
  }
  const clear = () => {
    anchorRef.current = null
    update(null)
  }
  const toggle = (track: TrackResponse) => {
    anchorRef.current = track.id
    update(toggleTrackSelection(current(), track))
  }
  const selectTo = (
    track: TrackResponse,
    orderedTracks: TrackResponse[],
    fallbackAnchorId?: string,
  ) => {
    const anchorId =
      [anchorRef.current, fallbackAnchorId].find(
        (id): id is string =>
          Boolean(id) && orderedTracks.some((item) => item.id === id),
      ) ?? null
    const base = current() ?? createManualSelection(scope, [])
    update(selectTrackRange(base, orderedTracks, anchorId, track.id))
    anchorRef.current = anchorId ?? track.id
  }
  const selectPage = (pageTracks: TrackResponse[]) => {
    if (!anchorRef.current) anchorRef.current = pageTracks[0]?.id ?? null
    update(selectPageSelection(current(), pageTracks))
  }
  const togglePage = (pageTracks: TrackResponse[]) => {
    anchorRef.current = null
    update(togglePageSelection(current(), pageTracks))
  }
  const selectAllFiltered = () =>
    update(clearSelectionExclusions(current()))
  const resetAnchor = useCallback(() => {
    anchorRef.current = null
  }, [])

  return {
    active: state !== null,
    kind: state?.kind ?? null,
    tracks: state?.kind === 'manual' ? state.tracks : null,
    filters: state?.kind === 'filtered' ? state.filters : undefined,
    excludedIds: state?.kind === 'filtered' ? state.excludedIds : [],
    total: state?.kind === 'filtered' ? state.total : undefined,
    count: selectionCount(state),
    state,
    replace: update,
    select,
    selectFiltered,
    selectAllFiltered,
    toggle,
    selectTo,
    selectPage,
    togglePage,
    resetAnchor,
    isSelected: (id: string) => isTrackSelected(state, id),
    clear,
  }
}

export type TrackSelection = ReturnType<typeof useTrackSelection>

export function SelectTracksButton({ selection }: { selection: TrackSelection }) {
  const { user } = useRouteContext({ from: '/_authenticated' })
  if (!hasPermission(user, 'METADATA_EDIT')) return null
  const active = selection.active
  const label = active ? '取消多选' : '多选曲目'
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
        <span className="hidden @min-[22rem]:inline">多选</span>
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
