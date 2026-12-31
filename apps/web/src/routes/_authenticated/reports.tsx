import { createFileRoute, redirect, type SearchSchemaInput } from '@tanstack/react-router'
import { hasPermission, type ListeningReportGranularity } from '@miusk/shared'
import { loadApi } from '@/api/loader'
import { currentPeriodForDate, isValidPeriod } from '@/features/reports/period'
import { ReportsPage } from '@/features/reports/reports-page'

export const Route = createFileRoute('/_authenticated/reports')({
  validateSearch: (search: SearchSchemaInput & { granularity?: unknown; period?: unknown }) => {
    const raw = search.granularity
    const granularity: ListeningReportGranularity = raw === 'WEEK' || raw === 'YEAR' ? raw : 'MONTH'
    // TanStack parses bare numeric search values (such as ?period=2026).
    const key = typeof search.period === 'number' ? String(search.period) : search.period
    const period =
      (raw === undefined || raw === granularity) &&
      typeof key === 'string' &&
      isValidPeriod(granularity, key)
        ? key
        : currentPeriodForDate(granularity)
    return { granularity, period }
  },
  loaderDeps: ({ search: { granularity, period } }) => ({ granularity, period }),
  beforeLoad: ({ context }) => {
    if (!hasPermission(context.user, 'LIBRARY_READ')) {
      throw redirect({ to: '/forbidden' })
    }
  },
  loader: ({ deps }) =>
    loadApi('/reports', client => client.collection.getListeningReport({ ...deps, limit: 10 })),
  component: ReportsRoute,
})

function ReportsRoute() {
  const report = Route.useLoaderData()
  const { user } = Route.useRouteContext()
  const navigate = Route.useNavigate()
  return (
    <ReportsPage
      onChange={(granularity, period) => void navigate({ search: { granularity, period } })}
      report={report}
      user={user}
    />
  )
}
