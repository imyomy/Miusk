import { Checkbox } from '@/components/ui/checkbox'
import { useState } from 'react'
import { hasPermission } from '@miusk/shared'
import { useRouteContext } from '@tanstack/react-router'
import type { TrackResponse } from '@miusk/shared'
import DeleteOutlineIcon from '~icons/material-symbols/delete-outline-rounded'
import GraphicEqIcon from '~icons/material-symbols/graphic-eq-rounded'
import MoreHorizIcon from '~icons/material-symbols/more-horiz'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import PlaylistAddIcon from '~icons/material-symbols/playlist-add-rounded'
import QueueAddIcon from '~icons/material-symbols/add-to-queue-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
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
import { BatchMatchDialog } from './batch-match-dialog'
import { batchKinds, type BatchKind } from './batch-match'
import { TrackTagDialog } from './track-tag-dialog'
import { FavoriteButton } from './favorite-button'
import type { TrackSelection } from './track-actions'

interface TrackTableProps {
  selectingAll?: boolean
  selection: TrackSelection
  tracks: TrackResponse[]
  queueTracks?: TrackResponse[]
  mode?: 'cover' | 'trackNumber'
  showArtist?: boolean
  showYear?: boolean
  onPlay?: (index: number) => void
  onInspectTrack: (trackId: string, index: number) => void
  onAddToPlaylist: (track: TrackResponse) => void
  onRemoveTrack?: (track: TrackResponse, index: number) => void
  removeLabel?: string
}

export function TrackTable({
  selection,
  selectingAll,
  tracks,
  queueTracks,
  mode = 'cover',
  showArtist = true,
  showYear = false,
  onPlay,
  onInspectTrack,
  onAddToPlaylist,
  onRemoveTrack,
  removeLabel = '移出歌单',
}: TrackTableProps) {
  const { currentIndex, queue, currentTrack, isPlaying, playTrack, togglePlay, enqueueNext, appendToQueue } =
    usePlayer()

  const { user } = useRouteContext({ from: '/_authenticated' })
  const { tracks: selected, select: setSelected } = selection
  const [batchOpen, setBatchOpen] = useState(false)
  const [batch, setBatch] = useState<{ kind: BatchKind; tracks: TrackResponse[] }>()
  const byId = new Map<string, TrackResponse>()
  const duplicates = new Set<string>()
  for (const track of queueTracks ?? tracks) {
    if (byId.has(track.id)) duplicates.add(track.id)
    byId.set(track.id, track)
  }
  const unique = [...byId.values()]
  const chosen = selected ?? []
  const selectedIds = new Set(chosen.map((track) => track.id))
  const pageCount = unique.filter((track) => selectedIds.has(track.id)).length
  const canEdit = hasPermission(user, 'METADATA_EDIT')
  const disabled = !canEdit || !chosen.length
  const toggleSelection = (track: TrackResponse) => {
    if (selected) {
      setSelected(selectedIds.has(track.id) ? selected.filter((t) => t.id !== track.id) : [...selected, track])
    }
  }
  const allSelected = pageCount === unique.length
  const toggleAll = () =>
    setSelected(
      allSelected
        ? chosen.filter((track) => !byId.has(track.id))
        : [...chosen, ...unique.filter((track) => !selectedIds.has(track.id))],
    )
  const activeQueue = queueTracks ?? tracks

  const table = (
    <Table
      inert={selectingAll}
      className="table-fixed"
      render={<div className="@container" style={{ overflow: 'visible' }} />}
      variant="segmented"
    >
      <TableHeader className={selected ? 'sticky top-[calc(4rem+env(safe-area-inset-top,0px))] z-10 bg-background' : undefined}>
        <TableRow>
          <TableHead className="w-14!">
            {selected ? (
              <div className="flex w-9 justify-center">
                <Checkbox
                  aria-label={allSelected ? '取消全选本页' : '全选本页'}
                  checked={allSelected}
                  indeterminate={!allSelected && pageCount > 0}
                  onCheckedChange={toggleAll}
                />
              </div>
            ) : mode === 'trackNumber' ? '#' : null}
          </TableHead>
          <TableHead>
            {selected ? (
              <div className="flex items-center gap-1">
                <span className="text-foreground tabular-nums" role="status">
                  已选 {chosen.length} 首
                </span>
                <Button className="hidden @lg:inline-flex" variant="ghost" size="xs" onClick={() => setSelected(null)}>
                  取消
                </Button>
              </div>
            ) : '曲目'}
          </TableHead>
          {showArtist && <TableHead className="hidden w-1/4 @xl:table-cell">艺术家</TableHead>}
          <TableHead className="hidden w-56 @3xl:table-cell">规格</TableHead>
          {showYear && <TableHead className="hidden w-16 @5xl:table-cell">年份</TableHead>}
          <TableHead className="hidden w-16 text-end @lg:table-cell">{!selected && '时长'}</TableHead>
          <TableHead className={selected ? 'w-40 text-end' : 'w-22 text-end'}>
            {selected ? (
              <div className="flex justify-end gap-1">
                <Button
                  className="px-2"
                  size="xs"
                  variant="secondary"
                  disabled={disabled || chosen.length > 500}
                  title={chosen.length > 500 ? '批量编辑标签一次最多 500 首' : undefined}
                  onClick={() => setBatchOpen(true)}
                >
                  编辑标签
                </Button>
                <Menu>
                  <MenuTrigger render={<Button size="xs" className="px-2" disabled={disabled} />}>
                    在线匹配
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {(Object.keys(batchKinds) as BatchKind[]).map((kind) => (
                      <MenuItem key={kind} onClick={() => setBatch({ kind, tracks: chosen })}>
                        批量匹配{batchKinds[kind]}
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
              </div>
            ) : '操作'}
          </TableHead>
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
                  <TableRowControls className="pointer-events-none h-9 w-9 justify-center [&>[role=checkbox]]:pointer-events-auto">
                    <Checkbox
                      aria-label={`选择《${track.title}》`}
                      checked={selectedIds.has(track.id)}
                      onCheckedChange={() => toggleSelection(track)}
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
                  onClick={() => selected ? toggleSelection(track) : onInspectTrack(track.id, index)}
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
              <TableCell className="text-end">
                {selected ? (
                  <span className="text-xs text-muted-foreground tabular-nums @lg:hidden">
                    {formatTrackDuration(track.durationMs)}
                  </span>
                ) : (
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
                          <MenuItem onClick={() => enqueueNext(track)}>
                            <QueueMusicIcon aria-hidden="true" />
                            下一首播放
                          </MenuItem>
                          <MenuItem onClick={() => appendToQueue(track)}>
                            <QueueAddIcon aria-hidden="true" />
                            加入队列
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem onClick={() => onAddToPlaylist(track)}>
                            <PlaylistAddIcon aria-hidden="true" />
                            添加到歌单
                          </MenuItem>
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
                )}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )

  return (
    <>
      {table}
      {batch && <BatchMatchDialog {...batch} close={() => setBatch(undefined)} />}
      {batchOpen && chosen[0] && (
        <TrackTagDialog
          track={chosen[0]}
          selection={chosen}
          onClose={() => setBatchOpen(false)}
          onSaved={() => setSelected(null)}
        />
      )}
    </>
  )
}
