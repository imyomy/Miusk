import { createRoot } from 'react-dom/client'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { Route } from '../src/routes/_authenticated/reports'
import { TaskHistory } from '../src/hooks/task-history'

const dates = {
  '2026-12': ['2026-12-01', '2026-12-31', 31],
  '2026-W53': ['2026-12-28', '2027-01-03', 7],
  2026: ['2026-01-01', '2026-12-31', 12],
  2025: ['2025-01-01', '2025-12-31', 12],
  2027: ['2027-01-01', '2027-12-31', 12],
}

window.report = ({ granularity, period, limit }) => {
  if (limit !== 10 || !dates[period]) throw new Error('Unexpected query ' + period)
  const [startDate, endDate, length] = dates[period]
  const empty = period === '2027'
  const weekly = granularity === 'WEEK'
  const yearly = granularity === 'YEAR'
  const known = weekly || empty ? 0 : yearly ? 4 : 2
  const totals = {
    playCount: empty ? 0 : 4,
    knownDurationPlayCount: known,
    totalListenedMs: known * 90000,
  }
  const single = {
    playCount: 1,
    knownDurationPlayCount: yearly ? 1 : 0,
    totalListenedMs: yearly ? 90000 : 0,
  }
  const trackStats = {
    playCount: 3,
    knownDurationPlayCount: known - single.knownDurationPlayCount,
    totalListenedMs: totals.totalListenedMs - single.totalListenedMs,
  }
  const buckets = Array.from({ length }, (_, i) => {
    const date = new Date(startDate)
    if (yearly) date.setUTCMonth(i)
    else date.setUTCDate(date.getUTCDate() + i)
    const start = date.toISOString().slice(0, 10)
    if (yearly) date.setUTCMonth(i + 1, 0)
    return {
      startDate: start,
      endDate: date.toISOString().slice(0, 10),
      key: yearly ? start.slice(0, 7) : start,
      ...(i === 0 ? totals : { playCount: 0, knownDurationPlayCount: 0, totalListenedMs: 0 }),
    }
  })
  return {
    period,
    granularity,
    startDate,
    endDate,
    buckets,
    availablePeriods: yearly ? ['2026', '2025'] : [period],
    unattributedPlayCount: weekly ? 0 : 3,
    summary: {
      ...totals,
      activeDays: 1,
      uniqueTrackCount: 2,
      uniqueAlbumCount: 1,
      uniqueArtistCount: 1,
      unknownDurationPlayCount: totals.playCount - known,
    },
    topTracks: [
      {
        ...trackStats,
        trackId: 't',
        track: { id: 't', title: 'Night Train', displayArtist: 'Oscar Peterson' },
      },
      { ...single, trackId: 'removed-track-1234', track: null },
    ],
    topAlbums: [
      { ...trackStats, album: { id: 'a', title: 'Live', displayArtist: 'Oscar Peterson' } },
    ],
    topArtists: [{ ...trackStats, artist: { id: 'p', name: 'Oscar Peterson' } }],
    sources: ['WEB', 'NATIVE', 'SCROBBLE', null].map((source, i) => ({
      source,
      playCount: 1,
      knownDurationPlayCount: Number(i < known),
      totalListenedMs: i < known ? 90000 : 0,
    })),
    devices: [
      { ...trackStats, deviceId: 'abcdefgh-1234', lastUserAgent: null },
      { ...single, deviceId: null, lastUserAgent: null },
    ],
  }
}

const root = createRootRoute()
const routeTree = root.addChildren([Route.update({ path: '/reports', getParentRoute: () => root })])
const router = createRouter({
  routeTree,
  context: { user: { permissions: ['LIBRARY_READ'] } },
  history: createMemoryHistory({ initialEntries: ['/reports?granularity=invalid&period=bad'] }),
})
createRoot(document.body.appendChild(document.createElement('div'))).render(
  <TaskHistory>
    <RouterProvider router={router} />
  </TaskHistory>,
)
