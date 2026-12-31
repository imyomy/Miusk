import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import type {
  PlayedAlbumResponse,
  PlayedTrackResponse,
  TrackResponse,
} from '@miusk/shared'
import ChevronRightIcon from '~icons/material-symbols/chevron-right-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import { AlbumIcon, TrackIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  SegmentedList,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { toastManager } from '@/components/ui/toast'
import { ArtworkImage } from '@/features/music/artwork'
import { usePlayer } from '@/features/player/player-context'
import {
  formatShortDateTime,
  formatTrackDuration,
} from '@/lib/format'
import { PlayedTrackTitle } from '@/features/music/played-track-title'
import { formatApiError, getApiClient } from '@/api/client'

type ListeningKind = 'tracks' | 'albums'
type ListeningMode = 'recent' | 'frequent'

interface ListeningOverviewProps {
  recentTracks: PlayedTrackResponse[]
  recentAlbums: PlayedAlbumResponse[]
  frequentTracks: PlayedTrackResponse[]
  frequentAlbums: PlayedAlbumResponse[]
  canReadLibrary: boolean
  hasLibraryTracks: boolean
  onSelectTrack: (trackId: string, queue: TrackResponse[]) => void
}

export function ListeningOverview({
  recentTracks,
  recentAlbums,
  frequentTracks,
  frequentAlbums,
  canReadLibrary,
  hasLibraryTracks,
  onSelectTrack,
}: ListeningOverviewProps) {
  const [recentKind, setRecentKind] = useState<ListeningKind>('tracks')
  const [frequentKind, setFrequentKind] = useState<ListeningKind>('tracks')

  const hasAnyHistory =
    recentTracks.length > 0 ||
    recentAlbums.length > 0 ||
    frequentTracks.length > 0 ||
    frequentAlbums.length > 0

  const reportsLink = canReadLibrary && (
    <Link className="inline-flex items-center gap-1 rounded-md text-muted-foreground text-xs hover:text-primary focus-visible:ring-2 focus-visible:ring-ring" to="/reports">
      聆听报告
      <ChevronRightIcon aria-hidden="true" className="size-3.5" />
    </Link>
  )

  if (!hasAnyHistory) {
    return (
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium text-base text-primary">听歌记录</h2>
          {reportsLink}
        </div>
        <div className="rounded-[20px] bg-card">
          <Empty className="py-10 md:py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TrackIcon />
              </EmptyMedia>
              <EmptyTitle className="text-base">暂无播放记录</EmptyTitle>
            </EmptyHeader>
            {hasLibraryTracks && (
              <EmptyContent>
                <Button
                  render={<Link to="/tracks" />}
                  size="sm"
                  variant="secondary"
                >
                  浏览曲目
                </Button>
              </EmptyContent>
            )}
          </Empty>
        </div>
      </section>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <ListeningColumn
        albums={recentAlbums}
        kind={recentKind}
        mode="recent"
        onKindChange={setRecentKind}
        onSelectTrack={onSelectTrack}
        reportsLink={reportsLink}
        title="最近播放"
        tracks={recentTracks}
      />
      <ListeningColumn
        albums={frequentAlbums}
        kind={frequentKind}
        mode="frequent"
        onKindChange={setFrequentKind}
        onSelectTrack={onSelectTrack}
        title="常听"
        tracks={frequentTracks}
      />
    </div>
  )
}

interface ListeningColumnProps {
  reportsLink?: React.ReactNode
  title: string
  mode: ListeningMode
  kind: ListeningKind
  onKindChange: (kind: ListeningKind) => void
  tracks: PlayedTrackResponse[]
  albums: PlayedAlbumResponse[]
  onSelectTrack: (trackId: string, queue: TrackResponse[]) => void
}

function ListeningColumn({
  reportsLink,
  title,
  mode,
  kind,
  onKindChange,
  tracks,
  albums,
  onSelectTrack,
}: ListeningColumnProps) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-medium text-base text-primary">{title}</h2>
          {reportsLink}
        </div>
        <ConnectedButtonGroup<ListeningKind>
          aria-label={`${title}维度`}
          onValueChange={(value) => onKindChange(value)}
          size="sm"
          value={kind}
        >
          <ConnectedButtonGroupItem value="tracks">
            曲目
          </ConnectedButtonGroupItem>
          <ConnectedButtonGroupItem value="albums">
            专辑
          </ConnectedButtonGroupItem>
        </ConnectedButtonGroup>
      </div>

      {kind === 'tracks' ? (
        <PlayedTrackList
          items={tracks}
          mode={mode}
          onSelectTrack={onSelectTrack}
        />
      ) : (
        <PlayedAlbumGrid items={albums} mode={mode} />
      )}
    </section>
  )
}

