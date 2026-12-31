import {useEffect, useMemo, useRef, useState} from 'react'
import {keepPreviousData, useQuery} from '@tanstack/react-query'
import FullscreenIcon from '~icons/material-symbols/fullscreen-rounded'
import MyLocationIcon from '~icons/material-symbols/my-location-rounded'
import TranslateIcon from '~icons/material-symbols/translate-rounded'
import {
  Lyrics,
  type LyricsHandle,
  buildLyricsTimeline,
  parseLyrics,
} from '@miusk/lyrics'
import AlertCircleIcon from '~icons/material-symbols/error-outline-rounded'
import LyricsIcon from '~icons/material-symbols/lyrics-outline-rounded'
import {Alert, AlertDescription} from '@/components/ui/alert'
import {Button} from '@/components/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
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
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {ScrollArea} from '@/components/ui/scroll-area'
import {Skeleton} from '@/components/ui/skeleton'
import {Tooltip, TooltipPopup, TooltipTrigger} from '@/components/ui/tooltip'
import {buildLyricsVariantLabels, formatLyricsMeta} from '@/lib/format'
import {cn} from '@/lib/utils'
import {callApi} from '@/api/client'
import {ArtworkImage} from '@/features/music/artwork'
import {LyricsExpanded} from './lyrics-expanded'
import {usePlayer} from './player-context'

