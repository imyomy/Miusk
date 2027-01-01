import { Dialog } from '@base-ui/react/dialog'
import { type ReactNode, useState } from 'react'
import type { TrackResponse } from '@miusk/shared'
import ExitFullscreenIcon from '~icons/material-symbols/fullscreen-exit-rounded'
import MoreVertIcon from '~icons/material-symbols/more-vert'
import MyLocationIcon from '~icons/material-symbols/my-location-rounded'
import TranslateIcon from '~icons/material-symbols/translate-rounded'
import { Button } from '@/components/ui/button'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@/components/ui/menu'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { ArtworkImage } from '@/features/music/artwork'
import { cn } from '@/lib/utils'
import { PlaybackControls, PlaybackProgress } from './playback-controls'

const LAYOUT_STORAGE_KEY = 'miusk.lyrics.fullscreen-layout.v1'

type FullscreenLyricsLayout = 'split' | 'stage' | 'gallery'

function isFullscreenLyricsLayout(
  value: unknown,
): value is FullscreenLyricsLayout {
  return value === 'split' || value === 'stage' || value === 'gallery'
}

function readStoredLayout(): FullscreenLyricsLayout {
  if (typeof window === 'undefined') return 'split'
  try {
    const stored = window.localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (isFullscreenLyricsLayout(stored)) return stored
  } catch {
    // Ignore storage read errors in restricted environments.
  }
  return 'split'
}

function writeStoredLayout(layout: FullscreenLyricsLayout): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
  } catch {
    // Ignore storage write errors in restricted environments.
  }
}

interface LyricsExpandedProps {
  open: boolean
  onExit: () => void
  track: TrackResponse | null
  panel: ReactNode
  variantSwitcher: ReactNode
  isSyncedView: boolean
  hasTranslation: boolean
  translations: boolean
  onToggleTranslations: () => void
  onLocateCurrent: () => void
}

function TrackIdentityCompact({
  track,
  className,
}: {
  track: TrackResponse
  className?: string
}) {
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <ArtworkImage
        artworkId={track.artworkId}
        className="size-11 shrink-0 rounded-[12px] shadow-md"
        kind="track"
        thumbnail
      />
      <div className="min-w-0">
        <div
          className="truncate font-semibold text-base leading-tight"
          title={track.title}
        >
          {track.title}
        </div>
        <div
          className="truncate text-muted-foreground text-xs"
          title={track.displayArtist}
        >
          {track.displayArtist}
        </div>
      </div>
    </div>
  )
}

function TrackIdentityText({
  track,
  className,
}: {
  track: TrackResponse
  className?: string
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <div
        className="truncate font-semibold text-lg leading-tight"
        title={track.title}
      >
        {track.title}
      </div>
      <div
        className="mt-0.5 truncate text-muted-foreground text-sm"
        title={track.displayArtist}
      >
        {track.displayArtist}
      </div>
    </div>
  )
}

function ArtworkShowcase({
  track,
  emphasis = 'default',
}: {
  track: TrackResponse
  emphasis?: 'default' | 'gallery'
}) {
  const isGallery = emphasis === 'gallery'
  return (
    <div
      className={cn(
        'flex w-full min-w-0 flex-col gap-5',
        isGallery ? 'max-w-[min(46dvh,25rem)]' : 'max-w-[min(44dvh,24rem)]',
      )}
    >
      <ArtworkImage
        artworkId={track.artworkId}
        className="aspect-square w-full rounded-[24px] shadow-2xl/25"
        kind="track"
      />
      <div className="min-w-0 text-start">
        <div
          className={cn(
            'truncate font-semibold tracking-tight',
            isGallery ? 'text-2xl xl:text-3xl' : 'text-2xl',
          )}
          title={track.title}
        >
          {track.title}
        </div>
        <div
          className={cn(
            'mt-1 truncate text-muted-foreground',
            isGallery ? 'text-base' : 'text-sm',
          )}
          title={track.displayArtist}
        >
          {track.displayArtist}
        </div>
      </div>
    </div>
  )
}