function PlayedTrackList({
  items,
  mode,
  onSelectTrack,
}: {
  items: PlayedTrackResponse[]
  mode: ListeningMode
  onSelectTrack: (trackId: string, queue: TrackResponse[]) => void
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-[20px] bg-card">
        <Empty className="py-10 md:py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TrackIcon />
            </EmptyMedia>
            <EmptyTitle className="text-base">暂无曲目播放记录</EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  const queue: TrackResponse[] = items.map((item) => item.track)

  return (
    <SegmentedList>
      {items.map((item) => {
        const { track } = item
        return (
          <SegmentedListItem
            className="group"
            key={track.id}
            title={
              <PlayedTrackTitle
                albumTitle={item.albumTitle}
                onSelectTrack={onSelectTrack}
                queue={queue}
                track={track}
              />
            }
            trailing={
              <span className="flex items-center gap-2.5 whitespace-nowrap text-xs tabular-nums">
                {mode === 'frequent' ? (
                  <>
                    <span className="font-medium text-foreground">
                      {item.playCount.toLocaleString('zh-CN')} 次
                    </span>
                    <span className="hidden text-muted-foreground sm:inline">
                      {formatTrackDuration(track.durationMs)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-muted-foreground">
                      {formatShortDateTime(item.lastPlayedAt)}
                    </span>
                    <span className="hidden text-muted-foreground sm:inline">
                      {formatTrackDuration(track.durationMs)}
                    </span>
                  </>
                )}
              </span>
            }
          />
        )
      })}
    </SegmentedList>
  )
}

function PlayedAlbumGrid({
  items,
  mode,
}: {
  items: PlayedAlbumResponse[]
  mode: ListeningMode
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-[20px] bg-card">
        <Empty className="py-10 md:py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlbumIcon />
            </EmptyMedia>
            <EmptyTitle className="text-base">暂无专辑播放记录</EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {items.map((item) => (
        <PlayedAlbumCard item={item} key={item.album.id} mode={mode} />
      ))}
    </div>
  )
}

function PlayedAlbumCard({
  item,
  mode,
}: {
  item: PlayedAlbumResponse
  mode: ListeningMode
}) {
  const { album } = item
  const { playQueue } = usePlayer()
  const [loadingPlay, setLoadingPlay] = useState(false)

  const handleQuickPlay = async (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault()
    event.stopPropagation()
    if (loadingPlay) return
    setLoadingPlay(true)
    try {
      const client = await getApiClient()
      const detail = await client.catalog.getAlbumDetail(album.id)
      if (detail.tracks.length === 0) {
        toastManager.add({ title: '该专辑暂无可播放曲目', type: 'info' })
        return
      }
      playQueue(detail.tracks, 0)
    } catch (error) {
      toastManager.add({
        title: '播放失败',
        description: formatApiError(error),
        type: 'error',
      })
    } finally {
      setLoadingPlay(false)
    }
  }

  const statText =
    mode === 'frequent'
      ? `${item.playCount.toLocaleString('zh-CN')} 次播放`
      : formatShortDateTime(item.lastPlayedAt)

  return (
    <div className="group flex flex-col gap-2 rounded-[20px] bg-card p-2.5 transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)]">
      <div className="relative aspect-square w-full overflow-hidden rounded-[14px]">
        <Link
          aria-label={`查看专辑「${album.title}」`}
          className="block size-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          params={{ albumId: album.id }}
          to="/albums/$albumId"
        >
          <ArtworkImage
            artworkId={album.artworkId}
            className="size-full rounded-[14px]"
            kind="album"
          />
        </Link>
        <Button
          aria-label={`播放专辑「${album.title}」`}
          className="absolute end-2 bottom-2 shadow-lg/20 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:pointer-events-auto group-focus-within:pointer-events-auto transition-[opacity,translate,border-radius] duration-200 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100"
          loading={loadingPlay}
          onClick={handleQuickPlay}
          size="icon-sm"
          type="button"
        >
          <PlayIcon aria-hidden="true" />
        </Button>
      </div>

      <div className="flex min-w-0 flex-col gap-0.5 px-1 pb-0.5">
        <Link
          className="truncate font-medium text-foreground text-sm outline-none hover:underline focus-visible:underline"
          params={{ albumId: album.id }}
          title={album.title}
          to="/albums/$albumId"
        >
          {album.title}
        </Link>
        <span
          className="truncate text-muted-foreground text-xs"
          title={album.displayArtist}
        >
          {album.displayArtist}
        </span>
        <span className="truncate text-muted-foreground/85 text-xs tabular-nums">
          {statText}
        </span>
      </div>
    </div>
  )
}
