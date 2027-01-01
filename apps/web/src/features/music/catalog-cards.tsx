import { useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import type { AlbumResponse, ArtistResponse } from '@miusk/shared'
import AlbumOutlineIcon from '~icons/material-symbols/album-outline-rounded'
import FavoriteIcon from '~icons/material-symbols/favorite-rounded'
import FavoriteOutlineIcon from '~icons/material-symbols/favorite-outline-rounded'
import PersonOutlineIcon from '~icons/material-symbols/person-outline-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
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
import { toastManager } from '@/components/ui/toast'
import { usePlayer } from '@/features/player/player-context'
import { getUserInitials } from '@/lib/format'
import { cn } from '@/lib/utils'
import { formatApiError, getApiClient } from '@/api/client'
import { ArtworkImage } from './artwork'
import { FavoriteButton } from './favorite-button'
import { useFavorites } from './use-favorites'

interface AlbumCardProps {
  album: AlbumResponse
  className?: string
  priority?: boolean
  onOpenDetail?: (albumId: string) => void
}

export function AlbumCard({ album, className, priority = false, onOpenDetail }: AlbumCardProps) {
  const router = useRouter()
  const { playQueue } = usePlayer()
  const { isFavorited, toggleFavorite } = useFavorites()
  const [loadingPlay, setLoadingPlay] = useState(false)
  const starred = isFavorited('ALBUM', album.id)

  const quickPlay = async () => {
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

  const handleQuickPlay = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    void quickPlay()
  }

  const openDetail = () => {
    onOpenDetail?.(album.id)
    void router.navigate({
      to: '/albums/$albumId',
      params: { albumId: album.id },
      state: onOpenDetail ? { fromAlbums: true } : undefined,
    })
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            className={cn(
              'group flex flex-col gap-2.5 rounded-[20px] bg-card p-2.5 transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)]',
              className,
            )}
            data-album-id={album.id}
          />
        }
      >
        <div className="relative aspect-square w-full overflow-hidden rounded-[14px]">
          <Link
            aria-label={`查看专辑「${album.title}」`}
            className="block size-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => onOpenDetail?.(album.id)}
            params={{ albumId: album.id }}
            state={onOpenDetail ? { fromAlbums: true } : undefined}
            to="/albums/$albumId"
          >
            <ArtworkImage
              artworkId={album.artworkId}
              className="size-full rounded-[14px]"
              kind="album"
              priority={priority}
              size={384}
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

          <FavoriteButton
            className="absolute top-2 end-2 bg-popover/90 backdrop-blur-sm [@media(hover:hover)_and_(pointer:fine)]:opacity-0 transition-opacity duration-200 aria-pressed:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
            entityId={album.id}
            entityType="ALBUM"
            label={album.title}
            meta={{ album }}
            size="icon-xs"
            variant="ghost"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-0.5 px-1 pb-0.5">
          <Link
            className="truncate font-medium text-foreground text-sm outline-none hover:underline focus-visible:underline"
            onClick={() => onOpenDetail?.(album.id)}
            params={{ albumId: album.id }}
            state={onOpenDetail ? { fromAlbums: true } : undefined}
            title={album.title}
            to="/albums/$albumId"
          >
            {album.title}
          </Link>
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
            <span className="truncate" title={album.displayArtist}>
              {album.displayArtist}
            </span>
            {album.year != null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 tabular-nums">{album.year}</span>
              </>
            )}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuPopup>
        <ContextMenuGroup>
          <ContextMenuGroupLabel className="max-w-full truncate">
            {album.title}
          </ContextMenuGroupLabel>
        </ContextMenuGroup>
        <ContextMenuItem onClick={quickPlay}>
          <PlayIcon aria-hidden="true" />
          播放专辑
        </ContextMenuItem>
        <ContextMenuItem onClick={openDetail}>
          <AlbumOutlineIcon aria-hidden="true" />
          查看专辑
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={() => void toggleFavorite('ALBUM', album.id, { album })}
        >
          {starred ? (
            <FavoriteIcon aria-hidden="true" />
          ) : (
            <FavoriteOutlineIcon aria-hidden="true" />
          )}
          {starred ? '取消收藏' : '收藏'}
        </ContextMenuItem>
      </ContextMenuPopup>
    </ContextMenu>
  )
}

