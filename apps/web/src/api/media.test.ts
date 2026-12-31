import { describe, expect, test } from 'bun:test'
import { MiuskApiError } from '@miusk/api-client'
import {
  clearImageUrlStore,
  createImageUrlStore,
  getImageUrlStore,
  type ImageClient,
} from './media'

function imageResponse(status = 200): Response {
  if (status === 204) return new Response(null, { status })
  return new Response(new Blob(['image-bytes'], { type: 'image/png' }), {
    status,
    headers: { 'Content-Type': 'image/png' },
  })
}

function createFakeClient(handler?: (url: string, signal?: AbortSignal) => Promise<Response>) {
  const calls: string[] = []
  const client: ImageClient = {
    async requestArtwork(artworkId, options) {
      const size = options && 'size' in options ? String(options.size) : 'no-size'
      const url = `artwork:${artworkId}:${size}`
      calls.push(url)
      return await (handler?.(url, options?.signal) ?? Promise.resolve(imageResponse()))
    },
    async requestAvatar(userId, options) {
      const url = `avatar:${userId}`
      calls.push(url)
      return await (handler?.(url, options?.signal) ?? Promise.resolve(imageResponse()))
    },
    async requestMatchCover(trackId, coverKey, revision, options) {
      const url = `match:${trackId}:${coverKey}:${revision}`
      calls.push(url)
      return await (handler?.(url, options?.signal) ?? Promise.resolve(imageResponse()))
    },
  }
  return { client, calls }
}

function urlFactory() {
  let next = 0
  const revoked: string[] = []
  return {
    revoked,
    createObjectURL: () => `blob:test-${++next}`,
    revokeObjectURL: (url: string) => revoked.push(url),
  }
}

describe('shared image blob URLs', () => {
  test('reuses settled blob URLs across unmount/remount, caches 204 avatars, and revokes on LRU eviction or releaseAll', async () => {
    const { client, calls } = createFakeClient((url) =>
      Promise.resolve(url === 'avatar:empty' ? imageResponse(204) : imageResponse()),
    )
    const urls = urlFactory()
    const store = createImageUrlStore(client, { ...urls, maxIdleEntries: 2 })

    const first = store.artwork('cover-1')
    const second = store.artwork('cover-1')
    const firstUrl = await first.url
    expect(firstUrl).toBe(await second.url)
    expect(calls).toEqual(['artwork:cover-1:128'])
    first.release()
    second.release()
    // Settled entry stays warm in the bounded LRU instead of churning blob URLs.
    expect(urls.revoked).toEqual([])

    const reused = store.artwork('cover-1')
    expect(await reused.url).toBe(firstUrl)
    expect(calls).toEqual(['artwork:cover-1:128'])
    reused.release()

    const large = store.artwork('cover-1', 384)
    const largeUrl = await large.url
    expect(calls).toEqual(['artwork:cover-1:128', 'artwork:cover-1:384'])
    expect(largeUrl).not.toBe(firstUrl)
    large.release()

    // Adding a 3rd idle entry evicts the least-recently-used idle entry (cover-1:128).
    const original = store.artwork('cover-1', null)
    const originalUrl = await original.url
    expect(calls).toEqual([
      'artwork:cover-1:128',
      'artwork:cover-1:384',
      'artwork:cover-1:no-size',
    ])
    expect(originalUrl).not.toBe(firstUrl)
    original.release()
    expect(urls.revoked).toEqual([firstUrl])

    // 204 empty avatars are cached so repeated renders do not refetch.
    const empty1 = store.avatar('empty', 1)
    await expect(empty1.url).rejects.toMatchObject({ status: 204, code: 'HTTP_204' })
    empty1.release()
    const empty2 = store.avatar('empty', 1)
    await expect(empty2.url).rejects.toMatchObject({ status: 204, code: 'HTTP_204' })
    empty2.release()
    expect(calls.filter((call) => call === 'avatar:empty')).toHaveLength(1)

    // Explicit eviction on decode error revokes and drops the entry immediately.
    const broken = store.matchCover('track-1', 'cover-key', 7)
    const brokenUrl = await broken.url
    broken.release(true)
    expect(urls.revoked).toContain(brokenUrl)
    const refetched = store.matchCover('track-1', 'cover-key', 7)
    expect(await refetched.url).not.toBe(brokenUrl)
    refetched.release()

    // releaseAll revokes all remaining cached URLs synchronously.
    store.releaseAll()
    expect(urls.revoked).toContain(originalUrl)
    expect(urls.revoked).toContain(await refetched.url)
  })

  test('supports avatar and match cover versioning, aborts in-flight releases, and isolates stores by client', async () => {
    const pending = new Map<string, Promise<Response>>()
    const { client, calls } = createFakeClient((url, signal) => {
      if (url === 'artwork:fail:128') return Promise.resolve(imageResponse(503))
      if (url === 'artwork:pending:128') {
        const promise = new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
        pending.set(url, promise)
        return promise
      }
      return Promise.resolve(imageResponse())
    })
    const urls = urlFactory()
    const store = createImageUrlStore(client, urls)

    const avatarV1 = store.avatar('user-1', 10)
    await avatarV1.url
    const avatarV2 = store.avatar('user-1', 11)
    await avatarV2.url
    expect(await avatarV2.url).not.toBe(await avatarV1.url)
    avatarV1.release()
    avatarV2.release()
    expect(calls.filter((call) => call === 'avatar:user-1')).toHaveLength(2)

    const failed = store.artwork('fail')
    await expect(failed.url).rejects.toBeInstanceOf(MiuskApiError)
    failed.release()
    const retryUrls = urlFactory()
    const retryStore = createImageUrlStore(createFakeClient().client, {
      ...retryUrls,
      maxIdleEntries: 0,
    })
    const retry = retryStore.artwork('fail')
    await retry.url
    retry.release()
    expect(retryUrls.revoked).toEqual([await retry.url])

    const pendingLease = store.artwork('pending')
    const other = store.artwork('pending')
    pendingLease.release()
    expect(pending.has('artwork:pending:128')).toBe(true)
    other.release()
    await expect(pendingLease.url).rejects.toMatchObject({ code: 'ABORTED' })

    const a = createFakeClient().client
    const b = createFakeClient().client
    const storeA = getImageUrlStore(a)
    const storeB = getImageUrlStore(b)
    const leaseA = storeA.artwork('same-cover')
    await leaseA.url
    const leaseB = storeB.artwork('same-cover')
    await leaseB.url
    expect(await leaseA.url).not.toBe(await leaseB.url)
    clearImageUrlStore(a)
    leaseB.release()
    clearImageUrlStore(b)
    expect(getImageUrlStore(a)).not.toBe(storeA)
  })
})