export function LyricsExpanded({
  open,
  onExit,
  track,
  panel,
  variantSwitcher,
  isSyncedView,
  hasTranslation,
  translations,
  onToggleTranslations,
  onLocateCurrent,
}: LyricsExpandedProps) {
  const [layout, setLayout] = useState<FullscreenLyricsLayout>(() =>
    readStoredLayout(),
  )

  const handleLayoutChange = (nextValue: unknown) => {
    if (!isFullscreenLyricsLayout(nextValue)) return
    setLayout(nextValue)
    writeStoredLayout(nextValue)
  }

  const actionButtons = (menuSide: 'top' | 'bottom') => (
    <div className="flex shrink-0 items-center gap-1">
      {isSyncedView && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label="定位当前行"
                className="text-muted-foreground hover:text-foreground"
                onClick={onLocateCurrent}
                size="icon"
                type="button"
                variant="ghost"
              />
            }
          >
            <MyLocationIcon aria-hidden="true" className="size-5" />
          </TooltipTrigger>
          <TooltipPopup>定位当前行</TooltipPopup>
        </Tooltip>
      )}
      {hasTranslation && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label="显示译文"
                aria-pressed={translations}
                className={cn(!translations && 'text-muted-foreground')}
                onClick={onToggleTranslations}
                size="icon"
                type="button"
                variant={translations ? 'secondary' : 'ghost'}
              />
            }
          >
            <TranslateIcon aria-hidden="true" className="size-5" />
          </TooltipTrigger>
          <TooltipPopup>显示译文</TooltipPopup>
        </Tooltip>
      )}
      <Menu>
        <MenuTrigger
          render={
            <Button
              aria-label="布局选项"
              className="text-muted-foreground hover:text-foreground"
              size="icon"
              title="布局选项"
              type="button"
              variant="ghost"
            />
          }
        >
          <MoreVertIcon aria-hidden="true" className="size-5" />
        </MenuTrigger>
        <MenuPopup align="end" side={menuSide}>
          <MenuGroup>
            <MenuGroupLabel>全屏布局</MenuGroupLabel>
            <MenuRadioGroup onValueChange={handleLayoutChange} value={layout}>
              <MenuRadioItem closeOnClick value="split">
                双栏
              </MenuRadioItem>
              <MenuRadioItem closeOnClick value="stage">
                专注歌词
              </MenuRadioItem>
              <MenuRadioItem closeOnClick value="gallery">
                画册
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuGroup>
        </MenuPopup>
      </Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label="退出全屏"
              onClick={onExit}
              size="icon"
              type="button"
              variant="ghost"
            />
          }
        >
          <ExitFullscreenIcon aria-hidden="true" className="size-6" />
        </TooltipTrigger>
        <TooltipPopup>退出全屏</TooltipPopup>
      </Tooltip>
    </div>
  )

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(visible) => {
        if (!visible) onExit()
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup data-slot="dialog-popup" className="lyrics-expanded fixed inset-0 z-50 flex min-h-0 flex-col text-foreground outline-none">
          <Dialog.Title className="sr-only">
            {track?.title ?? '歌词'}
          </Dialog.Title>
          <Dialog.Description className="sr-only">
            {track ? track.displayArtist : '未选择曲目'}
          </Dialog.Description>

          <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col">
            {layout !== 'gallery' && (
              <header className="desktop-drag flex min-h-14 shrink-0 items-center justify-between gap-3 pe-[var(--desktop-native-titlebar-right,0px)] pt-4 pb-2">
                <div className="min-w-0 flex-1">
                  {layout === 'stage' && track && (
                    <TrackIdentityCompact className="max-w-md" track={track} />
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {variantSwitcher}
                  {actionButtons('bottom')}
                </div>
              </header>
            )}

            {layout === 'split' && (
              <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-x-[clamp(3rem,5vw,5rem)]">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:order-2">
                  {track && (
                    <TrackIdentityText
                      className="shrink-0 pt-1 pb-2 lg:hidden"
                      track={track}
                    />
                  )}
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden py-1">
                    {panel}
                  </div>
                </div>

                <div className="flex shrink-0 flex-col justify-center pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] lg:order-1 lg:min-w-0 lg:pb-0">
                  <div className="mx-auto flex w-full flex-col gap-1 lg:max-w-[min(44dvh,24rem)] lg:gap-5">
                    {track && (
                      <div className="hidden min-w-0 lg:block">
                        <ArtworkShowcase track={track} />
                      </div>
                    )}
                    <div className="flex flex-col gap-1 pt-2 lg:gap-2 lg:pt-0">
                      <PlaybackProgress key={track?.id} />
                      <PlaybackControls />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {layout === 'stage' && (
              <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
                <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-hidden py-1">
                  {panel}
                </div>
                <footer className="mx-auto mt-3 mb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] flex w-full max-w-2xl shrink-0 flex-col-reverse gap-1 rounded-[24px] bg-card/75 px-4 py-2.5 shadow-xl/15 backdrop-blur-xl sm:flex-row sm:items-center sm:gap-4 sm:px-5">
                  <PlaybackControls className="shrink-0" />
                  <PlaybackProgress
                    className="min-w-0 flex-1"
                    key={track?.id}
                  />
                </footer>
              </div>
            )}

            {layout === 'gallery' && (
              <>
                <div className="desktop-drag h-5 shrink-0" />
                <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-x-[clamp(3rem,5vw,5rem)]">
                  <div className="hidden min-w-0 flex-col items-center justify-center lg:flex">
                    {track && (
                      <ArtworkShowcase emphasis="gallery" track={track} />
                    )}
                  </div>
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    {track && (
                      <TrackIdentityText
                        className="shrink-0 pb-2 lg:hidden"
                        track={track}
                      />
                    )}
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden py-1">
                      {panel}
                    </div>
                  </div>
                </div>
                <footer className="mt-3 flex shrink-0 flex-col gap-2 border-foreground/8 border-t pt-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]">
                  <PlaybackProgress key={track?.id} />
                  <div className="flex flex-wrap items-center justify-between gap-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                    <div className="min-w-0 justify-self-start">
                      {variantSwitcher}
                    </div>
                    <PlaybackControls />
                    <div className="justify-self-end">
                      {actionButtons('top')}
                    </div>
                  </div>
                </footer>
              </>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
