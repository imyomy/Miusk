import { createFileRoute } from '@tanstack/react-router'
import { authenticatedRawFetch } from '@/server/authed-ktor'

export const Route = createFileRoute('/api/match-cover/$track/$key')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const revision = new URL(request.url).searchParams.get('revision')
        if (
          !revision ||
          !/^\d+$/.test(revision) ||
          ![params.track, params.key].every((x) => /^[a-f0-9-]{36}$/.test(x))
        ) {
          return new Response(null, { status: 400 })
        }
        const image = await authenticatedRawFetch(
          `/api/v1/tracks/${params.track}/scrape/covers/${params.key}?revision=${revision}`,
          { signal: request.signal },
        )
        if (!image.ok) return new Response(null, { status: image.status })
        return new Response(image.body, {
          headers: {
            'Content-Type': image.headers.get('content-type')!,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      },
    },
  },
})
