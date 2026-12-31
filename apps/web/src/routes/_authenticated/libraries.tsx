import { createFileRoute, redirect } from '@tanstack/react-router'
import { hasPermission } from '@miusk/shared'
import { LibrariesPage } from '@/features/library/libraries-page'
import type { LibrariesTab } from '@/features/library/libraries-page'
import { loadApi } from '@/api/loader'

function sanitizeTab(raw: unknown): LibrariesTab {
  if (raw === 'scans') return 'scans'
  if (raw === 'rules') return 'rules'
  return 'sources'
}

export const Route = createFileRoute('/_authenticated/libraries')({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: LibrariesTab; jobId?: string } => ({
    tab: search.tab ? sanitizeTab(search.tab) : undefined,
    jobId:
      typeof search.jobId === 'string' && search.jobId
        ? search.jobId
        : undefined,
  }),
  beforeLoad: ({ context }) => {
    const allowed =
      hasPermission(context.user, 'LIBRARY_SCAN') ||
      hasPermission(context.user, 'SYSTEM_ADMIN')
    if (!allowed) {
      throw redirect({ to: '/forbidden' })
    }
  },
  loader: async ({ context }) => {
    const canScan = hasPermission(context.user, 'LIBRARY_SCAN')
    const canAdmin = hasPermission(context.user, 'SYSTEM_ADMIN')

    return loadApi('/libraries', async (client) => {
      const [libraries, scanData, artistSplitConfig] = await Promise.all([
        client.library.listLibraries(),
        canScan ? client.library.listScanJobs({ limit: 50 }) : Promise.resolve(null),
        canScan ? client.library.getArtistSplitConfig() : Promise.resolve(null),
      ])

      return {
        libraries,
        scanJobs: scanData?.jobs ?? [],
        initialActiveScans: scanData?.activeScans ?? [],
        artistSplitConfig,
        canScan,
        canAdmin,
        canManageProviders: hasPermission(context.user, 'PLUGINS_MANAGE'),
      }
    })
  },
  component: LibrariesRouteComponent,
})

function LibrariesRouteComponent() {
  const data = Route.useLoaderData()
  const { tab, jobId } = Route.useSearch()

  return (
    <LibrariesPage
      artistSplitConfig={data.artistSplitConfig}
      canAdmin={data.canAdmin}
      canManageProviders={data.canManageProviders}
      canScan={data.canScan}
      initialActiveScans={data.initialActiveScans}
      jobId={jobId}
      libraries={data.libraries}
      scanJobs={data.scanJobs}
      tab={tab}
    />
  )
}
