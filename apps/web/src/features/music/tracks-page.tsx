import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type {
  GenreResponse,
  LibraryResponse,
  TrackResponse,
  UserProfileResponse,
} from '@miusk/shared'
import { callApi } from '@/api/client'
import { shuffleTracks } from './track-row-utils'
import SelectAllIcon from '~icons/material-symbols/select-all-rounded'
import DeselectIcon from '~icons/material-symbols/deselect-rounded'
import { TrackIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { usePlayer } from '@/features/player/player-context'
import { AddToPlaylistDialog } from './add-to-playlist-dialog'
import type { BrowseScope, SortOrder } from './albums-page'
import { BrowseToolbar } from './browse-toolbar'
import { useBrowseSearch } from './use-browse-search'
import { PaginationBar } from './pagination-bar'
import { TrackDetailDrawer } from './track-detail-drawer'
import { PlayButtons, SelectTracksButton, useTrackSelection } from './track-actions'
import { TrackTable } from './track-table'
import { FavoritesError } from './favorites-error'
import { useFavorites } from './use-favorites'
import { validateSelectionState } from './track-selection'
import { hasSearchValues, useBrowseSession } from '@/hooks/task-history'
import { useTaskLayer } from '@/hooks/task-history'
import { useFocusReturn } from '@/hooks/use-focus-return'

export type TrackSort =
  'title' | 'artist' | 'year' | 'duration' | 'bitrate' | 'recent'

export interface TracksSearchParams {
  q?: string
  libraryId?: string
  genreId?: string
  sort?: TrackSort
  order?: SortOrder
  scope?: BrowseScope
  page?: number
}

const TRACK_SORT_ITEMS: Array<{ value: TrackSort; label: string }> = [
  { value: 'title', label: '曲名' },
  { value: 'artist', label: '艺术家' },
  { value: 'year', label: '年份' },
  { value: 'duration', label: '时长' },
  { value: 'bitrate', label: '码率' },
  { value: 'recent', label: '最近添加' },
]

export const TRACKS_PAGE_SIZE = 50

interface TracksPageProps {
  tracks: TrackResponse[]
  total: number
  libraries: LibraryResponse[]
  genres: GenreResponse[]
  search: TracksSearchParams
  user: UserProfileResponse
}

export function TracksPage({
  tracks,
  total,
  libraries,
  genres,
  search,
  user,
}: TracksPageProps) {
  const navigate = useNavigate({ from: '/tracks' })
  const session = useBrowseSession()
  const memory = session
    ? (session.tracks ??= { search: {}, y: 0, selection: null })
    : undefined
  const explicitSearch = hasSearchValues(search)
  const [restoring, setRestoring] = useState(() =>
    Boolean(memory && !explicitSearch && hasSearchValues(memory.search)),
  )
  const restoreY = useRef<number | null>(
    !explicitSearch && memory ? memory.y : null,
  )
  const routePath = useRef(
    typeof window === 'undefined' ? '' : window.location.pathname,
  )
  const effectiveSearch = restoring && memory ? memory.search : search
  const selectionScope = JSON.stringify({
    q: effectiveSearch.q?.trim() ?? '',
    libraryId: effectiveSearch.libraryId ?? '',
    genreId: effectiveSearch.genreId ?? '',
    scope: effectiveSearch.scope ?? 'all',
  })
  const { playQueue, playCatalog } = usePlayer()
  const [loading, setLoading] = useState<'shuffle' | 'ordered' | null>(null)
  const favoritesQuery = useFavorites()
  const { favorites, isLoading: favoritesLoading, isError } = favoritesQuery

  const scope: BrowseScope = search.scope ?? 'all'
  const sort: TrackSort = search.sort ?? 'title'
  const order: SortOrder =
    search.order ??
    (sort === 'recent' || sort === 'year' || sort === 'bitrate'
      ? 'desc'
      : 'asc')
  const page = search.page ?? 1
  const libraryId = search.libraryId ?? ''
  const genreId = search.genreId ?? ''

  const [detailTrackId, setDetailTrackId] = useTaskLayer<string>('detail')
  const detailOpen = detailTrackId !== null
  const detailTrigger = useRef<HTMLElement | null>(null)
  const [playlistTrack, setPlaylistTrack] = useState<TrackResponse | null>(null)
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)

  const updateSearch = (patch: Partial<TracksSearchParams>) => {
    void navigate({
      search: (prev) => {
        const next: TracksSearchParams = { ...prev, ...patch }
        if (!next.q?.trim()) delete next.q
        if (!next.libraryId) delete next.libraryId
        if (!next.genreId) delete next.genreId
        if (!next.sort || next.sort === 'title') delete next.sort
        if (!next.order) delete next.order
        if (!next.scope || next.scope === 'all') delete next.scope
        if (!next.page || next.page <= 1) delete next.page
        return next
      },
      replace: true,
    })
  }

  const searchInput = useBrowseSearch(effectiveSearch.q, (q) => updateSearch({ q, page: undefined }))

  useLayoutEffect(() => {
    if (restoring && memory) {
      void navigate({ search: memory.search, replace: true })
    }
  }, [restoring, memory])
  useEffect(() => {
    if (restoring && hasSearchValues(search)) setRestoring(false)
  }, [restoring, search])
  useEffect(() => {
    if (!memory || restoring) return
    memory.search = search
  }, [memory, restoring, search])
  useEffect(() => {
    if (!memory || restoring) return
    if (memory.selection && memory.selection.scope !== selectionScope) {
      memory.selection = null
    }
  }, [memory, restoring, selectionScope])
  useEffect(() => {
    if (!memory || restoring) return
    const save = () => {
      if (window.location.pathname === routePath.current) {
        memory.y = window.scrollY
      }
    }
    window.addEventListener('scroll', save, { passive: true })
    return () => window.removeEventListener('scroll', save)
  }, [memory, restoring])
  useEffect(() => {
    if (restoring || !memory || restoreY.current === null) return
    const y = restoreY.current
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        restoreY.current = null
        window.scrollTo(0, y)
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [restoring, memory, tracks, search])

  const hasFilters = Boolean(search.q?.trim() || libraryId || genreId)

  const displayedTracks =
    scope === 'favorites'
      ? favorites.tracks.filter((track) => {
          const q = (search.q ?? '').trim().toLowerCase()
          if (!q) return true
          return (
            track.title.toLowerCase().includes(q) ||
            track.displayArtist.toLowerCase().includes(q)
          )
        })
      : tracks

  const displayedTotal = scope === 'favorites' ? displayedTracks.length : total
  const pageKey = `${selectionScope}#${sort}:${order}#${page}`
  const favoritesUnavailable = scope === 'favorites' && (favoritesLoading || isError)
  const initialRawSelection =
    memory?.selection?.scope === selectionScope ? memory.selection : null
  const initialSelection =
    restoring || favoritesUnavailable || !initialRawSelection || !memory
      ? initialRawSelection
      : validateSelectionState(initialRawSelection, {
          visibleIds: new Set(displayedTracks.map(track => track.id)),
          knownPageIds: new Set(memory.pageIds?.[pageKey] ?? []),
          fullList: scope === 'favorites',
          total: displayedTotal,
        })
  const selection = useTrackSelection(selectionScope, {
    initial: initialSelection,
    onChange: next => {
      if (memory) memory.selection = next
    },
  })
  const { resetAnchor } = selection
  useEffect(() => {
    resetAnchor()
  }, [sort, order, resetAnchor])
  useEffect(() => {
    if (!memory || restoring) return
    if (memory.selection !== selection.state) memory.selection = selection.state
  }, [memory, restoring, selection.state])
  useEffect(() => {
    if (!memory || restoring) return
    const visibleIds = new Set(displayedTracks.map(track => track.id))
    if (!favoritesUnavailable) {
      const next = validateSelectionState(selection.state, {
        visibleIds,
        knownPageIds: new Set(memory.pageIds?.[pageKey] ?? []),
        fullList: scope === 'favorites',
        total: displayedTotal,
      })
      if (next !== selection.state) selection.replace(next)
    }
    memory.pageIds ??= {}
    memory.pageIds[pageKey] = [...visibleIds]
  }, [
    memory,
    restoring,
    selectionScope,
    pageKey,
    page,
    scope,
    displayedTracks,
    displayedTotal,
    favoritesLoading,
    isError,
    favoritesUnavailable,
  ])

  function loadPage(offset: number, limit: number, signal?: AbortSignal) {
    return callApi((client) =>
      client.catalog.queryTracks(
        {
          q: search.q,
          libraryId: search.libraryId,
          genreId: search.genreId,
          sort,
          order,
          limit,
          offset,
        },
        { signal },
      ),
    )
  }

  const selectionFilters = {
    q: search.q?.trim() || undefined,
    libraryId: search.libraryId,
    genreId: search.genreId,
  }
  const allSelected = selection.active && selection.count === total
  const showSelectionAction = selection.active && scope === 'all' && total > tracks.length
  const SelectionIcon = allSelected ? DeselectIcon : SelectAllIcon
  const selectAll = () => {
    if (scope === 'favorites' || total === tracks.length) selection.select(displayedTracks)
    else if (selection.kind === 'filtered') selection.selectAllFiltered()
    else selection.selectFiltered(selectionFilters, total)
  }

  const playResults = async (shuffle: boolean, index = 0) => {
    if (scope === 'favorites' || total === tracks.length) {
      playQueue(shuffle ? shuffleTracks(displayedTracks) : displayedTracks, index)
      return
    }
    const start = shuffle ? Math.floor(Math.random() * total) : index
    setLoading(shuffle ? 'shuffle' : 'ordered')
    try {
      await playCatalog({
        total,
        start,
        initial: tracks[start - (page - 1) * TRACKS_PAGE_SIZE],
        shuffle,
        page: async (offset, limit) => (await loadPage(offset, limit)).items,
      })
    } finally {
      setLoading(null)
    }
  }

  const playAt = (index: number) => {
    const offset = scope === 'favorites' ? 0 : (page - 1) * TRACKS_PAGE_SIZE
    void playResults(false, offset + index)
  }

  const openTrackDetail = (trackId: string) => {
    detailTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setDetailTrackId(trackId)
  }

  useFocusReturn(detailOpen, () => [detailTrigger.current])

  const openAddToPlaylist = (track: TrackResponse) => {
    setPlaylistTrack(track)
    setPlaylistDialogOpen(true)
  }

  if (restoring) {
    return (
      <div role="status" className="py-16 text-center text-muted-foreground text-sm">
        正在恢复列表…
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <BrowseToolbar
        label="曲目"
        searchInput={searchInput}
        favorites={scope === 'favorites'}
        onToggleFavorites={() =>
          updateSearch({
            scope: scope === 'all' ? 'favorites' : 'all',
            page: undefined,
          })
        }
        filters={
          scope === 'all'
            ? {
                libraries,
                genres,
                values: { libraryId, genreId },
                onChange: (patch) =>
                  updateSearch({ ...patch, page: undefined }),
              }
            : undefined
        }
        sortItems={scope === 'all' ? TRACK_SORT_ITEMS : []}
        sort={sort}
        order={order}
        onSortChange={(sort, order) =>
          updateSearch({ sort, order, page: undefined })
        }
        count={
          scope === 'favorites' && (favoritesLoading || isError)
            ? (isError ? '' : '正在加载收藏…')
            : `${displayedTotal.toLocaleString('zh-CN')} 首曲目`
        }
        onClear={() => {
          searchInput.setValue('')
          updateSearch({
            q: undefined,
            libraryId: undefined,
            genreId: undefined,
            page: undefined,
          })
        }}
      >
        <div className="flex items-center gap-1 @xl:gap-3">
          {!!displayedTracks.length && (
            <SelectTracksButton selection={selection} />
          )}
          <div className="grid w-32 justify-items-end @xl:w-56">
            {showSelectionAction ? (
              <Button
                variant="secondary"
                className="w-full gap-1.5 px-1"
                onClick={() => (allSelected ? selection.select([]) : selectAll())}
              >
                <SelectionIcon aria-hidden="true" className="hidden size-5 @xl:block" />
                {allSelected ? '清空选择' : hasFilters ? '全选筛选结果' : '全选曲库'}
                {!allSelected && (
                  <span className="hidden text-xs tabular-nums text-muted-foreground @xl:inline">
                    {total.toLocaleString('zh-CN')} 首
                  </span>
                )}
              </Button>
            ) : (
              <PlayButtons
                tracks={displayedTracks}
                loading={loading}
                disabled={scope === 'favorites' && isError}
                onPlay={(shuffle) => void playResults(shuffle)}
              />
            )}
          </div>
        </div>
      </BrowseToolbar>

      {scope === 'favorites' && isError ? (
        <FavoritesError {...favoritesQuery} />
      ) : scope === 'favorites' && favoritesLoading ? (
        <div className="rounded-[20px] bg-card py-16 text-center text-muted-foreground text-sm">
          正在加载收藏曲目…
        </div>
      ) : displayedTracks.length === 0 ? (
        <div className="rounded-[20px] bg-card">
          <Empty className="py-14 md:py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TrackIcon />
              </EmptyMedia>
              <EmptyTitle className="text-base">
                {scope === 'favorites' && !search.q?.trim()
                  ? '暂无收藏曲目'
                  : hasFilters
                    ? '未找到匹配的曲目'
                    : '曲库中还没有曲目'}
              </EmptyTitle>
            </EmptyHeader>
            {hasFilters && (
              <EmptyContent>
                <Button
                  onClick={() => {
                    searchInput.setValue('')
                    updateSearch({
                      q: undefined,
                      libraryId: undefined,
                      genreId: undefined,
                      page: undefined,
                    })
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  清除筛选
                </Button>
              </EmptyContent>
            )}
          </Empty>
        </div>
      ) : (
        <TrackTable
          selection={selection}
          key={selectionScope}
          onAddToPlaylist={openAddToPlaylist}
          onInspectTrack={openTrackDetail}
          onPlay={playAt}
          onSelectAllResults={selectAll}
          showYear
          tracks={displayedTracks}
        />
      )}

      {scope === 'all' && (
        <PaginationBar
          limit={TRACKS_PAGE_SIZE}
          onPageChange={(nextPage) => updateSearch({ page: nextPage })}
          page={page}
          total={total}
        />
      )}

      <TrackDetailDrawer
        onPlay={playAt}
        tracks={displayedTracks}
        onOpenChange={open => { if (!open) setDetailTrackId(null) }}
        open={detailOpen}
        trackId={detailTrackId}
        user={user}
      />

      {playlistTrack && (
        <AddToPlaylistDialog
          onOpenChange={setPlaylistDialogOpen}
          open={playlistDialogOpen}
          title={playlistTrack.title}
          trackIds={[playlistTrack.id]}
          user={user}
        />
      )}
    </div>
  )
}
