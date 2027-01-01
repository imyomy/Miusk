import { Checkbox } from '@/components/ui/checkbox'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { hasPermission } from '@miusk/shared'
import { useRouteContext } from '@tanstack/react-router'
import type { TrackResponse } from '@miusk/shared'
import DeleteOutlineIcon from '~icons/material-symbols/delete-outline-rounded'
import EditIcon from '~icons/material-symbols/edit-rounded'
import GraphicEqIcon from '~icons/material-symbols/graphic-eq-rounded'
import ImageOutlineIcon from '~icons/material-symbols/image-outline-rounded'
import LyricsOutlineIcon from '~icons/material-symbols/lyrics-outline-rounded'
import MoreHorizIcon from '~icons/material-symbols/more-horiz'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import PlaylistAddIcon from '~icons/material-symbols/playlist-add-rounded'
import QueueAddIcon from '~icons/material-symbols/add-to-queue-rounded'
import QueueMusicIcon from '~icons/material-symbols/queue-music-rounded'
import InfoIcon from '~icons/material-symbols/info-outline-rounded'
import SellOutlineIcon from '~icons/material-symbols/sell-outline-rounded'
import TravelExploreIcon from '~icons/material-symbols/travel-explore-outline-rounded'
import { Badge } from '@/components/ui/badge'
import { hasOpenOverlay } from '@/lib/focus'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '@/components/ui/menu'
import {
  ContextMenu,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubPopup,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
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
import { useBrowseSession, useTaskLayer } from '@/hooks/task-history'
import {
  formatAudioBadgeLabel,
  formatAudioSpecSummary,
  formatTrackDuration,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { formatApiError, getApiClient } from '@/api/client'
import { toastManager } from '@/components/ui/toast'
import { ArtworkImage } from './artwork'
import { BatchMatchDialog } from './batch-match-dialog'
import { batchKinds, type BatchKind, type BatchMatchSource } from './batch-match'
import { TrackTagDialog } from './track-tag-dialog'
import { FavoriteButton } from './favorite-button'
import type { TrackSelection } from './track-actions'

interface TrackTableProps {
  selection: TrackSelection
  tracks: TrackResponse[]
  queueTracks?: TrackResponse[]
  mode?: 'cover' | 'trackNumber'
  showArtist?: boolean
  showYear?: boolean
  onPlay?: (index: number) => void
  onSelectAllResults?: () => void
  onInspectTrack: (trackId: string, index: number) => void
  onAddToPlaylist: (track: TrackResponse) => void
  onRemoveTrack?: (track: TrackResponse, index: number) => void
  removeLabel?: string
}

function isSelectAll(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
    !event.defaultPrevented && !event.isComposing && event.key.toLowerCase() === 'a'
}

const batchKindIcons = {
  tags: <SellOutlineIcon aria-hidden="true" />,
  lyrics: <LyricsOutlineIcon aria-hidden="true" />,
  artworkId: <ImageOutlineIcon aria-hidden="true" />,
}

export function TrackTable({
  selection,
  tracks,
  queueTracks,
  mode = 'cover',
  showArtist = true,
  showYear = false,
  onPlay,
  onSelectAllResults,
  onInspectTrack,
  onAddToPlaylist,
  onRemoveTrack,
  removeLabel = '移出歌单',
}: TrackTableProps) {
  const { currentIndex, queue, currentTrack, isPlaying, playTrack, togglePlay, enqueueNext, appendToQueue } =
    usePlayer()

  const { user } = useRouteContext({ from: '/_authenticated' })
  const session = useBrowseSession()
  const tableId = useId()
  const tagLayerName = `batch-tag-${tableId}`
  const [tagLayer, setTagLayer] = useTaskLayer<string>(tagLayerName)
  const previousTagLayer = useRef<string | null>(null)
  const selected = selection.active
  const chosen = selection.tracks ?? []
  const excluded = new Set(selection.excludedIds)
  const selectedIds = new Set(chosen.map((track) => track.id))
  const isSelected = (id: string) =>
    selection.kind === 'filtered' ? !excluded.has(id) : selectedIds.has(id)
  const [editTracks, setEditTracks] = useState<TrackResponse[]>()
  const [editResolving, setEditResolving] = useState(false)
  const [nativeContext, setNativeContext] = useState(false)
  const rangePointer = useRef(false)
  const editRequest = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      editRequest.current += 1
    }
  }, [])
  useEffect(() => {
    editRequest.current += 1
    setEditResolving(false)
    setEditTracks(undefined)
  }, [
    selection.filters,
    selection.kind === 'filtered' ? selection.excludedIds : undefined,
    selection.tracks,
    selection.total,
    selection.kind,
  ])
  useEffect(() => {
    if (previousTagLayer.current && !tagLayer) {
      editRequest.current += 1
      setEditResolving(false)
      setEditTracks(undefined)
    }
    previousTagLayer.current = tagLayer
  }, [tagLayer])
  useEffect(() => {
    const saved = session?.batchTracks?.[tagLayerName]
    if (tagLayer && !editTracks && saved?.length) {
      setEditTracks(saved)
    }
  }, [tagLayer, editTracks, session, tagLayerName])
  const [batch, setBatch] = useState<{ kind: BatchKind; source: BatchMatchSource }>()
  const byId = new Map<string, TrackResponse>()
  const duplicates = new Set<string>()
  for (const track of queueTracks ?? tracks) {
    if (byId.has(track.id)) duplicates.add(track.id)
    byId.set(track.id, track)
  }
  const unique = [...byId.values()]
  const chosenCount = selection.count
  const pageCount = unique.filter((track) => isSelected(track.id)).length
  const canEdit = hasPermission(user, 'METADATA_EDIT')
  const disabled = !canEdit || !chosenCount
  const toggleSelection = (track: TrackResponse) => selection.toggle(track)
  const allSelected = pageCount === unique.length && unique.length > 0
  const toggleAll = () => selection.togglePage(unique)
  function showTagEditor(tracks: TrackResponse[]) {
    if (session) {
      session.batchTracks ??= {}
      session.batchTracks[tagLayerName] = tracks
    }
    setEditTracks(tracks)
    setTagLayer('open')
  }
  async function openTagEditor() {
    if (!canEdit || !chosenCount || chosenCount > 500 || editResolving) return
    const request = ++editRequest.current
    setEditTracks(undefined)
    if (selection.kind !== 'filtered') {
      showTagEditor(chosen)
      return
    }
    setEditResolving(true)
    try {
      const api = await getApiClient()
      const created = await api.metadata.createTrackSelection({ ...selection.filters, excludeIds: selection.excludedIds })
      if (!mounted.current || editRequest.current !== request) return
      if (created.total > 500)
        throw Error('批量编辑标签一次最多 500 首')
      if (created.total !== chosenCount)
        throw Error('所选曲目已变化，请重新选择')
      const page = await api.metadata.loadTrackSelectionPage({ selectionId: created.selectionId, offset: 0, limit: 500 })
      if (!mounted.current || editRequest.current !== request) return
      const resolved = page.items.map((item) => item.track)
      if (resolved.length !== page.total)
        throw Error('所选曲目已变化，请重新选择')
      showTagEditor(resolved)
    } catch (error) {
      if (!mounted.current || editRequest.current !== request) return
      toastManager.add({ type: 'error', title: formatApiError(error) })
    } finally {
      if (mounted.current && editRequest.current === request) setEditResolving(false)
    }
  }
  function closeTagEditor() {
    editRequest.current += 1
    setEditResolving(false)
    setEditTracks(undefined)
    setTagLayer(null)
  }
  function openBatchMatch(kind: BatchKind) {
    if (selection.kind === 'filtered') {
      setBatch({
        kind,
        source: {
          kind: 'selection',
          filters: selection.filters ?? {},
          excludeIds: selection.excludedIds,
          total: chosenCount,
        },
      })
    } else {
      setBatch({ kind, source: { kind: 'tracks', tracks: chosen } })
    }
  }
  const activeQueue = queueTracks ?? tracks

  const handlePointerDownCapture = (event: ReactPointerEvent<HTMLTableElement>) => {
    const target = event.target instanceof Element ? event.target : null
    const textSelection = typeof window === 'undefined' ? null : window.getSelection()
    setNativeContext(
      Boolean(target?.closest('a[href], input, textarea, select, [contenteditable="true"]')) ||
        Boolean(textSelection && !textSelection.isCollapsed && textSelection.toString().trim()),
    )
  }

  // Only the tracks page owns a page-wide shortcut. Other views may contain several tables.
  useEffect(() => {
    if (!canEdit || (!onSelectAllResults && !selected)) return
    function handleSelectionKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const action = event.key === 'Escape' && selected ? selection.clear
        : isSelectAll(event) ? onSelectAllResults : undefined
      if (!action) return
      const target = event.target
      if (target instanceof Element && target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]',
      )) return
      if (hasOpenOverlay()) return
      event.preventDefault()
      action()
    }
    window.addEventListener('keydown', handleSelectionKey)
    return () => window.removeEventListener('keydown', handleSelectionKey)
  }, [canEdit, onSelectAllResults, selected, selection.clear])

  const handleTableKeyDown = (event: ReactKeyboardEvent<HTMLTableElement>) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target || target.closest('input, textarea, select, [contenteditable="true"]')) return
    const rows = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(':scope > tbody > tr[data-slot="table-row"]'),
    )
    const row = target.closest('tr[data-slot="table-row"]')
    const rowIndex = row ? rows.indexOf(row as HTMLElement) : -1
    if (rowIndex < 0) return
    if (!onSelectAllResults && isSelectAll(event.nativeEvent)) {
      if (!canEdit) return
      event.preventDefault()
      if (!selection.active) selection.select(unique)
      else selection.selectPage(unique)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const nextIndex = Math.min(
      Math.max(rowIndex + (event.key === 'ArrowDown' ? 1 : -1), 0),
      rows.length - 1,
    )
    if (nextIndex === rowIndex) return
    const nextTrack = tracks[nextIndex]
    if (event.shiftKey && canEdit && nextTrack) {
      selection.selectTo(nextTrack, tracks, tracks[rowIndex]?.id)
    }
    rows[nextIndex]
      .querySelector<HTMLElement>('[data-slot="table-row-action"]')
      ?.focus()
  }

  const table = (
    <Table
      className="table-fixed"
      onKeyDown={handleTableKeyDown}
      onPointerDownCapture={handlePointerDownCapture}
      render={<div className="@container" style={{ overflow: 'visible' }} />}
      variant="segmented"
    >
      <TableHeader className="sticky top-[calc(4rem+env(safe-area-inset-top,0px)+var(--desktop-titlebar-top,0px))] z-10 bg-background">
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
                  已选 {chosenCount.toLocaleString('zh-CN')} 首
                </span>
                <Button className="hidden @lg:inline-flex" variant="ghost" size="xs" onClick={selection.clear}>
                  取消
                </Button>
              </div>
            ) : '曲目'}
          </TableHead>
          {showArtist && <TableHead className="hidden w-1/4 @xl:table-cell">艺术家</TableHead>}
          <TableHead className="hidden w-56 @3xl:table-cell">规格</TableHead>
          {showYear && <TableHead className="hidden w-16 @5xl:table-cell">年份</TableHead>}
          <TableHead className="hidden w-16 text-end @lg:table-cell">{!selected && '时长'}</TableHead>
          <TableHead className="w-22 text-end">
            {selected ? (
              // Extend into the empty duration heading without resizing the body columns.
              <div className="flex justify-end gap-1">
                <Button
                  aria-label="编辑标签"
                  className="px-2"
                  size="xs"
                  variant="secondary"
                  disabled={disabled || chosenCount > 500 || editResolving}
                  title={chosenCount > 500 ? '批量编辑标签一次最多 500 首' : undefined}
                  onClick={() => void openTagEditor()}
                >
                  编辑<span className="hidden @min-[22rem]:contents">标签</span>
                </Button>
                <Menu>
                  <MenuTrigger render={<Button aria-label="在线匹配" size="xs" className="px-2" disabled={disabled} />}>
                    <span className="hidden @min-[22rem]:contents">在线</span>匹配
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {(Object.keys(batchKinds) as BatchKind[]).map((kind) => (
                      <MenuItem key={kind} onClick={() => openBatchMatch(kind)}>
                        {batchKindIcons[kind]}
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
            else {
              const queueIndex = activeQueue === tracks ? index : activeQueue.indexOf(track)
              playTrack(
                track,
                activeQueue,
                queueIndex >= 0 ? queueIndex : undefined,
              )
            }
          }
          const isCurrentPlaying = isCurrent && isPlaying
          const specSummary = formatAudioSpecSummary(track)
          const rowSelected = isSelected(track.id)
          const collectionContext = selected && rowSelected

          return (
            <ContextMenu disabled={nativeContext} key={`${track.id}-${index}`}>
              <ContextMenuTrigger
                data-slot="table-row"
                render={
                  <TableRow
                    aria-selected={selected ? rowSelected : undefined}
                    className="group"
                    data-state={selected && rowSelected ? 'selected' : undefined}
                  />
                }
                style={nativeContext ? { WebkitTouchCallout: 'default' } : undefined}
              >
              <TableCell className="w-14! pe-0">
                {selected && canEdit ? (
                  <TableRowControls className="pointer-events-none h-9 w-9 justify-center [&>[role=checkbox]]:pointer-events-auto">
                    <Checkbox
                      aria-label={`选择《${track.title}》`}
                      checked={rowSelected}
                      onCheckedChange={() => {
                        if (rangePointer.current) {
                          rangePointer.current = false
                          selection.selectTo(track, tracks)
                        } else {
                          toggleSelection(track)
                        }
                      }}
                      onPointerDown={(event) => {
                        rangePointer.current = event.shiftKey
                      }}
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
                      priority={index < 10}
                      size={128}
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
                  onClick={(event) => {
                    if (!selected) {
                      onInspectTrack(track.id, index)
                    } else if (event.shiftKey) {
                      selection.selectTo(track, tracks)
                    } else {
                      toggleSelection(track)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    onInspectTrack(track.id, index)
                  }}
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
              </ContextMenuTrigger>
              <ContextMenuPopup>
                {collectionContext ? (
                  <>
                    <ContextMenuGroup>
                      <ContextMenuGroupLabel>
                        已选 {chosenCount.toLocaleString('zh-CN')} 首
                      </ContextMenuGroupLabel>
                    </ContextMenuGroup>
                    {canEdit && (
                      <>
                        <ContextMenuItem
                          disabled={chosenCount > 500 || editResolving}
                          onClick={() => void openTagEditor()}
                        >
                          <EditIcon aria-hidden="true" />
                          编辑标签
                        </ContextMenuItem>
                        <ContextMenuSub>
                          <ContextMenuSubTrigger>
                            <TravelExploreIcon aria-hidden="true" />
                            在线匹配
                          </ContextMenuSubTrigger>
                          <ContextMenuSubPopup>
                            {(Object.keys(batchKinds) as BatchKind[]).map((kind) => (
                              <ContextMenuItem
                                key={kind}
                                onClick={() => openBatchMatch(kind)}
                              >
                                {batchKindIcons[kind]}
                                批量匹配{batchKinds[kind]}
                              </ContextMenuItem>
                            ))}
                          </ContextMenuSubPopup>
                        </ContextMenuSub>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <ContextMenuGroup>
                      <ContextMenuGroupLabel className="max-w-full truncate">
                        单项 · {track.title}
                      </ContextMenuGroupLabel>
                    </ContextMenuGroup>
                    <ContextMenuItem onClick={() => onInspectTrack(track.id, index)}>
                      <InfoIcon aria-hidden="true" />
                      查看详情
                    </ContextMenuItem>
                    <ContextMenuItem onClick={play}>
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
                    <ContextMenuItem onClick={() => onAddToPlaylist(track)}>
                      <PlaylistAddIcon aria-hidden="true" />
                      添加到歌单
                    </ContextMenuItem>
                    {onRemoveTrack && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          onClick={() => onRemoveTrack(track, index)}
                          variant="destructive"
                        >
                          <DeleteOutlineIcon aria-hidden="true" />
                          {removeLabel}
                        </ContextMenuItem>
                      </>
                    )}
                  </>
                )}
              </ContextMenuPopup>
            </ContextMenu>
          )
        })}
      </TableBody>
    </Table>
  )

  return (
    <>
      {table}
      {batch && (
        <BatchMatchDialog
          kind={batch.kind}
          source={batch.source}
          close={() => setBatch(undefined)}
        />
      )}
      {editTracks?.[0] && (
        <TrackTagDialog
          track={editTracks[0]}
          selection={editTracks}
          onClose={closeTagEditor}
          onSaved={() => selection.clear()}
        />
      )}
    </>
  )
}
