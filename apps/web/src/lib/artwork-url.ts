export type ArtworkSize = 128 | 384

export type ArtworkSizeResolution =
  | { ok: true; size: ArtworkSize | null }
  | { ok: false }

/** `thumbnail=true` stays a 128px alias; arbitrary sizes are rejected. */
export function resolveArtworkSize(
  size: string | null | undefined,
  thumbnail: string | null | undefined,
): ArtworkSizeResolution {
  if (size !== null && size !== undefined) {
    return size === '128' || size === '384'
      ? { ok: true, size: Number(size) as ArtworkSize }
      : { ok: false }
  }
  return { ok: true, size: thumbnail === 'true' ? 128 : null }
}

function artworkPath(
  prefix: '/api' | '/api/v1',
  artworkId: string,
  size: ArtworkSize | null,
): string {
  const path = `${prefix}/artworks/${encodeURIComponent(artworkId)}`
  return size ? `${path}?size=${size}` : path
}

export function artworkUrl(artworkId: string, size: ArtworkSize | null = null): string {
  return artworkPath('/api', artworkId, size)
}

export function artworkUpstreamPath(
  artworkId: string,
  size: ArtworkSize | null,
): string {
  return artworkPath('/api/v1', artworkId, size)
}

/** Only plain artwork variants with known size parameters may enter the shared cache. */
export function isCacheableArtworkUrl(rawUrl: string | URL): boolean {
  const url = rawUrl instanceof URL ? rawUrl : new URL(rawUrl)
  const prefix = '/api/artworks/'
  if (!url.pathname.startsWith(prefix)) return false
  const id = url.pathname.slice(prefix.length)
  if (!id || id.includes('/')) return false

  const keys = [...url.searchParams.keys()]
  if (keys.some((key) => key !== 'size' && key !== 'thumbnail')) return false
  if (keys.length !== new Set(keys).size) return false
  if (url.searchParams.has('size') && url.searchParams.has('thumbnail')) return false
  if (url.searchParams.has('thumbnail')) {
    const thumbnail = url.searchParams.get('thumbnail')
    if (thumbnail !== 'true' && thumbnail !== 'false') return false
  }
  return resolveArtworkSize(
    url.searchParams.get('size'),
    url.searchParams.get('thumbnail'),
  ).ok
}