interface LyricsDrawerProps {
  fullscreen: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function LyricsDrawer({open, fullscreen, onOpenChange}: LyricsDrawerProps) {
  const {currentTrack, duration, seek, getAudioElement} = usePlayer()
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [expandedDrawer, setExpanded] = useState(false)
  const expanded = fullscreen || expandedDrawer
  const exitFullscreen = () => fullscreen ? onOpenChange(false) : setExpanded(false)
  const [translations, setTranslations] = useState(true)
  const lyricsRef = useRef<LyricsHandle>(null)

  const query = useQuery({
    queryKey: ['track-lyrics', currentTrack?.id],
    queryFn: async () => {
      if (!currentTrack?.id) return []
      const data = await callApi((client) => client.catalog.getTrackLyrics(currentTrack.id))
      return data.lyrics
    },
    enabled: open && Boolean(currentTrack?.id),
    placeholderData: keepPreviousData,
  })

  const variants = query.data ?? []
  const staleLyrics = query.isPlaceholderData

  // Reset selected variant when track changes.
  useEffect(() => {
    setSelectedId(null)
  }, [currentTrack?.id])

  const parsedVariants = useMemo(
    () =>
      variants.map((item) => ({
        item,
        parsed: parseLyrics(item.content, item.isSynced),
      })),
    [variants],
  )

  const variantLabels = useMemo(
    () =>
      buildLyricsVariantLabels(
        parsedVariants.map((entry) => ({
          lyrics: entry.item,
          isWordSynced: entry.parsed.isWordSynced,
        })),
      ),
    [parsedVariants],
  )

  const activeEntry = useMemo(() => {
    if (parsedVariants.length === 0) return null
    if (selectedId) {
      const found = parsedVariants.find((entry) => entry.item.id === selectedId)
      if (found) return found
    }
    return (
      parsedVariants.find((entry) => entry.item.isPrimary) ?? parsedVariants[0]
    )
  }, [parsedVariants, selectedId])

  const activeVariant = activeEntry?.item ?? null
  const parsed = activeEntry?.parsed ?? null

  const stableTrackDurationMs =
    currentTrack && currentTrack.durationMs > 0
      ? currentTrack.durationMs
      : duration > 0
        ? Math.round(duration * 1000)
        : 0

  const lines = useMemo(() => {
    if (!parsed || !parsed.isSynced) return []
    return buildLyricsTimeline(parsed.lines, stableTrackDurationMs)
  }, [parsed, stableTrackDurationMs])

  const hasTranslation = useMemo(
    () => lines.some((line) => line.translation),
    [lines],
  )

  const variantMeta =
    activeVariant && parsed
      ? formatLyricsMeta(activeVariant, {
        isWordSynced: parsed.isWordSynced,
        offsetMs: parsed.offsetMs,
      })
      : null

  const isSyncedView = Boolean(
    currentTrack &&
    !query.isLoading &&
    !query.isError &&
    activeVariant &&
    parsed?.isSynced &&
    lines.length > 0,
  )

  useEffect(() => {
    if (!open) setExpanded(false)
  }, [open])

  const variantSwitcher =
    parsedVariants.length > 1 && activeVariant ? (
      <ConnectedButtonGroup
        aria-label="歌词版本"
        className={cn('max-w-full overflow-x-auto', !expanded && 'mt-2 self-start')}
        onValueChange={(nextValue) => {
          if (typeof nextValue === 'string') setSelectedId(nextValue)
        }}
        size="sm"
        value={activeVariant.id}
      >
        {parsedVariants.map((entry, index) => (
          <ConnectedButtonGroupItem key={entry.item.id} value={entry.item.id}>
            {variantLabels[index]}
          </ConnectedButtonGroupItem>
        ))}
      </ConnectedButtonGroup>
    ) : null

  const header = (
    <>
      <div className="flex items-center gap-2 pe-9">
        <div className="min-w-0 flex-1">
          <DrawerTitle className="truncate font-heading font-semibold leading-tight">
            歌词
          </DrawerTitle>
          <DrawerDescription className="mt-1 truncate text-muted-foreground text-sm">
            {currentTrack
              ? `${currentTrack.title} · ${currentTrack.displayArtist}`
              : '未选择曲目'}
          </DrawerDescription>
        </div>
        <Button
          aria-label="全屏歌词"
          className="-mt-2 ms-auto self-start"
          size="icon"
          variant="ghost"
          onClick={() => setExpanded(true)}
        >
          <FullscreenIcon className="size-6"/>
        </Button>
      </div>
      {variantSwitcher}
    </>
  )
  const loadingSkeleton = (
    <div className="flex flex-col gap-3 py-2">
      <Skeleton className="h-7 w-4/5 rounded-xl"/>
      <Skeleton className="h-7 w-3/5 rounded-xl"/>
      <Skeleton className="h-7 w-11/12 rounded-xl"/>
      <Skeleton className="h-7 w-2/3 rounded-xl"/>
      <Skeleton className="h-7 w-3/4 rounded-xl"/>
    </div>
  )
  const panel = (
    <>
      {!currentTrack ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LyricsIcon aria-hidden="true"/>
            </EmptyMedia>
            <EmptyTitle>当前没有播放曲目</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : query.isLoading ? (
        loadingSkeleton
      ) : query.isError ? (
        <Alert variant="error">
          <AlertCircleIcon aria-hidden="true"/>
          <AlertDescription>
            {query.error instanceof Error
              ? query.error.message
              : '加载歌词失败'}
          </AlertDescription>
        </Alert>
      ) : !activeVariant || !parsed || !parsed.plainText.trim() ? (
        <Empty>
          <EmptyHeader>
            {expanded && currentTrack && (
              <ArtworkImage
                artworkId={currentTrack.artworkId}
                className="mb-4 size-[min(72vw,42dvh)] rounded-[7%] shadow-lg lg:hidden"
                kind="track"
              />
            )}
            <EmptyMedia variant="icon" className={expanded ? 'hidden lg:flex' : undefined}>
              <LyricsIcon aria-hidden="true"/>
            </EmptyMedia>
            <EmptyTitle>暂无歌词</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : isSyncedView && currentTrack ? (
        open ? (
          <div
            aria-busy={staleLyrics || undefined}
            className="relative flex min-h-0 flex-1 flex-col"
            style={{ position: 'relative' }}
          >
            <div
              aria-hidden={staleLyrics || undefined}
              className={cn(
                'flex min-h-0 flex-1 flex-col',
                staleLyrics && 'pointer-events-none opacity-0',
              )}
              inert={staleLyrics || undefined}
              style={staleLyrics ? { pointerEvents: 'none' } : undefined}
            >
              <Lyrics
                ref={lyricsRef}
                lines={lines}
                showTranslation={translations}
                audio={getAudioElement}
                onSeek={staleLyrics ? () => {} : seek}
              />
            </div>
            {staleLyrics && (
              <div
                className="absolute inset-0"
                style={{ position: 'absolute', inset: 0 }}
              >
                {loadingSkeleton}
              </div>
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 rounded-[20px] bg-background"/>
        )
      ) : staleLyrics ? (
        loadingSkeleton
      ) : (
        <ScrollArea
          data-base-ui-swipe-ignore
          overscrollContain
          scrollFade
          className="lyrics-plain relative min-h-0 flex-1 touch-pan-y rounded-[20px] bg-background font-sans text-foreground text-sm leading-loose **:data-[slot=scroll-area-viewport]:touch-pan-y"
        >
          <div className="whitespace-pre-wrap wrap-break-word px-4 py-4 in-[.lyrics-expanded]:px-0">
            {parsed.plainText}
          </div>
        </ScrollArea>
      )}
    </>
  )
  const footer = (
    <>
      <span className="truncate text-muted-foreground text-xs">
        {variantMeta ?? ''}
      </span>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {isSyncedView && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label="定位当前行"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => lyricsRef.current?.scrollToCurrent()}
                  size="icon"
                  type="button"
                  variant="ghost"
                />
              }
            >
              <MyLocationIcon aria-hidden="true" className="size-5"/>
            </TooltipTrigger>
            <TooltipPopup>定位当前行</TooltipPopup>
          </Tooltip>
        )}
        {hasTranslation && (
          <Button
            aria-label="显示译文"
            aria-pressed={translations}
            className={cn(!translations && 'text-muted-foreground')}
            size="icon"
            type="button"
            variant={translations ? 'secondary' : 'ghost'}
            onClick={() => setTranslations((value) => !value)}
          >
            <TranslateIcon aria-hidden="true" className="size-5"/>
          </Button>
        )}
        {!expanded && (
          <DrawerClose render={<Button type="button" variant="ghost"/>}>
            关闭
          </DrawerClose>
        )}
      </div>
    </>
  )

  if (expanded) {
    return (
      <LyricsExpanded
        hasTranslation={hasTranslation}
        isSyncedView={isSyncedView}
        onExit={exitFullscreen}
        onLocateCurrent={() => lyricsRef.current?.scrollToCurrent()}
        onToggleTranslations={() => setTranslations((value) => !value)}
        open={open}
        panel={panel}
        track={currentTrack}
        translations={translations}
        variantSwitcher={variantSwitcher}
      />
    )
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} position="right">
      <DrawerPopup showCloseButton variant="inset">
        <DrawerHeader>{header}</DrawerHeader>
        <DrawerPanel
          data-base-ui-swipe-ignore
          className="flex min-h-0 flex-1 touch-pan-y flex-col overflow-hidden"
          scrollable={false}
        >
          {panel}
        </DrawerPanel>
        <DrawerFooter className="flex-row items-center justify-between">
          {footer}
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}
