import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError } from '@miusk/shared'
import type { AlbumResponse, ArtistResponse } from '@miusk/shared'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import { Button } from '@/components/ui/button'
import { toastManager } from '@/components/ui/toast'
import { usePlayer } from '@/features/player/player-context'
import { formatClientError, getUserInitials } from '@/lib/format'
import { cn } from '@/lib/utils'
import { getAlbumDetailFn } from '@/server/catalog.functions'
import { ArtworkImage } from './artwork'
import { FavoriteButton } from './favorite-button'

interface AlbumCardProps {
  album: AlbumResponse
  className?: string
  priority?: boolean
  onOpenDetail?: (albumId: string) => void
}

export function AlbumCard({ album, className, priority = false, onOpenDetail }: AlbumCardProps) {
  const { playQueue } = usePlayer()
  const fetchAlbum = useServerFn(getAlbumDetailFn)
  const [loadingPlay, setLoadingPlay] = useState(false)

  const handleQuickPlay = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (loadingPlay) return
    setLoadingPlay(true)
    try {
      const result = await fetchAlbum({ data: { id: album.id } })
      if (!result.ok) {
        toastManager.add({
          title: '播放失败',
          description: formatLibraryError(result.error),
          type: 'error',
        })
        return
      }
      if (result.data.tracks.length === 0) {
        toastManager.add({ title: '该专辑暂无可播放曲目', type: 'info' })
        return
      }
      playQueue(result.data.tracks, 0)
    } catch (error) {
      toastManager.add({
        title: '播放失败',
        description: formatClientError(error, '无法读取专辑曲目'),
        type: 'error',
      })
    } finally {
      setLoadingPlay(false)
    }
  }

  return (
    <div
      className={cn(
        'group flex flex-col gap-2.5 rounded-[20px] bg-card p-2.5 transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)]',
        className,
      )}
      data-album-id={album.id}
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
    </div>
  )
}

export function ArtistGrid({
  artists,
  onOpenArtist,
}: {
  artists: ArtistResponse[]
  onOpenArtist?: (artistId: string) => void
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2">
      {artists.map((artist, index) => (
        <div
          key={artist.id}
          className="flex min-w-0 items-center rounded-[18px] bg-card pe-2 transition-colors hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)]"
          data-artist-id={artist.id}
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
        </div>
      ))}
    </div>
  )
}
