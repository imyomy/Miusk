import { useCallback, useEffect, useRef, useState } from 'react'
import { AlbumIcon, ArtistIcon, PlaylistIcon, TrackIcon } from '@/components/icons'
import { useImage } from '@/api/use-image'
import { useApiClient } from '@/api/use-connection'
import type { ArtworkSize } from '@miusk/api-client'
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
  const client = useApiClient()
  const resolvedSize = size ?? (thumbnail ? 128 : null)
  const key = artworkId ? `${artworkId}:${resolvedSize ?? 'original'}` : null
  const [nearKey, setNearKey] = useState<string | null>(null)
  const rootRef = useRef<HTMLElement | null>(null)
  const setRoot = useCallback((node: HTMLElement | null) => {
    rootRef.current = node
  }, [])
  const shouldLoad = Boolean(
    artworkId && client && key && (priority || nearKey === key),
  )

  useEffect(() => {
    if (!artworkId || !client || !key) {
      setNearKey(null)
      return
    }
    if (priority) return
    const node = rootRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setNearKey(key)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        setNearKey(key)
      },
      { rootMargin: '200px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [artworkId, client, key, priority])

  const image = useImage(artworkId && shouldLoad
    ? { kind: 'artwork', id: artworkId, size: resolvedSize }
    : null)

  const shapeClass = shape === 'circle' ? 'rounded-full' : 'rounded-[12px]'
  const visible = image.url

  if (!artworkId || !visible) {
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
        ref={setRoot}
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
      className={cn('shrink-0 bg-muted object-cover', shapeClass, className)}
      decoding="async"
      draggable={false}
      onError={image.onError}
      ref={setRoot}
      src={visible}
    />
  )
}
