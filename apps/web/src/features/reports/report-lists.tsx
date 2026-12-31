import { Link } from '@tanstack/react-router'
import type {
  ListeningReportResponse,
  ListeningReportSummary,
  UserProfileResponse,
} from '@miusk/shared'
import {
  SegmentedList,
  SegmentedListActionItem,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { ArtworkImage } from '@/features/music/artwork'
import { PlayedTrackTitle } from '@/features/music/played-track-title'
import { TrackDetailDrawer } from '@/features/music/track-detail-drawer'
import { useTaskLayer } from '@/hooks/task-history'
import { parseDeviceLabel } from '@/lib/format'
import { formatListenedDuration } from './period'

const sources = { WEB: 'Web 播放器', NATIVE: '原生客户端', SCROBBLE: 'Scrobble' }

type Totals = Pick<
  ListeningReportSummary,
  'playCount' | 'knownDurationPlayCount' | 'totalListenedMs'
>

function Stats({ entry }: { entry: Totals }) {
  const duration = formatListenedDuration(entry.totalListenedMs, entry.knownDurationPlayCount)
  return (
    <span className="flex flex-col items-end gap-0.5 whitespace-nowrap text-xs tabular-nums">
      <span className="font-medium text-foreground">{entry.playCount} 次</span>
      {duration && <span>{duration}</span>}
    </span>
  )
}

function Identifier({ id }: { id: string }) {
  return (
    <span className="block truncate font-mono text-xs" title={id}>
      {id}
    </span>
  )
}

function ListSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="font-medium text-base text-primary">{title}</h2>
      <SegmentedList aria-label={title}>{children}</SegmentedList>
    </section>
  )
}

const actionStyle = '[&>div>span]:max-w-full [&>div>span]:truncate [&>span]:size-10'

export function ReportLists({
  report,
  user,
}: {
  report: ListeningReportResponse
  user: UserProfileResponse
}) {
  const [trackId, setTrackId] = useTaskLayer<string>('detail')
  const queue = report.topTracks.flatMap(entry => (entry.track ? [entry.track] : []))
  return (
    <>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <ListSection title="播放最多的曲目">
          {report.topTracks.map(entry =>
            entry.track ? (
              <SegmentedListItem
                className="group"
                key={entry.trackId}
                title={
                  <PlayedTrackTitle
                    albumTitle={entry.albumTitle}
                    onSelectTrack={id => setTrackId(id)}
                    queue={queue}
                    track={entry.track}
                  />
                }
                trailing={<Stats entry={entry} />}
              />
            ) : (
              <SegmentedListItem
                className="text-muted-foreground"
                description={<Identifier id={entry.trackId} />}
                key={entry.trackId}
                title="已移除曲目"
                trailing={<Stats entry={entry} />}
              />
            ),
          )}
        </ListSection>
        <ListSection title="播放最多的专辑">
          {report.topAlbums.map(entry => (
            <SegmentedListActionItem
              className={actionStyle}
              description={entry.album.displayArtist}
              icon={
                <ArtworkImage
                  artworkId={entry.album.artworkId}
                  className="size-10 rounded-[10px]"
                  kind="album"
                  thumbnail
                />
              }
              key={entry.album.id}
              render={<Link to="/albums/$albumId" params={{ albumId: entry.album.id }} />}
              title={entry.album.title}
              trailing={<Stats entry={entry} />}
            />
          ))}
          {!report.topAlbums.length && <SegmentedListItem title="暂无专辑记录" />}
        </ListSection>
        <ListSection title="播放最多的艺术家">
          {report.topArtists.map(entry => (
            <SegmentedListActionItem
              className={actionStyle}
              icon={
                <ArtworkImage
                  artworkId={entry.artist.artworkId}
                  className="size-10"
                  kind="artist"
                  shape="circle"
                  thumbnail
                />
              }
              key={entry.artist.id}
              render={<Link to="/artists/$artistId" params={{ artistId: entry.artist.id }} />}
              title={entry.artist.name}
              trailing={<Stats entry={entry} />}
            />
          ))}
          {!report.topArtists.length && <SegmentedListItem title="暂无艺术家记录" />}
        </ListSection>
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ListSection title="来源分布">
          {report.sources.map(entry => (
            <SegmentedListItem
              key={entry.source ?? 'unknown'}
              title={entry.source ? sources[entry.source] : '未记录来源'}
              trailing={<Stats entry={entry} />}
            />
          ))}
        </ListSection>
        <ListSection title="设备分布">
          {report.devices.map(entry => {
            const { deviceId, lastUserAgent } = entry
            const title =
              deviceId === null
                ? '未记录设备'
                : lastUserAgent
                  ? parseDeviceLabel(lastUserAgent).title
                  : `设备 ${deviceId.slice(0, 8)}`
            return (
              <SegmentedListItem
                description={deviceId && <Identifier id={deviceId} />}
                key={deviceId ?? 'unknown'}
                title={title}
                trailing={<Stats entry={entry} />}
              />
            )
          })}
        </ListSection>
      </div>
      <TrackDetailDrawer
        onOpenChange={open => {
          if (!open) setTrackId(null)
        }}
        open={trackId !== null}
        trackId={trackId}
        tracks={queue}
        user={user}
      />
    </>
  )
}
