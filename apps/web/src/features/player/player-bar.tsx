import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { UserProfileResponse } from '@miusk/shared'
import InfoIcon from '~icons/material-symbols/info-outline-rounded'
import LyricsIcon from '~icons/material-symbols/lyrics-rounded'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import SkipNextIcon from '~icons/material-symbols/skip-next-rounded'
import SkipPreviousIcon from '~icons/material-symbols/skip-previous-rounded'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { ArtworkImage } from '@/features/music/artwork'
import { FavoriteButton } from '@/features/music/favorite-button'
import { TrackDetailDrawer } from '@/features/music/track-detail-drawer'
import { useTaskLayer } from '@/hooks/task-history'
import { useFocusReturn } from '@/hooks/use-focus-return'
import { cn } from '@/lib/utils'
import { QueueDrawer } from './queue-drawer'
import { LyricsDrawer } from './lyrics-drawer'
import { usePlayer } from './player-context'
import { VolumeControl } from './volume-control'

type ActivePlayerDrawer = 'queue' | 'lyrics' | null

interface SwipeState {
  pointerId: number
  startX: number
  startY: number
  locked: boolean
}

const SWIPE_LOCK_DISTANCE = 10
const SWIPE_TRIGGER_DISTANCE = 48
const SWIPE_MAX_OFFSET = 88
const SYSTEM_EDGE_WIDTH = 24

function dampOffset(deltaX: number): number {
  const abs = Math.abs(deltaX)
  const damped =
    abs <= SWIPE_TRIGGER_DISTANCE
      ? abs
      : SWIPE_TRIGGER_DISTANCE + (abs - SWIPE_TRIGGER_DISTANCE) * 0.35
  return Math.sign(deltaX) * Math.min(damped, SWIPE_MAX_OFFSET)
}

interface GlobalPlayerBarProps {
  user: UserProfileResponse
}

