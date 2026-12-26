import { useEffect, useState } from 'react'
import type { UserProfileResponse } from '@miusk/shared'
import CollapseIcon from '~icons/material-symbols/expand-more-rounded'
import ExpandIcon from '~icons/material-symbols/expand-less-rounded'
import LyricsIcon from '~icons/material-symbols/lyrics-outline-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import RepeatIcon from '~icons/material-symbols/repeat-rounded'
import RepeatOneIcon from '~icons/material-symbols/repeat-one-rounded'
import ShuffleIcon from '~icons/material-symbols/shuffle-rounded'
import VolumeOffIcon from '~icons/material-symbols/volume-off-rounded'
import VolumeUpIcon from '~icons/material-symbols/volume-up-rounded'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { ArtworkImage } from '@/features/music/artwork'
import { FavoriteButton } from '@/features/music/favorite-button'
import { TrackDetailDrawer } from '@/features/music/track-detail-drawer'
import { cn } from '@/lib/utils'
import { PlaybackControls, PlaybackProgress } from './playback-controls'
import { QueueDrawer } from './queue-drawer'
import { LyricsDrawer } from './lyrics-drawer'
import { getPlayModeLabel } from './playback-mode'
import { usePlayer } from './player-context'

type ActivePlayerDrawer = 'queue' | 'fullscreen' | 'lyrics' | 'detail' | null

interface GlobalPlayerBarProps {
  user: UserProfileResponse
}

export function GlobalPlayerBar({ user }: GlobalPlayerBarProps) {
  const {
    queue,
    currentTrack,
    volume,
    muted,
    playMode,
    setVolume,
    toggleMute,
    cyclePlayMode,
  } = usePlayer()

  const [collapsed, setCollapsed] = useState(false)
  const [activeDrawer, setActiveDrawer] = useState<ActivePlayerDrawer>(null)
  const [detailTrackId, setDetailTrackId] = useState<string | null>(null)

  useEffect(() => {
    if (!currentTrack) {
      setActiveDrawer(null)
      setDetailTrackId(null)
      setCollapsed(false)
    }
  }, [currentTrack])

  if (!currentTrack) return null

  const queueOpen = activeDrawer === 'queue'
  const lyricsOpen = activeDrawer === 'lyrics' || activeDrawer === 'fullscreen'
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
          className={cn(
            'pointer-events-auto grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded-[24px] bg-popover px-4 pt-3.5 pb-1.5 text-popover-foreground shadow-lg/12 ring-1 ring-border/60 @min-[40rem]/player:grid-cols-[minmax(0,1fr)_auto_auto] @min-[40rem]/player:pb-2 @min-[52rem]/player:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @min-[52rem]/player:px-5 @min-[52rem]/player:pb-2.5 dark:shadow-xl/40',
            collapsed && 'mx-auto max-w-lg grid-cols-[minmax(0,1fr)_auto_auto]! gap-x-1 py-2! px-2!',
          )}
          role="region"
        >
          <div hidden={collapsed} className="col-span-full row-start-2">
            <PlaybackProgress key={currentTrack.id} />
          </div>

          <div className="row-start-1 flex min-w-0 items-center gap-2 @min-[26rem]/player:gap-3">
            <button
              aria-label="全屏播放"
              title="全屏播放"
              className="shrink-0 cursor-pointer rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setActiveDrawer('fullscreen')}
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
              className={cn('hidden shrink-0', !collapsed && '@min-[52rem]/player:inline-flex')}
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

          {collapsed && (
            <Button aria-label="展开播放器" variant="ghost" size="icon" onClick={() => setCollapsed(false)}>
              <ExpandIcon />
            </Button>
          )}
          <div className={cn(
            'col-span-full row-start-3 flex items-center justify-center gap-1 text-muted-foreground @min-[40rem]/player:col-span-1 @min-[40rem]/player:col-start-3 @min-[40rem]/player:row-start-1 @min-[40rem]/player:justify-end @max-[20rem]/player:gap-0 max-md:[&_svg]:size-5!',
            collapsed && 'hidden!',
          )}>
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
                    onClick={() => setActiveDrawer('queue')}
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
                    aria-label="收起播放器"
                    onClick={() => setCollapsed(true)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <CollapseIcon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipPopup>收起播放器</TooltipPopup>
            </Tooltip>
          </div>
        </div>
      </div>

      <QueueDrawer
        open={queueOpen}
        onOpenChange={(open) => setActiveDrawer(open ? 'queue' : null)}
      />

      <LyricsDrawer
        open={lyricsOpen}
        fullscreen={activeDrawer === 'fullscreen'}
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
