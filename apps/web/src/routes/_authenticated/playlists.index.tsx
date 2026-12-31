import { createFileRoute, redirect } from '@tanstack/react-router'
import { hasPermission } from '@miusk/shared'
import { PlaylistsPage } from '@/features/music/playlists-page'
import type { PlaylistsTab } from '@/features/music/playlists-page'
import { loadApi } from '@/api/loader'

export const Route = createFileRoute('/_authenticated/playlists/')({
  validateSearch: (search: Record<string, unknown>): { tab?: PlaylistsTab } => ({
    tab: search.tab === 'favorites' ? 'favorites' : undefined,
  }),
  beforeLoad: ({ context }) => {
    if (!hasPermission(context.user, 'LIBRARY_READ')) {
      throw redirect({ to: '/forbidden' })
    }
  },
  loader: async () => ({
    playlists: await loadApi('/playlists', (client) => client.collection.listPlaylists()),
  }),
  component: PlaylistsRouteComponent,
})

function PlaylistsRouteComponent() {
  const { playlists } = Route.useLoaderData()
  const { tab } = Route.useSearch()
  const { user } = Route.useRouteContext()
  return (
    <PlaylistsPage
      playlists={playlists}
      tab={tab ?? 'playlists'}
      user={user}
    />
  )
}
