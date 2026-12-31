import {
  MiuskApiError,
  type ArtworkRequestOptions,
  type AvatarRequestOptions,
  type MatchCoverRequestOptions,
} from '@miusk/api-client'

const DEFAULT_MAX_IDLE_ENTRIES = 96

export interface ImageClient {
  requestArtwork(artworkId: string, options?: ArtworkRequestOptions): Promise<Response>
  requestAvatar(userId: string, options?: AvatarRequestOptions): Promise<Response>
  requestMatchCover(
    trackId: string,
    coverKey: string,
    revision: number,
    options?: MatchCoverRequestOptions,
  ): Promise<Response>
}

export interface ImageLease {
  readonly url: Promise<string>
  release(evict?: boolean): void
}

export interface ImageUrlStoreOptions {
  createObjectURL?: (blob: Blob) => string
  revokeObjectURL?: (url: string) => void
  /** Number of settled idle image entries retained in memory for this session. */
  maxIdleEntries?: number
}

export interface ImageUrlStore {
  /** Shared artwork thumbnail. Omitted defaults to 128; explicit null requests the original. */
  artwork(artworkId: string, size?: 128 | 384 | null): ImageLease
  avatar(userId: string, version?: string | number | null): ImageLease
  matchCover(trackId: string, coverKey: string, revision: number): ImageLease
  releaseAll(): void
}

interface PoolEntry {
  refs: number
  controller: AbortController
  promise: Promise<string>
  url?: string
  empty: boolean
  settled: boolean
}

function emptyImageError(): MiuskApiError {
  return new MiuskApiError({
    status: 204,
    code: 'HTTP_204',
    message: 'Image unavailable',
  })
}

async function readImage(response: Response): Promise<Blob | null> {
  if (response.status === 204) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    throw new MiuskApiError({
      status: response.status,
      code: `HTTP_${response.status}`,
      message: 'Image unavailable',
    })
  }
  return await response.blob()
}

export function createImageUrlStore(
  client: ImageClient,
  options: ImageUrlStoreOptions = {},
): ImageUrlStore {
  const create = options.createObjectURL ?? ((blob: Blob) => URL.createObjectURL(blob))
  const revoke = options.revokeObjectURL ?? ((url: string) => URL.revokeObjectURL(url))
  const maxIdleEntries = Math.max(0, options.maxIdleEntries ?? DEFAULT_MAX_IDLE_ENTRIES)
  const entries = new Map<string, PoolEntry>()

  function touch(key: string, entry: PoolEntry): void {
    if (entries.get(key) !== entry) return
    entries.delete(key)
    entries.set(key, entry)
  }

  function destroyEntry(key: string, entry: PoolEntry): void {
    entry.controller.abort()
    if (entries.get(key) === entry) entries.delete(key)
    if (entry.url) {
      revoke(entry.url)
      entry.url = undefined
    }
  }

  function trimIdleEntries(): void {
    let idleCount = 0
    for (const entry of entries.values()) {
      if (entry.refs === 0) idleCount += 1
    }
    if (idleCount <= maxIdleEntries) return
    for (const [key, entry] of entries) {
      if (idleCount <= maxIdleEntries) break
      if (entry.refs > 0) continue
      destroyEntry(key, entry)
      idleCount -= 1
    }
  }

  function acquire(key: string, load: (signal: AbortSignal) => Promise<Blob | null>): ImageLease {
    let entry = entries.get(key)
    if (entry) {
      touch(key, entry)
    } else {
      const controller = new AbortController()
      const aborted = () =>
        new MiuskApiError({
          status: 0,
          code: 'ABORTED',
          message: 'Image request aborted',
        })
      const promise = load(controller.signal)
        .catch((error: unknown) => {
          if (controller.signal.aborted) throw aborted()
          throw error
        })
        .then((blob) => {
          if (controller.signal.aborted) throw aborted()
          current.settled = true
          if (blob === null) {
            current.empty = true
            throw emptyImageError()
          }
          const url = create(blob)
          current.url = url
          return url
        })
      const current: PoolEntry = {
        refs: 0,
        controller,
        promise,
        empty: false,
        settled: false,
      }
      entry = current
      entries.set(key, current)
      // A lease can be released before the caller starts reading its URL;
      // transient failures are evicted while settled 204 entries stay cached.
      void promise.catch(() => {
        if (!current.empty && entries.get(key) === current) entries.delete(key)
      })
    }
    const current = entry
    current.refs += 1

    let released = false
    return {
      url: current.promise,
      release(evict = false) {
        if (released) return
        released = true
        releaseEntry(key, current, evict)
      },
    }
  }

  function releaseEntry(key: string, entry: PoolEntry, evict = false): void {
    entry.refs = Math.max(0, entry.refs - 1)
    if (evict && entries.get(key) === entry) {
      entries.delete(key)
    }
    if (entry.refs > 0) return
    if (evict || !entry.settled || maxIdleEntries === 0 || (!entry.url && !entry.empty)) {
      destroyEntry(key, entry)
      return
    }
    touch(key, entry)
    trimIdleEntries()
  }

  return {
    artwork(artworkId, size) {
      const resolvedSize = size === undefined ? 128 : size
      const key = `artwork:${resolvedSize === null ? 'original' : resolvedSize}:${artworkId}`
      return acquire(key, async (signal) => {
        const options: ArtworkRequestOptions = { signal }
        if (resolvedSize !== null) options.size = resolvedSize
        return readImage(await client.requestArtwork(artworkId, options))
      })
    },
    avatar(userId, version) {
      const suffix = version === null || version === undefined ? '' : `:${String(version)}`
      return acquire(`avatar:${userId}${suffix}`, async (signal) =>
        readImage(await client.requestAvatar(userId, { signal })),
      )
    },
    matchCover(trackId, coverKey, revision) {
      return acquire(`match:${trackId}:${coverKey}:${revision}`, async (signal) =>
        readImage(await client.requestMatchCover(trackId, coverKey, revision, { signal })),
      )
    },
    releaseAll() {
      for (const [key, entry] of entries) {
        entry.refs = 0
        destroyEntry(key, entry)
      }
    },
  }
}

const stores = new WeakMap<ImageClient, ImageUrlStore>()

export function getImageUrlStore(client: ImageClient): ImageUrlStore {
  let store = stores.get(client)
  if (!store) {
    store = createImageUrlStore(client)
    stores.set(client, store)
  }
  return store
}

export function clearImageUrlStore(client: ImageClient): void {
  const store = stores.get(client)
  if (!store) return
  store.releaseAll()
  stores.delete(client)
}
