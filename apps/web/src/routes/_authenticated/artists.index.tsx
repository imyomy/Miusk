import { createFileRoute, redirect } from '@tanstack/react-router'
import { hasPermission } from '@miusk/shared'
import {
  ARTISTS_PAGE_SIZE,
  ArtistsPage,
} from '@/features/music/artists-page'
import type {
  ArtistSort,
  ArtistsSearchParams,
} from '@/features/music/artists-page'
import type { BrowseScope, SortOrder } from '@/features/music/albums-page'
import { loadApi } from '@/api/loader'

function sanitizeSort(raw: unknown): ArtistSort | undefined {
  if (
    raw === 'name' ||
    raw === 'albums' ||
    raw === 'tracks' ||
    raw === 'recent'
  ) {
    return raw
  }
  return undefined
}

function sanitizeOrder(raw: unknown): SortOrder | undefined {
  return raw === 'asc' || raw === 'desc' ? raw : undefined
}

function sanitizeScope(raw: unknown): BrowseScope | undefined {
  return raw === 'all' || raw === 'favorites' ? raw : undefined
}

export const Route = createFileRoute('/_authenticated/artists/')({
  validateSearch: (search: Record<string, unknown>): ArtistsSearchParams => {
    const rawPage = Number(search.page)
    return {
      q: typeof search.q === 'string' && search.q.trim() ? search.q : undefined,
      sort: sanitizeSort(search.sort),
      order: sanitizeOrder(search.order),
      scope: sanitizeScope(search.scope),
      page: Number.isInteger(rawPage) && rawPage > 1 ? rawPage : undefined,
    }
  },
  loaderDeps: ({ search }) => search,
  beforeLoad: ({ context }) => {
    if (!hasPermission(context.user, 'LIBRARY_READ')) {
      throw redirect({ to: '/forbidden' })
    }
  },
  loader: async ({ deps }) => {
    const queryText = deps.q?.trim()
    return loadApi('/artists', async (client) => {
      if (queryText) {
        const data = await client.catalog.searchCatalog({ q: queryText, type: 'ARTIST', limit: 60 })
        return { artists: data.artists, total: data.artists.length }
      }

      const sort = deps.sort ?? 'name'
      const order = deps.order ?? (sort === 'name' ? 'asc' : 'desc')
      const page = deps.page ?? 1
      const offset = (page - 1) * ARTISTS_PAGE_SIZE

      const data = await client.catalog.queryArtists({
        sort,
        order,
        limit: ARTISTS_PAGE_SIZE,
        offset,
      })
      return { artists: data.items, total: data.total }
    })
  },
  component: ArtistsRouteComponent,
})

function ArtistsRouteComponent() {
  const { artists, total } = Route.useLoaderData()
  const search = Route.useSearch()
  return <ArtistsPage artists={artists} search={search} total={total} />
}
