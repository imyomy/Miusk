import { useCallback, useEffect, useState } from 'react'
import type { UserProfileResponse } from '@miusk/shared'
import CloseIcon from '~icons/material-symbols/close-rounded'
import DeleteOutlineIcon from '~icons/material-symbols/delete-outline-rounded'
import LyricsIcon from '~icons/material-symbols/lyrics-outline-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import RepeatIcon from '~icons/material-symbols/repeat-rounded'
import RepeatOneIcon from '~icons/material-symbols/repeat-one-rounded'
import ShuffleIcon from '~icons/material-symbols/shuffle-rounded'
import VolumeOffIcon from '~icons/material-symbols/volume-off-rounded'
import VolumeUpIcon from '~icons/material-symbols/volume-up-rounded'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerClose,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import {
  SegmentedList,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { ArtworkImage } from '@/features/music/artwork'
import { FavoriteButton } from '@/features/music/favorite-button'
import { TrackDetailDrawer } from '@/features/music/track-detail-drawer'
import { formatTrackDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PlaybackControls, PlaybackProgress } from './playback-controls'
import { PaginationBar } from '../music/pagination-bar'
import { LyricsDrawer } from './lyrics-drawer'
import { getPlayModeLabel } from './playback-mode'
import { usePlayer } from './player-context'

type ActivePlayerDrawer = 'queue' | 'lyrics' | 'detail' | null

interface GlobalPlayerBarProps {
  user: UserProfileResponse
}

export function GlobalPlayerBar({ user }: GlobalPlayerBarProps) {
  const {
    queue,
    currentIndex,
    currentTrack,
    volume,
    muted,
    playMode,
    setVolume,
    toggleMute,
    cyclePlayMode,
    jumpToIndex,
    removeFromQueue,
    clearQueue,
    closePlayer,
  } = usePlayer()

  const revealCurrent = useCallback((node: HTMLButtonElement | null) => {
    node?.scrollIntoView({ block: 'nearest' })
  }, [])
  const pageSize = 50
  const [queuePage, setQueuePage] = useState(1)
  const start = (Math.min(queuePage, Math.ceil(queue.length / pageSize)) - 1) * pageSize
  const [activeDrawer, setActiveDrawer] = useState<ActivePlayerDrawer>(null)
  const [detailTrackId, setDetailTrackId] = useState<string | null>(null)

  useEffect(() => {
    if (!currentTrack) {
      setActiveDrawer(null)
      setDetailTrackId(null)
    }
  }, [currentTrack])

  if (!currentTrack) return null

  const queueOpen = activeDrawer === 'queue'
  const lyricsOpen = activeDrawer === 'lyrics'
  const detailOpen = activeDrawer === 'detail'

  const displayVolume = muted ? 0 : volume
  const playModeLabel = getPlayModeLabel(playMode)
  const PlayModeIcon =
    playMode === 'repeat-one'
      ? RepeatOneIcon
      : playMode === 'shuffle'
        ? ShuffleIcon
        : RepeatIcon

  const openTrackDetail = (id: string) => {
    setDetailTrackId(id)
    setActiveDrawer('detail')
  }

  return (
    <>
      <div className="@container/player pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] z-20 mx-auto w-full max-w-5xl px-3 sm:px-6 md:sticky md:bottom-4">
        <div
          aria-label="全局试听播放器"
          className="pointer-events-auto grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded-[24px] bg-popover px-4 pt-3.5 pb-1.5 text-popover-foreground shadow-lg/12 ring-1 ring-border/60 @min-[40rem]/player:grid-cols-[minmax(0,1fr)_auto_auto] @min-[40rem]/player:pb-2 @min-[52rem]/player:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @min-[52rem]/player:px-5 @min-[52rem]/player:pb-2.5 dark:shadow-xl/40"
          role="region"
        >
          <div className="col-span-full row-start-2">
            <PlaybackProgress />
          </div>

          <div className="row-start-1 flex min-w-0 items-center gap-2 @min-[26rem]/player:gap-3">
            <button
              aria-label="查看当前曲目详情"
              className="shrink-0 cursor-pointer rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => openTrackDetail(currentTrack.id)}
              type="button"
            >
              <ArtworkImage
                artworkId={currentTrack.artworkId}
                className="size-10 rounded-xl @min-[22rem]/player:size-12"
                thumbnail
                kind="track"
              />
            </button>
            <div className="flex min-w-0 flex-col gap-0.5">
              <button
                className="truncate text-start font-semibold text-foreground text-[15px] outline-none hover:underline focus-visible:underline"
                onClick={() => openTrackDetail(currentTrack.id)}
                title={currentTrack.title}
                type="button"
              >
                {currentTrack.title}
              </button>
              <span
                className="truncate text-muted-foreground text-xs"
                title={currentTrack.displayArtist}
              >
                {currentTrack.displayArtist}
              </span>
            </div>
            <FavoriteButton
              className="hidden shrink-0 @min-[52rem]/player:inline-flex"
              entityId={currentTrack.id}
              entityType="TRACK"
              label={currentTrack.title}
              meta={{ track: currentTrack }}
              size="icon-xs"
            />
          </div>

          <div className="row-start-1">
            <PlaybackControls />
          </div>

          <div className="col-span-full row-start-3 flex items-center justify-center gap-1 text-muted-foreground @min-[40rem]/player:col-span-1 @min-[40rem]/player:col-start-3 @min-[40rem]/player:row-start-1 @min-[40rem]/player:justify-end @max-[20rem]/player:gap-0 max-md:[&_svg]:size-5!">
            <FavoriteButton
              className="@min-[52rem]/player:hidden"
              entityId={currentTrack.id}
              entityType="TRACK"
              label={currentTrack.title}
              meta={{ track: currentTrack }}
              size="icon"
            />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={`播放模式：${playModeLabel}`}
                    onClick={cyclePlayMode}
                    size="icon-sm"
                    type="button"
                    variant={playMode === 'repeat-all' ? 'ghost' : 'secondary'}
                  />
                }
              >
                <PlayModeIcon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipPopup>{playModeLabel}</TooltipPopup>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label="歌词"
                    onClick={() => setActiveDrawer('lyrics')}
                    size="icon-sm"
                    type="button"
                    variant={lyricsOpen ? 'secondary' : 'ghost'}
                  />
                }
              >
                <LyricsIcon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipPopup>歌词</TooltipPopup>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={`播放队列（${queue.length}）`}
                    className="w-auto gap-1 px-2"
                    onClick={() => {
                      setQueuePage(Math.floor(currentIndex / pageSize) + 1)
                      setActiveDrawer('queue')
                    }}
                    size="icon-sm"
                    type="button"
                    variant={queueOpen ? 'secondary' : 'ghost'}
                  />
                }
              >
                <QueueMusicIcon aria-hidden="true" />
                <span className="tabular-nums text-xs">
                  {queue.length}
                </span>
              </TooltipTrigger>
              <TooltipPopup>播放队列（{queue.length}）</TooltipPopup>
            </Tooltip>

            <div className="ms-0.5 hidden items-center gap-1.5 md:flex">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      aria-label={muted || volume === 0 ? '取消静音' : '静音'}
                      onClick={toggleMute}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    />
                  }
                >
                  {muted || volume === 0 ? (
                    <VolumeOffIcon aria-hidden="true" />
                  ) : (
                    <VolumeUpIcon aria-hidden="true" />
                  )}
                </TooltipTrigger>
                <TooltipPopup>
                  {muted || volume === 0 ? '取消静音' : '静音'}
                </TooltipPopup>
              </Tooltip>
              <Slider
                aria-label="音量"
                className="w-16! @min-[48rem]/player:w-20! [&_[data-slot=slider-control]]:min-w-0!"
                max={1}
                min={0}
                onValueChange={(value) => {
                  const nextVal = Array.isArray(value) ? value[0] : value
                  if (typeof nextVal === 'number') setVolume(nextVal)
                }}
                step={0.02}
                value={displayVolume}
              />
            </div>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label="关闭播放器"
                    onClick={closePlayer}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <CloseIcon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipPopup>关闭播放器</TooltipPopup>
            </Tooltip>
          </div>
        </div>
      </div>

      {/* 播放队列抽屉 */}
      <Drawer
        onOpenChange={(open) =>
          setActiveDrawer((prev) =>
            open ? 'queue' : prev === 'queue' ? null : prev,
          )
        }
        open={queueOpen}
        position="right"
      >
        <DrawerPopup showCloseButton variant="inset">
          <DrawerHeader>
            <DrawerTitle>播放队列</DrawerTitle>
            <DrawerDescription className="tabular-nums">
              当前第 {currentIndex + 1} 首{queue.length <= pageSize && `，共 ${queue.length} 首`}
            </DrawerDescription>
            <PaginationBar
              limit={pageSize}
              onPageChange={setQueuePage}
              page={queuePage}
              total={queue.length}
            />
          </DrawerHeader>
          <DrawerPanel key={start}>
            <SegmentedList>
              {queue.slice(start, start + pageSize).map((item, offset) => {
                const index = start + offset
                const isActive = index === currentIndex
                return (
                  <SegmentedListItem
                    className={cn(
                      isActive && 'bg-selected text-selected-foreground',
                    )}
                    key={`${item.id}-${index}`}
                    title={
                      <button
                        className="flex w-full min-w-0 cursor-pointer items-center gap-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
                        aria-current={isActive ? 'true' : undefined}
                        ref={isActive ? revealCurrent : undefined}
                        onClick={() => jumpToIndex(index)}
                        type="button"
                      >
                        <ArtworkImage
                          artworkId={item.artworkId}
                          thumbnail
                          className="size-9 rounded-[10px]"
                          kind="track"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span
                            className={cn(
                              'truncate text-sm',
                              isActive
                                ? 'font-semibold text-selected-foreground'
                                : 'font-medium text-foreground',
                            )}
                          >
                            {item.title}
                          </span>
                          <span
                            className={cn(
                              'truncate font-normal text-xs',
                              isActive
                                ? 'text-selected-foreground/80'
                                : 'text-muted-foreground',
                            )}
                          >
                            {item.displayArtist}
                          </span>
                        </span>
                      </button>
                    }
                    trailing={
                      <span className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'text-xs tabular-nums',
                            isActive
                              ? 'text-selected-foreground/80'
                              : 'text-muted-foreground',
                          )}
                        >
                          {formatTrackDuration(item.durationMs)}
                        </span>
                        <Button
                          aria-label={`移除「${item.title}」`}
                          onClick={() => removeFromQueue(index)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <CloseIcon aria-hidden="true" />
                        </Button>
                      </span>
                    }
                  />
                )
              })}
            </SegmentedList>
          </DrawerPanel>
          <DrawerFooter>
            <Button
              onClick={() => {
                clearQueue()
                setActiveDrawer(null)
              }}
              type="button"
              variant="destructive-outline"
            >
              <DeleteOutlineIcon aria-hidden="true" />
              清空队列
            </Button>
            <DrawerClose render={<Button type="button" variant="ghost" />}>
              关闭
            </DrawerClose>
          </DrawerFooter>
        </DrawerPopup>
      </Drawer>

      <LyricsDrawer
        onOpenChange={(open) =>
          setActiveDrawer((prev) =>
            open ? 'lyrics' : prev === 'lyrics' ? null : prev,
          )
        }
        open={lyricsOpen}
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
