import { useEffect, useState } from 'react'
import {
  AlbumIcon,
  ArtistIcon,
  PlaylistIcon,
  TrackIcon,
} from '@/components/icons'
import { artworkUrl } from '@/lib/artwork-url'
import type { ArtworkSize } from '@/lib/artwork-url'
import { cn } from '@/lib/utils'

type ArtworkFallbackKind = 'album' | 'artist' | 'track' | 'playlist'

interface ArtworkImageProps {
  artworkId?: string | null
  thumbnail?: boolean
  size?: ArtworkSize
  priority?: boolean
  alt?: string
  kind?: ArtworkFallbackKind
  shape?: 'square' | 'circle'
  className?: string
  fallbackText?: string
  iconClassName?: string
}

export function ArtworkImage({
  artworkId,
  thumbnail = false,
  size,
  priority = false,
  alt = '',
  kind = 'album',
  shape = 'square',
  className,
  fallbackText,
  iconClassName,
}: ArtworkImageProps) {
  const [failed, setFailed] = useState(false)
  const resolvedSize = size ?? (thumbnail ? 128 : null)

  useEffect(() => {
    setFailed(false)
  }, [artworkId, resolvedSize])

  const shapeClass = shape === 'circle' ? 'rounded-full' : 'rounded-[12px]'

  if (!artworkId || failed) {
    const FallbackIcon =
      kind === 'artist'
        ? ArtistIcon
        : kind === 'track'
          ? TrackIcon
          : kind === 'playlist'
            ? PlaylistIcon
            : AlbumIcon
    return (
      <span
        aria-hidden={alt ? undefined : 'true'}
        className={cn(
          'flex shrink-0 items-center justify-center bg-secondary text-muted-foreground/75',
          shapeClass,
          className,
        )}
      >
        {fallbackText ?? (
          <FallbackIcon className={cn('size-1/2 max-h-12 max-w-12', iconClassName)} />
        )}
      </span>
    )
  }

  return (
    <img
      alt={alt}
      className={cn(
        'shrink-0 bg-muted object-cover',
        shapeClass,
        className,
      )}
      decoding="async"
      draggable={false}
      fetchPriority={priority ? 'high' : undefined}
      loading={priority ? 'eager' : 'lazy'}
      onError={() => setFailed(true)}
      src={artworkUrl(artworkId, resolvedSize)}
    />
  )
}
