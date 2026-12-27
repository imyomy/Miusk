import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { UserProfileResponse } from '@miusk/shared'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import SkipNextIcon from '~icons/material-symbols/skip-next-rounded'
import SkipPreviousIcon from '~icons/material-symbols/skip-previous-rounded'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { ArtworkImage } from '@/features/music/artwork'
import { FavoriteButton } from '@/features/music/favorite-button'
import { TrackDetailDrawer } from '@/features/music/track-detail-drawer'
import { cn } from '@/lib/utils'
import { QueueDrawer } from './queue-drawer'
import { LyricsDrawer } from './lyrics-drawer'
import { usePlayer } from './player-context'

type ActivePlayerDrawer = 'queue' | 'lyrics' | 'detail' | null

interface SwipeState {
  pointerId: number
  startX: number
  startY: number
  lastX: number
  locked: boolean
}

const SWIPE_LOCK_DISTANCE = 10
const SWIPE_TRIGGER_DISTANCE = 48
const SWIPE_MAX_OFFSET = 88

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
  const [detailTrackId, setDetailTrackId] = useState<string | null>(null)
  const [dragOffset, setDragOffset] = useState(0)

  const swipeRef = useRef<SwipeState | null>(null)
  const didSwipeRef = useRef(false)
  const clearSwipeFlagTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!currentTrack) {
      setActiveDrawer(null)
      setDetailTrackId(null)
      setDragOffset(0)
      swipeRef.current = null
      didSwipeRef.current = false
    }
  }, [currentTrack])

  useEffect(() => {
    return () => {
      if (clearSwipeFlagTimerRef.current !== null) {
        window.clearTimeout(clearSwipeFlagTimerRef.current)
      }
    }
  }, [])

  if (!currentTrack) return null

  const queueOpen = activeDrawer === 'queue'
  const lyricsOpen = activeDrawer === 'lyrics'
  const detailOpen = activeDrawer === 'detail'
  const isDragging = dragOffset !== 0
  const swipeReady = Math.abs(dragOffset) >= SWIPE_TRIGGER_DISTANCE

  const openTrackDetail = (id: string) => {
    setDetailTrackId(id)
    setActiveDrawer('detail')
  }

  const scheduleClearSwipeFlag = () => {
    if (clearSwipeFlagTimerRef.current !== null) {
      window.clearTimeout(clearSwipeFlagTimerRef.current)
    }
    clearSwipeFlagTimerRef.current = window.setTimeout(() => {
      didSwipeRef.current = false
      clearSwipeFlagTimerRef.current = null
    }, 0)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    didSwipeRef.current = false
    if (clearSwipeFlagTimerRef.current !== null) {
      window.clearTimeout(clearSwipeFlagTimerRef.current)
      clearSwipeFlagTimerRef.current = null
    }
    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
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
    state.lastX = event.clientX

    if (!state.locked) {
      if (Math.abs(dy) > SWIPE_LOCK_DISTANCE && Math.abs(dy) > Math.abs(dx)) {
        swipeRef.current = null
        return
      }
      if (Math.abs(dx) <= SWIPE_LOCK_DISTANCE || Math.abs(dx) <= Math.abs(dy)) {
        return
      }
      state.locked = true
      didSwipeRef.current = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Ignore if pointer capture is unavailable.
      }
    }

    setDragOffset(dampOffset(dx))
  }

  const finishSwipe = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const state = swipeRef.current
    if (!state || state.pointerId !== event.pointerId) return

    const dx = state.lastX - state.startX
    const wasLocked = state.locked
    swipeRef.current = null

    if (wasLocked) {
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // Ignore release errors.
      }
      if (!cancelled && Math.abs(dx) >= SWIPE_TRIGGER_DISTANCE) {
        if (dx < 0) next()
        else prev()
      }
      scheduleClearSwipeFlag()
    }

    setDragOffset(0)
  }

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!didSwipeRef.current) return
    event.preventDefault()
    event.stopPropagation()
    didSwipeRef.current = false
    if (clearSwipeFlagTimerRef.current !== null) {
      window.clearTimeout(clearSwipeFlagTimerRef.current)
      clearSwipeFlagTimerRef.current = null
    }
  }

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] z-20 mx-auto w-full max-w-lg px-3 sm:px-6 md:sticky md:bottom-4">
        <div
          aria-label="全局试听播放器"
          className="pointer-events-auto flex items-center gap-1 rounded-(--player-r) bg-popover p-(--player-p) text-popover-foreground shadow-lg/12 ring-1 ring-border/60 [--player-p:8px] [--player-r:24px] dark:shadow-xl/40"
          role="region"
        >
          <div
            aria-description="左右滑动切换曲目"
            className="relative min-w-0 flex-1 touch-pan-y select-none overflow-hidden rounded-[calc(var(--player-r)-var(--player-p))]"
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
          </div>

          <div className="ms-auto flex shrink-0 items-center justify-end gap-1 [&_svg:not([class*='size-'])]:size-5">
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
        onOpenChange={(open) =>
          setActiveDrawer((prev) =>
            open ? 'detail' : prev === 'detail' ? null : prev,
          )
        }
        open={detailOpen}
        trackId={detailTrackId}
        user={user}
      />
    </>
  )
}