export function ArtistGrid({
  artists,
  onOpenArtist,
}: {
  artists: ArtistResponse[]
  onOpenArtist?: (artistId: string) => void
}) {
  const router = useRouter()
  const { playQueue } = usePlayer()
  const { isFavorited, toggleFavorite } = useFavorites()

  const playArtist = async (artist: ArtistResponse) => {
    try {
      const client = await getApiClient()
      const detail = await client.catalog.getArtistDetail(artist.id)
      if (detail.tracks.length === 0) {
        toastManager.add({ title: '该艺术家暂无可播放曲目', type: 'info' })
        return
      }
      playQueue(detail.tracks, 0)
    } catch (error) {
      toastManager.add({
        title: '播放失败',
        description: formatApiError(error),
        type: 'error',
      })
    }
  }

  const openArtist = (artist: ArtistResponse) => {
    onOpenArtist?.(artist.id)
    void router.navigate({
      to: '/artists/$artistId',
      params: { artistId: artist.id },
      state: onOpenArtist ? { fromArtists: true } : undefined,
    })
  }

  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2">
      {artists.map((artist, index) => {
        const starred = isFavorited('ARTIST', artist.id)
        return (
          <ContextMenu key={artist.id}>
            <ContextMenuTrigger
              render={
                <div
                  className="flex min-w-0 items-center rounded-[18px] bg-card pe-2 transition-colors hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)]"
                  data-artist-id={artist.id}
                />
              }
            >
              <Link
                className="flex min-w-0 flex-1 items-center gap-3 rounded-[18px] p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onOpenArtist?.(artist.id)}
                params={{ artistId: artist.id }}
                state={onOpenArtist ? { fromArtists: true } : undefined}
                title={artist.name}
                to="/artists/$artistId"
              >
                <ArtworkImage
                  artworkId={artist.artworkId}
                  className="size-11 font-medium text-sm"
                  fallbackText={getUserInitials(artist.name.split(/[（(]/)[0], artist.name)}
                  kind="artist"
                  priority={index < 4}
                  shape="circle"
                  size={128}
                />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate font-medium text-sm">{artist.name}</span>
                  <span className="truncate text-muted-foreground text-xs tabular-nums">
                    {artist.albumCount > 0 && `${artist.albumCount} 张专辑`}
                    {artist.albumCount > 0 && artist.trackCount > 0 && ' · '}
                    {(artist.trackCount > 0 || !artist.albumCount) && `${artist.trackCount} 首曲目`}
                  </span>
                </span>
              </Link>
              <FavoriteButton
                entityId={artist.id}
                entityType="ARTIST"
                label={artist.name}
                meta={{ artist }}
                size="icon-sm"
                variant="ghost"
              />
            </ContextMenuTrigger>
            <ContextMenuPopup>
              <ContextMenuGroup>
                <ContextMenuGroupLabel className="max-w-full truncate">
                  {artist.name}
                </ContextMenuGroupLabel>
              </ContextMenuGroup>
              <ContextMenuItem onClick={() => void playArtist(artist)}>
                <PlayIcon aria-hidden="true" />
                播放全部曲目
              </ContextMenuItem>
              <ContextMenuItem onClick={() => openArtist(artist)}>
                <PersonOutlineIcon aria-hidden="true" />
                查看艺术家
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() => void toggleFavorite('ARTIST', artist.id, { artist })}
              >
                {starred ? (
                  <FavoriteIcon aria-hidden="true" />
                ) : (
                  <FavoriteOutlineIcon aria-hidden="true" />
                )}
                {starred ? '取消收藏' : '收藏'}
              </ContextMenuItem>
            </ContextMenuPopup>
          </ContextMenu>
        )
      })}
    </div>
  )
}
