import { useCallback, useEffect, useRef, useState } from 'react'
import { getImageUrlStore, type ImageClient, type ImageLease, type ImageUrlStore } from '@/api/media'
import { useApiClient } from '@/api/use-connection'

type ImageRequest =
  | { kind: 'artwork'; id: string; size: 128 | 384 | null }
  | { kind: 'avatar'; id: string; version: number }
  | { kind: 'match'; id: string; handle: string; revision: number }

function acquire(store: ImageUrlStore, request: ImageRequest) {
  switch (request.kind) {
    case 'artwork':
      return store.artwork(request.id, request.size)
    case 'avatar':
      return store.avatar(request.id, request.version)
    case 'match':
      return store.matchCover(request.id, request.handle, request.revision)
  }
}

export function useImage(request: ImageRequest | null) {
  const client = useApiClient()?.media
  const key = request && JSON.stringify(request)
  const leaseRef = useRef<ImageLease | null>(null)
  const [image, setImage] = useState<{ client: ImageClient; key: string; url?: string } | null>(
    null,
  )
  useEffect(() => {
    if (!client || !key || !request) return
    const lease = acquire(getImageUrlStore(client), request)
    leaseRef.current = lease
    let active = true
    lease.url.then(
      (url) => {
        if (active) setImage({ client, key, url })
      },
      () => {
        if (active) setImage({ client, key })
      },
    )
    return () => {
      active = false
      if (leaseRef.current === lease) leaseRef.current = null
      lease.release()
    }
  }, [client, key])
  const current = image?.client === client && image?.key === key ? image : null
  const onError = useCallback(() => {
    leaseRef.current?.release(true)
    leaseRef.current = null
    if (client && key) setImage({ client, key })
  }, [client, key])
  return {
    url: current?.url,
    failed: Boolean(current && !current.url),
    onError,
  }
}
