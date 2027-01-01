import { useCallback, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import {
  type TrackResponse,
  formatScanPhase,
  formatScanStatus,
  hasPermission,
} from '@miusk/shared'
import QueueAddIcon from '~icons/material-symbols/add-to-queue-rounded'
import ChevronRightIcon from '~icons/material-symbols/chevron-right-rounded'
import InfoIcon from '~icons/material-symbols/info-outline-rounded'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import { MusicLibraryIcon } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  SegmentedList,
  SegmentedListActionItem,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { ListeningOverview } from '@/features/dashboard/listening-overview'
import { useScanEvents } from '@/features/library/use-scan-events'
import { ArtworkImage } from '@/features/music/artwork'
import { TrackDetailDrawer } from '@/features/music/track-detail-drawer'
import { useTaskLayer } from '@/hooks/task-history'
import { useFocusReturn } from '@/hooks/use-focus-return'
import { usePlayer } from '@/features/player/player-context'
import {
  formatAudioBadgeLabel,
  formatFileSize,
  formatShortDateTime,
  formatTotalDuration,
  formatTrackDuration,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { loadApi } from '@/api/loader'

export const Route = createFileRoute('/_authenticated/dashboard')({
  loader: async ({ context }) => {
    const canScan = hasPermission(context.user, 'LIBRARY_SCAN')
    const canManageLibraries =
      canScan || hasPermission(context.user, 'SYSTEM_ADMIN')

    return loadApi('/dashboard', async (client) => {
      const [
        stats,
        libraries,
        recentTracksPage,
        scanData,
        recentPlayedTracksPage,
        recentPlayedAlbumsPage,
        frequentPlayedTracksPage,
        frequentPlayedAlbumsPage,
      ] = await Promise.all([
        client.library.getLibraryStats(),
        client.library.listLibraries(),
        client.library.listRecentTracks({ limit: 8 }),
        canScan ? client.library.listScanJobs({ limit: 5 }) : Promise.resolve(null),
        client.collection.listRecentPlayedTracks({ limit: 6 }),
        client.collection.listRecentPlayedAlbums({ limit: 6 }),
        client.collection.listFrequentPlayedTracks({ limit: 6 }),
        client.collection.listFrequentPlayedAlbums({ limit: 6 }),
      ])

      return {
        stats,
        libraries,
        recentTracks: recentTracksPage.items,
        recentPlayedTracks: recentPlayedTracksPage.items,
        recentPlayedAlbums: recentPlayedAlbumsPage.items,
        frequentPlayedTracks: frequentPlayedTracksPage.items,
        frequentPlayedAlbums: frequentPlayedAlbumsPage.items,
        recentJobs: scanData?.jobs ?? [],
        initialActiveScans: scanData?.activeScans ?? [],
        canScan,
        canManageLibraries,
      }
    })
  },
  component: DashboardPage,
})

function DashboardPage() {
  const { user } = Route.useRouteContext()
  const {
    stats,
    libraries,
    recentTracks,
    recentPlayedTracks,
    recentPlayedAlbums,
    frequentPlayedTracks,
    frequentPlayedAlbums,
    recentJobs,
    initialActiveScans,
    canScan,
    canManageLibraries,
  } = Route.useLoaderData()
  const router = useRouter()
  const { currentTrack, isPlaying, playTrack, togglePlay, enqueueNext, appendToQueue } = usePlayer()
  const [detail, setDetail] = useState<{ id: string; tracks: TrackResponse[] } | null>(null)
  const [detailTrackId, setDetailTrackId] = useTaskLayer<string>('detail')
  const detailOpen = detailTrackId !== null
  const detailTrigger = useRef<HTMLElement | null>(null)

  const inspect = (id: string, tracks: TrackResponse[]) => {
    detailTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setDetail({ id, tracks })
    setDetailTrackId(id)
  }

  useFocusReturn(detailOpen, () => [detailTrigger.current])

  const handleRefresh = useCallback(() => {
    void router.invalidate()
  }, [router])

  const { activeScans, activeScanByLibrary } = useScanEvents({
    enabled: canScan,
    initialActiveScans,
    onScanTerminal: handleRefresh,
    onSnapshotSync: handleRefresh,
  })

  const activeScanCount = canScan ? activeScans.length : stats.activeScanCount
  const latestJob = recentJobs[0] ?? null

  return (
    <div className="flex flex-col gap-6">
      {/* 曲库规模指标卡片铺满内容区 */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        <Link
          className="flex h-full min-w-0 flex-col gap-1.5 rounded-[20px] bg-card p-3.5 sm:gap-3 sm:p-5 outline-none transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)] focus-visible:ring-2 focus-visible:ring-ring"
          to="/tracks"
        >
          <span className="font-medium text-muted-foreground text-xs">
            曲目
          </span>
          <div className="font-semibold text-2xl leading-tight tracking-tight tabular-nums sm:text-3xl">
            {stats.trackCount.toLocaleString('zh-CN')}
          </div>
          <span className="mt-auto text-muted-foreground text-xs tabular-nums">
            <span className="hidden sm:inline">总时长 </span>{formatTotalDuration(stats.totalDurationMs)}
          </span>
        </Link>

        <Link
          className="flex h-full min-w-0 flex-col gap-1.5 rounded-[20px] bg-card p-3.5 sm:gap-3 sm:p-5 outline-none transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)] focus-visible:ring-2 focus-visible:ring-ring"
          to="/albums"
        >
          <span className="font-medium text-muted-foreground text-xs">
            专辑
          </span>
          <div className="font-semibold text-2xl leading-tight tracking-tight tabular-nums sm:text-3xl">
            {stats.albumCount.toLocaleString('zh-CN')}
          </div>
          <span className="mt-auto text-muted-foreground text-xs tabular-nums">
            {stats.genreCount.toLocaleString('zh-CN')} 个流派
          </span>
        </Link>

        <Link
          className="flex h-full min-w-0 flex-col gap-1.5 rounded-[20px] bg-card p-3.5 sm:gap-3 sm:p-5 outline-none transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)] focus-visible:ring-2 focus-visible:ring-ring"
          to="/artists"
        >
          <span className="font-medium text-muted-foreground text-xs">
            艺术家
          </span>
          <div className="font-semibold text-2xl leading-tight tracking-tight tabular-nums sm:text-3xl">
            {stats.artistCount.toLocaleString('zh-CN')}
          </div>
          <span className="mt-auto text-muted-foreground text-xs tabular-nums">
            {stats.libraryCount.toLocaleString('zh-CN')} 个曲库
          </span>
        </Link>

        <div className="flex h-full min-w-0 flex-col gap-1.5 rounded-[20px] bg-card p-3.5 sm:gap-3 sm:p-5">
          <span className="font-medium text-muted-foreground text-xs">
            占用空间
          </span>
          <div className="font-semibold text-2xl leading-tight tracking-tight tabular-nums sm:text-3xl">
            {formatFileSize(stats.totalFileSizeBytes)}
          </div>
          {canManageLibraries ? (
            <Link
              className="mt-auto inline-flex w-fit items-center gap-1 text-muted-foreground text-xs transition-colors hover:text-foreground"
              search={{ tab: activeScanCount > 0 && canScan ? 'scans' : 'sources' }}
              to="/libraries"
            >
              {activeScanCount > 0 ? (
                <>
                  <span
                    aria-hidden="true"
                    className="size-1.5 animate-pulse rounded-full bg-primary"
                  />
                  <span className="font-medium text-primary">
                    {activeScanCount} 个曲库扫描中
                  </span>
                </>
              ) : (
                '管理曲库'
              )}
              <ChevronRightIcon aria-hidden="true" className="size-3.5" />
            </Link>
          ) : (
            <span className="mt-auto text-muted-foreground text-xs">
              {activeScanCount > 0 ? `${activeScanCount} 个曲库扫描中` : '空闲'}
            </span>
          )}
        </div>
      </div>

      {/* 最近播放与常听统计 */}
      <ListeningOverview
        canReadLibrary={hasPermission(user, 'LIBRARY_READ')}
        frequentAlbums={frequentPlayedAlbums}
        frequentTracks={frequentPlayedTracks}
        hasLibraryTracks={stats.trackCount > 0}
        onSelectTrack={inspect}
        recentAlbums={recentPlayedAlbums}
        recentTracks={recentPlayedTracks}
      />

      {/* 主体 2:1 布局 */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="flex flex-col gap-3 lg:col-span-2">
          <h2 className="font-medium text-base text-primary">最近添加</h2>

          {recentTracks.length === 0 ? (
            <div className="rounded-[20px] bg-card">
              <Empty className="py-12 md:py-16">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MusicLibraryIcon />
                  </EmptyMedia>
                  <EmptyTitle className="text-base">暂无曲目</EmptyTitle>
                  <EmptyDescription>
                    {canManageLibraries
                      ? '前往曲库管理发起扫描后，最近入库的曲目将显示在这里。'
                      : '曲库扫描完成后，最近入库的曲目将显示在这里。'}
                  </EmptyDescription>
                </EmptyHeader>
                {canManageLibraries && (
                  <EmptyContent>
                    <Button
                      render={<Link search={{ tab: 'sources' }} to="/libraries" />}
                      size="sm"
                    >
                      前往曲库管理
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            </div>
          ) : (
            <SegmentedList>
              {recentTracks.map((track) => {
                const isCurrent = currentTrack?.id === track.id
                const isCurrentPlaying = isCurrent && isPlaying
                return (
                  <ContextMenu key={track.id}>
                    <ContextMenuTrigger
                      render={(props) => (
                        <SegmentedListItem
                          className="group"
                          itemProps={props}
                          title={
                            <div className="flex min-w-0 items-center gap-3">
                              <button
                                aria-label={
                                  isCurrentPlaying
                                    ? `暂停「${track.title}」`
                                    : `播放「${track.title}」`
                                }
                                className="relative block size-10 shrink-0 cursor-pointer overflow-hidden rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => {
                                  if (isCurrent) togglePlay()
                                  else playTrack(track, recentTracks)
                                }}
                                type="button"
                              >
                                <ArtworkImage
                                  artworkId={track.artworkId}
                                  className="size-10 rounded-[10px]"
                                  kind="track"
                                />
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'absolute inset-0 flex items-center justify-center bg-black/45 text-white transition-opacity',
                                    isCurrent
                                      ? 'opacity-100'
                                      : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                                  )}
                                >
                                  {isCurrentPlaying ? (
                                    <PauseIcon className="size-5" />
                                  ) : (
                                    <PlayIcon className="size-5" />
                                  )}
                                </span>
                              </button>
                              <button
                                className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => inspect(track.id, recentTracks)}
                                type="button"
                              >
                                <span
                                  className={cn(
                                    'truncate font-medium text-sm hover:underline',
                                    isCurrent && 'text-primary',
                                  )}
                                >
                                  {track.title}
                                </span>
                                <span className="truncate font-normal text-muted-foreground text-xs">
                                  {track.displayArtist}
                                </span>
                              </button>
                            </div>
                          }
                          trailing={
                            <span className="flex items-center gap-2.5 whitespace-nowrap text-xs tabular-nums">
                              <Badge
                                size="sm"
                                variant={track.isLossless ? 'success' : 'secondary'}
                              >
                                {formatAudioBadgeLabel(track)}
                              </Badge>
                              <span>{formatTrackDuration(track.durationMs)}</span>
                              <span className="hidden text-muted-foreground sm:inline">
                                {formatShortDateTime(track.createdAt)}
                              </span>
                            </span>
                          }
                        />
                      )}
                    />
                    <ContextMenuPopup>
                      <ContextMenuGroup>
                        <ContextMenuGroupLabel className="max-w-full truncate">
                          {track.title}
                        </ContextMenuGroupLabel>
                      </ContextMenuGroup>
                      <ContextMenuItem onClick={() => inspect(track.id, recentTracks)}>
                        <InfoIcon aria-hidden="true" />
                        查看详情
                      </ContextMenuItem>
                      <ContextMenuItem
                        onClick={() => {
                          if (isCurrentPlaying) togglePlay()
                          else playTrack(track, recentTracks)
                        }}
                      >
                        {isCurrentPlaying ? (
                          <PauseIcon aria-hidden="true" />
                        ) : (
                          <PlayIcon aria-hidden="true" />
                        )}
                        {isCurrentPlaying ? '暂停' : '播放'}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem onClick={() => enqueueNext(track)}>
                        <QueueMusicIcon aria-hidden="true" />
                        下一首播放
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => appendToQueue(track)}>
                        <QueueAddIcon aria-hidden="true" />
                        加入队列
                      </ContextMenuItem>
                    </ContextMenuPopup>
                  </ContextMenu>
                )
              })}
            </SegmentedList>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-medium text-base text-primary">曲库与扫描</h2>
            {canManageLibraries && (
              <Link
                className="inline-flex shrink-0 items-center gap-1 font-medium text-muted-foreground text-xs transition-colors hover:text-foreground"
                search={{ tab: 'sources' }}
                to="/libraries"
              >
                管理
                <ChevronRightIcon aria-hidden="true" className="size-3.5" />
              </Link>
            )}
          </div>

          {libraries.length === 0 ? (
            <div className="rounded-[20px] bg-card">
              <Empty className="py-10 md:py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MusicLibraryIcon />
                  </EmptyMedia>
                  <EmptyTitle className="text-base">尚未配置曲库</EmptyTitle>
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            <SegmentedList>
              {libraries.map((lib) => {
                const activeScan = activeScanByLibrary.get(lib.id)
                const isScanning = Boolean(activeScan) || lib.isScanning
                const scanPercent =
                  activeScan && activeScan.totalFiles > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (activeScan.scannedFiles / activeScan.totalFiles) *
                            100,
                        ),
                      )
                    : null

                const statusText = isScanning
                  ? `${activeScan ? formatScanPhase(activeScan.phase) : '扫描中'}${scanPercent !== null ? ` ${scanPercent}%` : ''}`
                  : lib.lastScannedAt
                    ? `上次扫描 ${formatShortDateTime(lib.lastScannedAt)}`
                    : '从未扫描'

                const dot = (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 rounded-full',
                      isScanning
                        ? 'animate-pulse bg-primary'
                        : lib.isEnabled
                          ? 'bg-success'
                          : 'bg-muted-foreground/45',
                    )}
                  />
                )

                const trailing = (
                  <span className="whitespace-nowrap text-xs tabular-nums">
                    {lib.trackCount.toLocaleString('zh-CN')} 首
                  </span>
                )

                return canManageLibraries ? (
                  <SegmentedListActionItem
                    description={statusText}
                    icon={dot}
                    key={lib.id}
                    render={<Link search={{ tab: 'sources' }} to="/libraries" />}
                    title={lib.name}
                    trailing={trailing}
                  />
                ) : (
                  <SegmentedListItem
                    description={statusText}
                    icon={dot}
                    key={lib.id}
                    title={lib.name}
                    trailing={trailing}
                  />
                )
              })}

              {canScan && latestJob && (
                <SegmentedListActionItem
                  description={`${formatScanStatus(latestJob.status)} · 新增 ${latestJob.addedCount} · 更新 ${latestJob.updatedCount}`}
                  render={
                    <Link
                      search={{ tab: 'scans', jobId: latestJob.id }}
                      to="/libraries"
                    />
                  }
                  title="最近扫描记录"
                  trailing={
                    <ChevronRightIcon aria-hidden="true" className="size-4" />
                  }
                />
              )}
            </SegmentedList>
          )}
        </section>
      </div>

      <TrackDetailDrawer
        onOpenChange={open => { if (!open) setDetailTrackId(null) }}
        open={detailOpen}
        trackId={detailTrackId}
        tracks={detail?.id === detailTrackId ? detail.tracks : undefined}
        user={user}
      />
    </div>
  )
}