export function GlobalPlayerBar({ user }: GlobalPlayerBarProps) {
  const { queue, currentTrack, isPlaying, isLoading, togglePlay, prev, next } =
    usePlayer()

  const [activeDrawer, setActiveDrawer] = useState<ActivePlayerDrawer>(null)
  const [detailTrackId, setDetailTrackId] = useTaskLayer<string>('player-detail')
  const detailOpen = detailTrackId !== null
  const detailTrigger = useRef<HTMLElement | null>(null)
  const [dragOffset, setDragOffset] = useState(0)

  const swipeRef = useRef<SwipeState | null>(null)
  const suppressClickRef = useRef(false)
  useFocusReturn(detailOpen, () => [detailTrigger.current])

  const trackId = currentTrack?.id
  useEffect(() => {
    const reset = () => {
      swipeRef.current = null
      setDragOffset(0)
    }
    reset()
    if (!trackId) {
      setActiveDrawer(null)
    }
    window.addEventListener('blur', reset)
    return () => window.removeEventListener('blur', reset)
  }, [trackId])
  useEffect(() => {
    if (!trackId && detailTrackId !== null) setDetailTrackId(null)
  }, [trackId, detailTrackId, setDetailTrackId])

  if (!currentTrack) return null

  const queueOpen = activeDrawer === 'queue'
  const lyricsOpen = activeDrawer === 'lyrics'
  const isDragging = dragOffset !== 0
  const swipeReady = Math.abs(dragOffset) >= SWIPE_TRIGGER_DISTANCE

  const openTrackDetail = (id: string) => {
    detailTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setActiveDrawer(null)
    setDetailTrackId(id)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    suppressClickRef.current = false
    // Leave the system back gesture room on both edges.
    if (
      event.pointerType === 'touch' &&
      (event.clientX < SYSTEM_EDGE_WIDTH || event.clientX > window.innerWidth - SYSTEM_EDGE_WIDTH)
    ) return

    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      locked: false,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = swipeRef.current
    if (!state || state.pointerId !== event.pointerId) return
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) {
      finishSwipe(event, true)
      return
    }

    const dx = event.clientX - state.startX
    const dy = event.clientY - state.startY
    if (!state.locked) {
      if (Math.hypot(dx, dy) < SWIPE_LOCK_DISTANCE) return
      suppressClickRef.current = true
      if (Math.abs(dx) <= Math.abs(dy) * 1.5) {
        swipeRef.current = null
        return
      }
      state.locked = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    setDragOffset(dampOffset(dx))
  }

  const finishSwipe = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const state = swipeRef.current
    if (!state || state.pointerId !== event.pointerId) return

    swipeRef.current = null
    setDragOffset(0)
    if (cancelled || !state.locked) return
    const dx = event.clientX - state.startX
    if (Math.abs(dx) < SWIPE_TRIGGER_DISTANCE) return
    if (dx < 0) next()
    else prev()
  }

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    // A keyboard activation has no preceding pointer gesture.
    if (!suppressClickRef.current || event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
    suppressClickRef.current = false
  }

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] z-20 mx-auto w-full max-w-lg px-3 sm:px-6 md:sticky md:bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
        <div
          aria-label="全局试听播放器"
          className="pointer-events-auto flex touch-pinch-zoom select-none items-center gap-1 overflow-hidden overscroll-y-contain rounded-(--player-r) bg-popover p-(--player-p) text-popover-foreground shadow-lg/12 ring-1 ring-border/60 [--player-p:8px] [--player-r:24px] dark:shadow-xl/40"
          role="region"
        >
            <ContextMenu>
              <ContextMenuTrigger
                render={
                  <div
                    aria-description="左右滑动切换曲目"
                    className="relative min-w-0 flex-1 overflow-hidden rounded-[calc(var(--player-r)-var(--player-p))]"
                    onClickCapture={handleClickCapture}
                    onDragStart={(event) => event.preventDefault()}
                    onPointerCancel={(event) => finishSwipe(event, true)}
                    onPointerDown={handlePointerDown}
                    onPointerLeave={(event) => {
                      if (!event.currentTarget.hasPointerCapture(event.pointerId)) finishSwipe(event, true)
                    }}
                    onLostPointerCapture={(event) => {
                      if (event.target === event.currentTarget) finishSwipe(event, true)
                    }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={(event) => finishSwipe(event, false)}
                  />
                }
              >
              {isDragging && (
                <div
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-0 flex items-center px-2 text-muted-foreground transition-colors',
                    dragOffset > 0 ? 'justify-start' : 'justify-end',
                    swipeReady && 'text-primary',
                  )}
                >
                  {dragOffset > 0 ? (
                    <SkipPreviousIcon className="size-5" />
                  ) : (
                    <SkipNextIcon className="size-5" />
                  )}
                </div>
              )}

              <div
                className={cn(
                  'relative flex min-w-0 items-center gap-2.5',
                  !isDragging &&
                    'transition-[transform,opacity] duration-250 ease-spring motion-reduce:transition-none',
                )}
                style={{
                  opacity: isDragging
                    ? Math.max(0.6, 1 - Math.abs(dragOffset) / (SWIPE_MAX_OFFSET * 2))
                    : 1,
                  transform: `translate3d(${dragOffset}px, 0, 0)`,
                }}
              >
                <button
                  aria-label="显示歌词"
                  className="shrink-0 cursor-pointer rounded-[calc(var(--player-r)-var(--player-p))] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  draggable={false}
                  onClick={() => setActiveDrawer('lyrics')}
                  title="显示歌词"
                  type="button"
                >
                  <ArtworkImage
                    artworkId={currentTrack.artworkId}
                    className="size-11 rounded-[calc(var(--player-r)-var(--player-p))]"
                    thumbnail
                    kind="track"
                  />
                </button>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-0.5">
                    <button
                      className="min-w-0 truncate text-start font-semibold text-foreground text-[15px] leading-tight outline-none hover:underline focus-visible:underline"
                      onClick={() => openTrackDetail(currentTrack.id)}
                      title={currentTrack.title}
                      type="button"
                    >
                      {currentTrack.title}
                    </button>
                    <FavoriteButton
                      className="-my-0.5 shrink-0"
                      entityId={currentTrack.id}
                      entityType="TRACK"
                      label={currentTrack.title}
                      meta={{ track: currentTrack }}
                      size="icon-xs"
                    />
                  </div>
                  <span
                    className="truncate text-muted-foreground text-xs leading-tight"
                    title={currentTrack.displayArtist}
                  >
                    {currentTrack.displayArtist}
                  </span>
                </div>
              </div>
              </ContextMenuTrigger>
            <ContextMenuPopup>
              <ContextMenuGroup>
                <ContextMenuGroupLabel className="max-w-full truncate">
                  {currentTrack.title}
                </ContextMenuGroupLabel>
              </ContextMenuGroup>
              <ContextMenuItem onClick={togglePlay}>
                {isPlaying ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
                {isPlaying ? '暂停' : '播放'}
              </ContextMenuItem>
              <ContextMenuItem onClick={prev}>
                <SkipPreviousIcon aria-hidden="true" />
                上一首
              </ContextMenuItem>
              <ContextMenuItem onClick={next}>
                <SkipNextIcon aria-hidden="true" />
                下一首
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => setActiveDrawer('lyrics')}>
                <LyricsIcon aria-hidden="true" />
                显示歌词
              </ContextMenuItem>
              <ContextMenuItem onClick={() => setActiveDrawer('queue')}>
                <QueueMusicIcon aria-hidden="true" />
                播放队列
              </ContextMenuItem>
              <ContextMenuItem onClick={() => openTrackDetail(currentTrack.id)}>
                <InfoIcon aria-hidden="true" />
                查看详情
              </ContextMenuItem>
            </ContextMenuPopup>
            </ContextMenu>

          <div className="ms-auto flex shrink-0 items-center justify-end gap-1 [&_svg:not([class*='size-'])]:size-5">
            <VolumeControl />

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={`播放队列（${queue.length}）`}
                    className="w-auto min-w-10 gap-1 px-2.5"
                    onClick={() => setActiveDrawer('queue')}
                    size="icon"
                    type="button"
                    variant={queueOpen ? 'secondary' : 'ghost'}
                  />
                }
              >
                <QueueMusicIcon aria-hidden="true" />
                <span className="font-medium tabular-nums text-xs">
                  {queue.length}
                </span>
              </TooltipTrigger>
              <TooltipPopup>播放队列（{queue.length}）</TooltipPopup>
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
          </div>
        </div>
      </div>

      <QueueDrawer
        open={queueOpen}
        onOpenChange={(open) => setActiveDrawer(open ? 'queue' : null)}
      />

      <LyricsDrawer
        open={lyricsOpen}
        fullscreen={false}
        onOpenChange={(open) => setActiveDrawer(open ? 'lyrics' : null)}
      />

      <TrackDetailDrawer
        editorLayer="player-editor"
        onOpenChange={open => { if (!open) setDetailTrackId(null) }}
        open={detailOpen}
        trackId={detailTrackId}
        user={user}
      />
    </>
  )
}
