import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError, hasPermission } from '@miusk/shared'
import type { TrackResponse, UserProfileResponse } from '@miusk/shared'
import AlertCircleIcon from '~icons/material-symbols/error-outline-rounded'
import EditIcon from '~icons/material-symbols/edit-rounded'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import PlaylistAddIcon from '~icons/material-symbols/playlist-add-rounded'
import { CopyButton } from '@/components/layout/copy-button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import {
  Drawer,
  DrawerDescription,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import {
  SegmentedList,
  SegmentedListActionItem,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { Skeleton } from '@/components/ui/skeleton'
import { parseLyrics } from '@miusk/lyrics'
import { usePlayer } from '@/features/player/player-context'
import {
  buildLyricsVariantLabels,
  formatAudioContainerAndCodec,
  formatBitDepth,
  formatChannels,
  formatCreditRole,
  formatDateTime,
  formatFileSize,
  formatLyricsMeta,
  formatMetadataSource,
  formatReplayGain,
  formatSampleRate,
  formatTrackDuration,
  formatWritebackStatus,
  getDsdRateLabel,
} from '@/lib/format'
import { useTaskLayer } from '@/hooks/task-history'
import { getTrackDetailFn } from '@/server/catalog.functions'
import { AddToPlaylistDialog } from './add-to-playlist-dialog'
import { ArtworkImage } from './artwork'
import { MediaDialog, type MediaSelection } from './media-dialog'
import { MatchDialog } from './match-dialog'
import { TrackTagDialog } from './track-tag-dialog'
import { FavoriteButton } from './favorite-button'

interface TrackDetailDrawerProps {
  tracks?: TrackResponse[]
  trackIndex?: number
  onPlay?: (index: number) => void
  trackId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  user: UserProfileResponse
  editorLayer?: string
}

export function TrackDetailDrawer({
  trackId,
  tracks,
  trackIndex,
  onPlay,
  open,
  onOpenChange,
  user,
  editorLayer = 'editor',
}: TrackDetailDrawerProps) {
  const fetchDetail = useServerFn(getTrackDetailFn)
  const { currentTrack, currentIndex, queue, isPlaying, playTrack, togglePlay } = usePlayer()
  const canEdit = hasPermission(user, 'METADATA_EDIT')
  const [editor, setEditor] = useTaskLayer<'tags' | 'recording' | 'match' | MediaSelection['mode']>(editorLayer)
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)
  const [selectedLyricsId, setSelectedLyricsId] = useState<string | null>(null)

  useEffect(() => {
    setSelectedLyricsId(null)
  }, [trackId])

  const query = useQuery({
    queryKey: ['track-detail', trackId],
    queryFn: async () => {
      if (!trackId) throw new Error('缺少曲目 ID')
      const result = await fetchDetail({ data: { id: trackId } })
      if (!result.ok) {
        throw new Error(formatLibraryError(result.error))
      }
      return result.data
    },
    enabled: open && Boolean(trackId),
  })

  const detail = query.data
  const track = detail?.track
  const index = trackIndex !== undefined && tracks?.[trackIndex]?.id === trackId
    ? trackIndex
    : tracks?.findIndex((item) => item.id === trackId) ?? -1
  const samePlaylist = trackIndex !== undefined && tracks?.length === queue.length &&
    tracks.every((item, i) => item.id === queue[i].id)
  const isThisTrackCurrent = currentTrack?.id === trackId && (!samePlaylist || currentIndex === index)
  const lyricsEntries = useMemo(
    () =>
      (detail?.lyrics ?? []).map((item) => ({
        item,
        parsed: parseLyrics(item.content, item.isSynced),
      })),
    [detail?.lyrics],
  )
  const lyricsVariantLabels = useMemo(
    () =>
      buildLyricsVariantLabels(
        lyricsEntries.map((entry) => ({
          lyrics: entry.item,
          isWordSynced: entry.parsed.isWordSynced,
        })),
      ),
    [lyricsEntries],
  )
  const activeLyrics = useMemo(() => {
    if (lyricsEntries.length === 0) return null
    if (selectedLyricsId) {
      const found = lyricsEntries.find(
        (entry) => entry.item.id === selectedLyricsId,
      )
      if (found) return found
    }
    return (
      lyricsEntries.find((entry) => entry.item.isPrimary) ?? lyricsEntries[0]
    )
  }, [lyricsEntries, selectedLyricsId])
  const dsdRateLabel =
    track && track.codec.toUpperCase() === 'DSD'
      ? getDsdRateLabel(track.sampleRate)
      : null
  const trackRg = track
    ? formatReplayGain(track.rgTrackGain, track.rgTrackPeak)
    : null
  const albumRg = track
    ? formatReplayGain(track.rgAlbumGain, track.rgAlbumPeak)
    : null

  return (
    <>
      <Drawer onOpenChange={onOpenChange} open={open} position="right">
        <DrawerPopup showCloseButton variant="inset">
          <DrawerHeader>
            {track ? (
              <>
                <div className="flex items-center gap-3.5 pe-8">
                  <div className="relative shrink-0">
                    <ArtworkImage
                      artworkId={track.artworkId}
                      className="size-16 rounded-[14px]"
                      kind="track"
                    />
                    {canEdit && (
                      <Tooltip>
                        <TooltipTrigger
                          aria-label="管理封面"
                          className="absolute inset-0 flex cursor-pointer items-end justify-end rounded-[14px] outline-none hover:bg-black/15 focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => setEditor('cover')}
                        >
                          <span className="m-1 grid size-6 place-items-center rounded-full bg-black/65 text-white">
                            <EditIcon aria-hidden="true" className="size-3.5" />
                          </span>
                        </TooltipTrigger>
                        <TooltipPopup>管理封面</TooltipPopup>
                      </Tooltip>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <DrawerTitle className="line-clamp-2 text-lg [overflow-wrap:anywhere]">
                      {track.title}
                    </DrawerTitle>
                    <DrawerDescription className="truncate">
                      {track.displayArtist}
                      {detail.album && (
                        <>
                          {' · '}
                          <Link
                            className="underline-offset-4 hover:underline focus-visible:underline"
                            params={{ albumId: detail.album.id }}
                            replace
                            to="/albums/$albumId"
                          >
                            {detail.album.title}
                          </Link>
                        </>
                      )}
                    </DrawerDescription>
                  </div>
                </div>
                <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                  <Button
                    onClick={() => {
                      if (isThisTrackCurrent) {
                        togglePlay()
                      } else if (index < 0) {
                        playTrack(track)
                      } else if (onPlay) {
                        onPlay(index)
                      } else {
                        playTrack(track, tracks, index)
                      }
                    }}
                    size="sm"
                    type="button"
                  >
                    {isThisTrackCurrent && isPlaying ? (
                      <PauseIcon aria-hidden="true" />
                    ) : (
                      <PlayIcon aria-hidden="true" />
                    )}
                    {isThisTrackCurrent && isPlaying ? '暂停' : '播放'}
                  </Button>
                  <Button
                    onClick={() => setPlaylistDialogOpen(true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    <PlaylistAddIcon aria-hidden="true" />
                    加入歌单
                  </Button>
                  <FavoriteButton
                    entityId={track.id}
                    entityType="TRACK"
                    label={track.title}
                    meta={{ track }}
                    size="icon-sm"
                    variant="secondary"
                  />
                </div>
              </>
            ) : (
              <DrawerTitle>曲目详情</DrawerTitle>
            )}
          </DrawerHeader>

          <DrawerPanel className="flex flex-col gap-5">
            {query.isLoading ? (
              <div className="flex flex-col gap-3">
                <Skeleton className="h-24 w-full rounded-[20px]" />
                <Skeleton className="h-40 w-full rounded-[20px]" />
                <Skeleton className="h-32 w-full rounded-[20px]" />
              </div>
            ) : query.isError ? (
              <Alert variant="error">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>
                  {query.error instanceof Error
                    ? query.error.message
                    : '加载曲目详情失败'}
                </AlertDescription>
              </Alert>
            ) : track && detail ? (
              <>
                {/* 基础标签 */}
                <section className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 ps-1">
                    <h3 className="font-medium text-muted-foreground text-xs">基础标签</h3>
                    {canEdit && (
                      <div className="flex gap-1">
                        <Button variant="ghost" size="xs" onClick={() => setEditor('match')}>在线匹配</Button>
                        <Button variant="ghost" size="xs" onClick={() => setEditor('tags')}>
                          编辑标签
                        </Button>
                      </div>
                    )}
                  </div>
                  <SegmentedList className="[overflow-wrap:anywhere] [&>li>div:has(>div+div)]:grid [&>li>div:has(>div+div)]:grid-cols-[max-content_minmax(0,1fr)] [&>li>div>div:first-child]:min-w-0 [&>li>div>div+div]:justify-end [&>li>div>div+div]:text-end">
                    <SegmentedListItem title="标题" trailing={track.title} />
                    <SegmentedListItem
                      title="艺术家"
                      trailing={track.displayArtist}
                    />
                    {detail.album && (
                      <SegmentedListActionItem
                        render={
                          <Link
                            params={{ albumId: detail.album.id }}
                            replace
                            to="/albums/$albumId"
                          />
                        }
                        title="专辑"
                        trailing={detail.album.title}
                      />
                    )}
                    {track.displayAlbumArtist && (
                      <SegmentedListItem
                        title="专辑艺术家"
                        trailing={track.displayAlbumArtist}
                      />
                    )}
                    <SegmentedListItem
                      title="碟号 / 音轨"
                      trailing={
                        <span className="tabular-nums">
                          {`第 ${track.discNumber}${track.discTotal ? `/${track.discTotal}` : ''} 碟`}
                          {track.trackNumber != null
                            ? ` · #${track.trackNumber}${track.trackTotal ? `/${track.trackTotal}` : ''}`
                            : ''}
                        </span>
                      }
                    />
                    {(track.releaseDate || track.year) && (
                      <SegmentedListItem
                        title="发行时间"
                        trailing={
                          <span className="tabular-nums">
                            {track.releaseDate ?? track.year}
                          </span>
                        }
                      />
                    )}
                    {detail.genres.length > 0 && (
                      <SegmentedListItem
                        description={
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {detail.genres.map((genre) => (
                              <Badge
                                className="h-auto max-w-full whitespace-normal"
                                key={genre.id}
                                render={
                                  <Link
                                    replace
                                    search={{ genreId: genre.id }}
                                    to="/tracks"
                                  />
                                }
                                size="sm"
                                variant="secondary"
                              >
                                {genre.name}
                              </Badge>
                            ))}
                          </span>
                        }
                        title="流派"
                      />
                    )}
                    {track.bpm != null && track.bpm > 0 && (
                      <SegmentedListItem
                        title="BPM"
                        trailing={
                          <span className="tabular-nums">{track.bpm}</span>
                        }
                      />
                    )}
                    {track.grouping && (
                      <SegmentedListItem
                        title="分组"
                        trailing={track.grouping}
                      />
                    )}
                    {track.comment && (
                      <SegmentedListItem
                        description={
                          <span className="whitespace-pre-wrap">
                            {track.comment}
                          </span>
                        }
                        title="备注"
                      />
                    )}
                  </SegmentedList>
                </section>

                {(activeLyrics || canEdit) && (
                  <section className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 ps-1">
                      <h3 className="font-medium text-muted-foreground text-xs">歌词</h3>
                      {canEdit && (
                        <Button variant="ghost" size="xs" onClick={() => setEditor('lyrics')}>
                          {lyricsEntries.some(entry => entry.item.isPrimary) ? '编辑歌词' : '添加歌词'}
                        </Button>
                      )}
                    </div>
                    {activeLyrics && (
                      <span className="px-1 font-mono text-muted-foreground text-xs">
                        {formatLyricsMeta(activeLyrics.item, {
                          isWordSynced: activeLyrics.parsed.isWordSynced,
                          offsetMs: activeLyrics.parsed.offsetMs,
                        })}
                      </span>
                    )}
                    {activeLyrics && lyricsEntries.length > 1 && (
                      <ConnectedButtonGroup
                        aria-label="歌词版本"
                        className="max-w-full self-start overflow-x-auto"
                        onValueChange={(nextValue) => {
                          if (typeof nextValue === 'string') {
                            setSelectedLyricsId(nextValue)
                          }
                        }}
                        size="sm"
                        value={activeLyrics.item.id}
                      >
                        {lyricsEntries.map((entry, index) => (
                          <ConnectedButtonGroupItem
                            key={entry.item.id}
                            value={entry.item.id}
                          >
                            {lyricsVariantLabels[index]}
                          </ConnectedButtonGroupItem>
                        ))}
                      </ConnectedButtonGroup>
                    )}
                    {activeLyrics ? (
                      <ScrollArea
                        overscrollContain
                        scrollFade
                        className="relative h-auto max-h-64 w-full rounded-[20px] bg-background **:data-[slot=scroll-area-viewport]:h-auto **:data-[slot=scroll-area-viewport]:max-h-64"
                      >
                        <pre className="whitespace-pre-wrap break-words px-4 py-3.5 font-sans text-foreground text-sm leading-relaxed">
                          {activeLyrics.parsed.isSynced
                            ? activeLyrics.parsed.lines
                                .map((line) =>
                                  line.translation
                                    ? `${line.text}\n${line.translation}`
                                    : line.text,
                                )
                                .join('\n')
                            : activeLyrics.parsed.plainText}
                        </pre>
                      </ScrollArea>
                    ) : (
                      <p className="px-1 text-sm text-muted-foreground">暂无歌词</p>
                    )}
                  </section>
                )}

                {/* 演职人员 */}
                {detail.credits.length > 0 && (
                  <section className="flex flex-col gap-2">
                    <h3 className="px-1 font-medium text-muted-foreground text-xs">
                      演职人员
                    </h3>
                    <SegmentedList>
                      {detail.credits.map((credit, index) => (
                        <SegmentedListActionItem
                          key={`${credit.artistId}-${credit.role}-${index}`}
                          render={
                            <Link
                              params={{ artistId: credit.artistId }}
                              replace
                              to="/artists/$artistId"
                            />
                          }
                          title={credit.name}
                          trailing={
                            <span className="text-muted-foreground text-xs">
                              {formatCreditRole(credit.role)}
                              {credit.subRole ? ` · ${credit.subRole}` : ''}
                            </span>
                          }
                        />
                      ))}
                    </SegmentedList>
                  </section>
                )}

                {/* 音频技术规格 */}
                <section className="flex flex-col gap-2">
                  <h3 className="px-1 font-medium text-muted-foreground text-xs">
                    音频技术规格
                  </h3>
                  <SegmentedList>
                    <SegmentedListItem
                      title="格式与编码"
                      trailing={
                        <span className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-xs">
                            {formatAudioContainerAndCodec(
                              track.containerFormat,
                              track.codec,
                            )}
                          </span>
                          <Badge
                            size="sm"
                            variant={track.isLossless ? 'success' : 'secondary'}
                          >
                            {track.isLossless ? '无损' : '有损'}
                          </Badge>
                        </span>
                      }
                    />
                    <SegmentedListItem
                      title="码率"
                      trailing={
                        <span className="tabular-nums">
                          {track.bitrateKbps > 0
                            ? `${track.bitrateKbps} kbps`
                            : '—'}
                        </span>
                      }
                    />
                    <SegmentedListItem
                      title="采样率"
                      trailing={
                        <span className="tabular-nums">
                          {dsdRateLabel
                            ? `${formatSampleRate(track.sampleRate)} (${dsdRateLabel})`
                            : formatSampleRate(track.sampleRate)}
                        </span>
                      }
                    />
                    <SegmentedListItem
                      title="位深"
                      trailing={
                        <span className="tabular-nums">
                          {formatBitDepth(track.bitDepth)}
                        </span>
                      }
                    />
                    <SegmentedListItem
                      title="声道"
                      trailing={formatChannels(track.channels)}
                    />
                    <SegmentedListItem
                      title="时长"
                      trailing={
                        <span className="tabular-nums">
                          {formatTrackDuration(track.durationMs)}
                        </span>
                      }
                    />
                    <SegmentedListItem
                      title="文件大小"
                      trailing={
                        <span className="tabular-nums">
                          {formatFileSize(track.fileSize)}
                        </span>
                      }
                    />
                    {trackRg && (
                      <SegmentedListItem
                        title="ReplayGain（音轨）"
                        trailing={
                          <span className="font-mono text-xs tabular-nums">
                            {trackRg}
                          </span>
                        }
                      />
                    )}
                    {albumRg && (
                      <SegmentedListItem
                        title="ReplayGain（专辑）"
                        trailing={
                          <span className="font-mono text-xs tabular-nums">
                            {albumRg}
                          </span>
                        }
                      />
                    )}
                    <SegmentedListItem
                      title="MIME 类型"
                      trailing={
                        <span className="font-mono text-xs">
                          {track.mimeType}
                        </span>
                      }
                    />
                  </SegmentedList>
                </section>

                {/* 文件与元数据 */}
                <section className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 ps-1">
                    <h3 className="font-medium text-muted-foreground text-xs">文件与元数据</h3>
                    {canEdit && (
                      <Button variant="ghost" size="xs" onClick={() => setEditor('writeback')}>
                        写回文件
                      </Button>
                    )}
                  </div>
                  <SegmentedList>
                    <SegmentedListItem
                      description={
                        <div className="mt-1 flex items-start gap-2">
                          <code className="min-w-0 flex-1 break-all font-mono text-foreground text-xs">
                            {track.relativePath}
                          </code>
                          <CopyButton
                            toastMessage="文件路径已复制"
                            value={track.relativePath}
                          />
                        </div>
                      }
                      title="相对路径"
                    />
                    <SegmentedListItem
                      title="元数据来源"
                      trailing={formatMetadataSource(track.metadataSource)}
                    />
                    <SegmentedListItem
                      title="写回状态"
                      trailing={
                        <Badge
                          size="sm"
                          variant={
                            track.writebackStatus === 'WRITE_FAILED'
                              ? 'error'
                              : track.writebackStatus === 'PENDING_WRITE'
                                ? 'warning'
                                : 'secondary'
                          }
                        >
                          {formatWritebackStatus(track.writebackStatus)}
                        </Badge>
                      }
                    />
                    <SegmentedListItem
                      title="内嵌封面"
                      trailing={track.hasEmbeddedCover ? '有' : '无'}
                    />
                    <SegmentedListItem
                      title="歌词"
                      trailing={
                        detail.lyrics.length > 0
                          ? `${detail.lyrics.length} 份`
                          : '无'
                      }
                    />
                    {track.musicbrainzRecordingId && (
                      <SegmentedListItem
                        description={
                          <div className="mt-1 flex items-center gap-2">
                            <code className="min-w-0 flex-1 break-all font-mono text-foreground text-xs">
                              {track.musicbrainzRecordingId}
                            </code>
                            <CopyButton
                              toastMessage="Recording ID 已复制"
                              value={track.musicbrainzRecordingId}
                            />
                            {canEdit && (
                              <Button
                                size="xs"
                                variant="ghost"
                                aria-label="移除 MusicBrainz Recording"
                                onClick={() => setEditor('recording')}
                              >
                                移除
                              </Button>
                            )}
                          </div>
                        }
                        title="MusicBrainz Recording"
                      />
                    )}
                    <SegmentedListItem
                      title="入库时间"
                      trailing={
                        <span className="tabular-nums">
                          {formatDateTime(track.createdAt)}
                        </span>
                      }
                    />
                  </SegmentedList>
                </section>
              </>
            ) : null}
          </DrawerPanel>
        </DrawerPopup>
      </Drawer>
      {open && canEdit && track && editor && (
        editor === 'match' ? <MatchDialog key={track.id} track={track} close={() => setEditor(null)} /> : editor === 'tags' || editor === 'recording'
          ? <TrackTagDialog removeRecording={editor === 'recording'} track={track} onClose={() => setEditor(null)} />
          : <MediaDialog mode={editor} track={track} close={() => setEditor(null)} />
      )}

      {track && (
        <AddToPlaylistDialog
          onOpenChange={setPlaylistDialogOpen}
          open={playlistDialogOpen}
          title={track.title}
          trackIds={[track.id]}
          user={user}
        />
      )}
    </>
  )
}
