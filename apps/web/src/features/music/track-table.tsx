import { Checkbox } from '@/components/ui/checkbox'
import { useState } from 'react'
import { hasPermission } from '@miusk/shared'
import EditIcon from '~icons/material-symbols/edit-rounded'
import EditNoteIcon from '~icons/material-symbols/edit-note-rounded'
import { Link, useRouteContext } from '@tanstack/react-router'
import type { TrackResponse } from '@miusk/shared'
import DeleteOutlineIcon from '~icons/material-symbols/delete-outline-rounded'
import GraphicEqIcon from '~icons/material-symbols/graphic-eq-rounded'
import InfoOutlineIcon from '~icons/material-symbols/info-outline-rounded'
import MoreHorizIcon from '~icons/material-symbols/more-horiz'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import PlaylistAddIcon from '~icons/material-symbols/playlist-add-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import { AlbumIcon } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '@/components/ui/menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowAction,
  TableRowControls,
} from '@/components/ui/table'
import { usePlayer } from '@/features/player/player-context'
import {
  formatAudioBadgeLabel,
  formatAudioSpecSummary,
  formatTrackDuration,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { ArtworkImage } from './artwork'
import { TrackTagDialog } from './track-tag-dialog'
import { FavoriteButton } from './favorite-button'

interface TrackTableProps {
  tracks: TrackResponse[]
  queueTracks?: TrackResponse[]
  mode?: 'cover' | 'trackNumber'
  showArtist?: boolean
  showYear?: boolean
  showAlbumLink?: boolean
  onPlay?: (index: number) => void
  onInspectTrack: (trackId: string) => void
  onAddToPlaylist: (track: TrackResponse) => void
  onRemoveTrack?: (track: TrackResponse, index: number) => void
  removeLabel?: string
}

export function TrackTable({
  tracks,
  queueTracks,
  mode = 'cover',
  showArtist = true,
  showYear = false,
  showAlbumLink = true,
  onPlay,
  onInspectTrack,
  onAddToPlaylist,
  onRemoveTrack,
  removeLabel = '移出歌单',
}: TrackTableProps) {
  const { currentIndex, queue, currentTrack, isPlaying, playTrack, togglePlay, enqueueNext, appendToQueue } =
    usePlayer()

  const { user } = useRouteContext({ from: '/_authenticated' })
  const [editing, setEditing] = useState<TrackResponse | null>(null)
  const [selected, setSelected] = useState<string[] | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const byId = new Map<string, TrackResponse>()
  const duplicates = new Set<string>()
  for (const track of tracks) {
    if (byId.has(track.id)) duplicates.add(track.id)
    byId.set(track.id, track)
  }
  const unique = [...byId.values()]
  const selectedIds = new Set(selected)
  const chosen = unique.filter((t) => selectedIds.has(t.id))
  const canEdit = hasPermission(user, 'METADATA_EDIT')
  const toggleSelection = (id: string) => {
    setSelected((ids) => {
      if (!ids) return null
      return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]
    })
  }
  const activeQueue = queueTracks ?? tracks

  const table = (
    <Table
      className="table-fixed"
      render={<div className="@container" style={{ overflow: 'visible' }} />}
      variant="segmented"
    >
      <TableHeader className={selected ? 'collapse @lg:visible' : undefined}>
        <TableRow>
          <TableHead className="w-14">{mode === 'trackNumber' ? '#' : ''}</TableHead>
          <TableHead>
            <div className="flex items-center gap-2">
              <span className="hidden @md:inline">曲目</span>
              {canEdit && !selected && (
                <Button
                  type="button"
                  aria-label="批量编辑标签"
                  size="sm"
                  variant="secondary"
                  onClick={() => setSelected([])}
                >
                  <EditNoteIcon aria-hidden="true" />
                  <span>批量编辑<span className="hidden @xs:inline">标签</span></span>
                </Button>
              )}
            </div>
          </TableHead>
          {showArtist && <TableHead className="hidden w-1/4 @xl:table-cell">艺术家</TableHead>}
          <TableHead className="hidden w-56 @3xl:table-cell">规格</TableHead>
          {showYear && <TableHead className="hidden w-16 @5xl:table-cell">年份</TableHead>}
          <TableHead className="hidden w-16 text-end @lg:table-cell">时长</TableHead>
          {!selected && <TableHead className="w-22 text-end">操作</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {tracks.map((track, index) => {
          const isCurrent = currentTrack?.id === track.id && (
            !duplicates.has(track.id) || (queue.length === tracks.length && currentIndex === index)
          )
          const play = () => {
            if (isCurrent) togglePlay()
            else if (onPlay) onPlay(index)
            else playTrack(track, activeQueue, activeQueue === tracks ? index : undefined)
          }
          const isCurrentPlaying = isCurrent && isPlaying
          const specSummary = formatAudioSpecSummary(track)

          return (
            <TableRow
              aria-selected={selected ? selectedIds.has(track.id) : undefined}
              data-state={selectedIds.has(track.id) ? 'selected' : undefined}
              className="group"
              key={`${track.id}-${index}`}
            >
              <TableCell className="w-14! pe-0">
                {selected && canEdit ? (
                  <TableRowControls>
                    <Checkbox
                      aria-label={`选择《${track.title}》`}
                      checked={selectedIds.has(track.id)}
                      onCheckedChange={() => toggleSelection(track.id)}
                    />
                  </TableRowControls>
                ) : mode === 'trackNumber' ? (
                  <button
                    aria-label={
                      isCurrentPlaying ? `暂停「${track.title}」` : `播放「${track.title}」`
                    }
                    className={cn(
                      'relative z-1 flex size-8 cursor-pointer items-center justify-center rounded-full text-xs tabular-nums outline-none transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring',
                      isCurrent ? 'font-semibold text-primary' : 'text-muted-foreground',
                    )}
                    onClick={play}
                    type="button"
                  >
                    <span className="group-hover:hidden group-focus-within:hidden">
                      {isCurrentPlaying ? (
                        <GraphicEqIcon aria-hidden="true" className="size-4 text-primary" />
                      ) : (
                        (track.trackNumber ?? index + 1)
                      )}
                    </span>
                    <span className="hidden group-hover:flex group-focus-within:flex">
                      {isCurrentPlaying ? (
                        <PauseIcon aria-hidden="true" className="size-4" />
                      ) : (
                        <PlayIcon aria-hidden="true" className="size-4" />
                      )}
                    </span>
                  </button>
                ) : (
                  <button
                    aria-label={
                      isCurrentPlaying ? `暂停「${track.title}」` : `播放「${track.title}」`
                    }
                    className="relative z-1 block size-9 shrink-0 cursor-pointer overflow-hidden rounded-[9px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={play}
                    type="button"
                  >
                    <ArtworkImage
                      artworkId={track.artworkId}
                      className="size-9 rounded-[9px]"
                      kind="track"
                      thumbnail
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
                        <PauseIcon className="size-4.5" />
                      ) : (
                        <PlayIcon className="size-4.5" />
                      )}
                    </span>
                  </button>
                )}
              </TableCell>

              {/* 曲目标题 */}
              <TableCell className="min-w-0">
                <TableRowAction
                  className="flex w-full flex-col items-start gap-0.5 text-start"
                  onClick={() => selected ? toggleSelection(track.id) : onInspectTrack(track.id)}
                >
                  <span
                    className={cn(
                      'block w-full truncate font-medium leading-snug',
                      isCurrent && 'text-primary',
                    )}
                    title={track.title}
                  >
                    {track.title}
                  </span>
                  {showArtist && (
                    <span
                      className="block w-full truncate font-normal text-muted-foreground text-xs @xl:hidden"
                      title={track.displayArtist}
                    >
                      {track.displayArtist}
                    </span>
                  )}
                </TableRowAction>
              </TableCell>

              {/* 艺术家 */}
              {showArtist && (
                <TableCell className="hidden text-muted-foreground @xl:table-cell">
                  <span className="block truncate" title={track.displayArtist}>
                    {track.displayArtist}
                  </span>
                </TableCell>
              )}

              {/* 规格 */}
              <TableCell className="hidden w-56 @3xl:table-cell">
                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                  <Badge size="sm" variant={track.isLossless ? 'success' : 'secondary'}>
                    {formatAudioBadgeLabel(track)}
                  </Badge>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {specSummary}
                  </span>
                </span>
              </TableCell>

              {/* 年份 */}
              {showYear && (
                <TableCell className="hidden whitespace-nowrap text-muted-foreground text-xs tabular-nums @5xl:table-cell">
                  {track.year ?? '—'}
                </TableCell>
              )}

              {/* 时长 */}
              <TableCell className="hidden whitespace-nowrap text-end text-muted-foreground text-xs tabular-nums @lg:table-cell">
                {formatTrackDuration(track.durationMs)}
              </TableCell>

              {/* 操作 */}
              {!selected && <TableCell className="text-end">
                <TableRowControls>
                  <div className="inline-flex items-center gap-0.5">
                    <FavoriteButton
                      entityId={track.id}
                      entityType="TRACK"
                      label={track.title}
                      meta={{ track }}
                      size="icon-xs"
                    />
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            aria-label={`「${track.title}」更多操作`}
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          />
                        }
                      >
                        <MoreHorizIcon aria-hidden="true" />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem onClick={play}>
                          {isCurrentPlaying ? (
                            <PauseIcon aria-hidden="true" />
                          ) : (
                            <PlayIcon aria-hidden="true" />
                          )}
                          {isCurrentPlaying ? '暂停' : '立即播放'}
                        </MenuItem>
                        <MenuItem onClick={() => enqueueNext(track)}>
                          <QueueMusicIcon aria-hidden="true" />
                          下一首播放
                        </MenuItem>
                        <MenuItem onClick={() => appendToQueue(track)}>
                          <PlaylistAddIcon aria-hidden="true" />
                          加入队列
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem onClick={() => onInspectTrack(track.id)}>
                          <InfoOutlineIcon aria-hidden="true" />
                          音频信息与标签
                        </MenuItem>
                        {canEdit && (
                          <>
                            <MenuItem onClick={() => setEditing(track)}>
                              <EditIcon aria-hidden="true" />
                              编辑标签
                            </MenuItem>
                            <MenuItem onClick={() => setSelected([track.id])}>
                              <EditNoteIcon aria-hidden="true" />
                              <span>批量编辑<span className="hidden @xs:inline">标签</span></span>
                            </MenuItem>
                          </>
                        )}
                        <MenuItem onClick={() => onAddToPlaylist(track)}>
                          <PlaylistAddIcon aria-hidden="true" />
                          添加到歌单
                        </MenuItem>
                        {showAlbumLink && track.albumId && (
                          <MenuItem
                            render={
                              <Link
                                params={{ albumId: track.albumId }}
                                to="/albums/$albumId"
                              />
                            }
                          >
                            <AlbumIcon className="size-4" />
                            查看专辑
                          </MenuItem>
                        )}
                        {onRemoveTrack && (
                          <>
                            <MenuSeparator />
                            <MenuItem
                              onClick={() => onRemoveTrack(track, index)}
                              variant="destructive"
                            >
                              <DeleteOutlineIcon aria-hidden="true" />
                              {removeLabel}
                            </MenuItem>
                          </>
                        )}
                      </MenuPopup>
                    </Menu>
                  </div>
                </TableRowControls>
              </TableCell>}
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )

  return (
    <>
      {canEdit && selected && (
        <div className="sticky top-[calc(4.25rem+env(safe-area-inset-top,0px))] z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-popover p-2 shadow-sm">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              setSelected(chosen.length === unique.length ? [] : unique.map((t) => t.id))
            }
          >
            {chosen.length === unique.length ? '取消全选' : '全选本页'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ms-auto"
            onClick={() => setSelected(null)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!chosen.length || chosen.length > 500}
            onClick={() => setBatchOpen(true)}
          >
            编辑标签 · {chosen.length}
          </Button>
          {chosen.length > 500 && <span className="text-xs">一次最多可编辑 500 首</span>}
        </div>
      )}
      {table}
      {batchOpen && chosen[0] && (
        <TrackTagDialog
          track={chosen[0]}
          selection={chosen}
          onClose={() => setBatchOpen(false)}
          onSaved={() => setSelected(null)}
        />
      )}
      {editing && <TrackTagDialog track={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
