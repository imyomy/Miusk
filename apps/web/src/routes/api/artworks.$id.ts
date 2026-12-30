import { createFileRoute } from '@tanstack/react-router'
import { artworkUpstreamPath, resolveArtworkSize } from '@/lib/artwork-url'
import { authenticatedRawFetch } from '@/server/authed-ktor'

const FORWARDED_ARTWORK_HEADERS = [
  'content-type',
  'etag',
  'x-content-type-options',
  'content-security-policy',
  'content-disposition',
] as const

export const Route = createFileRoute('/api/artworks/$id')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const url = new URL(request.url)
        if (
          url.searchParams.getAll('size').length > 1 ||
          url.searchParams.getAll('thumbnail').length > 1
        ) {
          return new Response(null, { status: 400 })
        }
        const requested = resolveArtworkSize(
          url.searchParams.get('size'),
          url.searchParams.get('thumbnail'),
        )
        if (!requested.ok) {
          return new Response(null, { status: 400 })
        }

        const headers: Record<string, string> = {}
        const ifNoneMatch = request.headers.get('if-none-match')
        if (ifNoneMatch) {
          headers['If-None-Match'] = ifNoneMatch
        }

        const upstream = await authenticatedRawFetch(
          artworkUpstreamPath(params.id, requested.size),
          { headers, signal: request.signal },
        )

        // 浏览器可复用图片内容，但每次须经过当前会话鉴权和 ETag 校验。
        const responseHeaders = new Headers({ 'Cache-Control': 'private, no-cache' })
        if (upstream.status === 304) {
          const etag = upstream.headers.get('etag')
          if (etag) responseHeaders.set('etag', etag)
          return new Response(null, { status: 304, headers: responseHeaders })
        }

        if (!upstream.ok) {
          return new Response(null, { status: upstream.status })
        }

        for (const key of FORWARDED_ARTWORK_HEADERS) {
          const value = upstream.headers.get(key)
          if (value) responseHeaders.set(key, value)
        }
        return new Response(upstream.body, {
          status: 200,
          headers: responseHeaders,
        })
      },
    },
  },
})
