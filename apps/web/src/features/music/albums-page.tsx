import { useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { AlbumResponse, GenreResponse } from '@miusk/shared'
import { AlbumIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { AlbumCard } from './catalog-cards'
import { BrowseToolbar } from './browse-toolbar'
import { useBrowseSearch } from './use-browse-search'
import { PaginationBar } from './pagination-bar'
import { FavoritesError } from './favorites-error'
import { useFavorites } from './use-favorites'
import { useBrowseListMemory } from '@/hooks/use-browse-list-memory'
import { focusVisible } from '@/lib/focus'

export type AlbumSort = 'title' | 'artist' | 'year' | 'tracks' | 'recent'
export type SortOrder = 'asc' | 'desc'
export type BrowseScope = 'all' | 'favorites'

export interface AlbumsSearchParams {
  q?: string
  genreId?: string
  sort?: AlbumSort
  order?: SortOrder
  scope?: BrowseScope
  page?: number
}

const ALBUM_SORT_ITEMS: Array<{ value: AlbumSort; label: string }> = [
  { value: 'title', label: '名称' },
  { value: 'artist', label: '艺术家' },
  { value: 'year', label: '年份' },
  { value: 'tracks', label: '曲目数' },
  { value: 'recent', label: '最近添加' },
]

export const ALBUMS_PAGE_SIZE = 36

interface AlbumsPageProps {
  albums: AlbumResponse[]
  total: number
  genres: GenreResponse[]
  search: AlbumsSearchParams
}

export function AlbumsPage({ albums, total, genres, search }: AlbumsPageProps) {
  const navigate = useNavigate({ from: '/albums/' })
  const listRef = useRef<HTMLDivElement>(null)
  const focusedId = useRef<string | null>(null)
  const restoreSearchKey = useRef<string | null>(null)
  const searchKey = JSON.stringify(search)
  const { memory, restoring } = useBrowseListMemory('albums', search, next =>
    void navigate({ search: next, replace: true }),
  )
  const favoritesQuery = useFavorites()
  const { favorites, isLoading: favoritesLoading, isError } = favoritesQuery

  const scope: BrowseScope = search.scope ?? 'all'
  const sort: AlbumSort = search.sort ?? 'title'
  const order: SortOrder =
    search.order ?? (sort === 'recent' || sort === 'year' ? 'desc' : 'asc')
  const page = search.page ?? 1
  const genreId = search.genreId ?? ''

  const updateSearch = (patch: Partial<AlbumsSearchParams>) => {
    void navigate({
      search: (prev) => {
        const next: AlbumsSearchParams = { ...prev, ...patch }
        if (!next.q?.trim()) delete next.q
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

  const searchInput = useBrowseSearch(search.q, (q) => updateSearch({ q, page: undefined }))

  const isSearching = Boolean(search.q?.trim())
  const hasFilters = Boolean(search.q?.trim() || genreId)

  const displayedAlbums =
    scope === 'favorites'
      ? favorites.albums.filter((album) => {
          const q = (search.q ?? '').trim().toLowerCase()
          if (!q) return true
          return (
            album.title.toLowerCase().includes(q) ||
            album.tagTitle?.toLowerCase().includes(q) ||
            album.displayArtist.toLowerCase().includes(q)
          )
        })
      : albums

  const displayedTotal = scope === 'favorites' ? displayedAlbums.length : total

  useEffect(() => {
    const focus = memory?.focus
    if (!focus || restoring) return
    if (focus.pending) restoreSearchKey.current = searchKey
    const lostFocus = Boolean(
      focusedId.current &&
      !displayedAlbums.some(album => album.id === focusedId.current),
    )
    const editable = document.activeElement instanceof HTMLElement && (
      document.activeElement.matches('input, textarea, select') ||
      document.activeElement.isContentEditable
    )
    const canRecover =
      focus.pending ||
      (lostFocus && restoreSearchKey.current === searchKey && !editable)
    if (!canRecover) return
    const frame = requestAnimationFrame(() => {
      focus.pending = false
      const active = document.activeElement
      if (
        active instanceof HTMLElement &&
        (active.matches('input, textarea, select') || active.isContentEditable)
      ) return
      const target = displayedAlbums.some(album => album.id === focus.id)
        ? focus.id
        : displayedAlbums.length
          ? displayedAlbums[Math.min(Math.max(focus.index, 0), displayedAlbums.length - 1)].id
          : null
      const escaped = target ? CSS.escape(target) : ''
      const link = escaped
        ? document.querySelector(`[data-album-id="${escaped}"] a[aria-label]`)
        : null
      const fallback = escaped
        ? document.querySelector(`[data-album-id="${escaped}"] a`)
        : null
      if (focusVisible(link) || focusVisible(fallback)) focusedId.current = target
      else if (focusVisible(listRef.current)) focusedId.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [displayedAlbums, memory, restoring, searchKey])

  const openDetail = (albumId: string) => {
    if (!memory) return
    memory.y = window.scrollY
    memory.focus = {
      id: albumId,
      index: Math.max(0, displayedAlbums.findIndex(album => album.id === albumId)),
      pending: true,
    }
  }

  if (restoring) {
    return (
      <div role="status" className="py-16 text-center text-muted-foreground text-sm">
        正在恢复列表…
      </div>
    )
  }

  return (
    <div
      className="flex flex-col gap-5 rounded-[24px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onFocusCapture={(event) => {
        const target = event.target instanceof Element ? event.target : null
        focusedId.current = target
          ?.closest('[data-album-id]')
          ?.getAttribute('data-album-id') ?? null
      }}
      ref={listRef}
      tabIndex={-1}
    >
      <BrowseToolbar
        label="专辑"
        searchInput={searchInput}
        favorites={scope === 'favorites'}
        onToggleFavorites={() =>
          updateSearch({
            scope: scope === 'all' ? 'favorites' : 'all',
            page: undefined,
          })
        }
        filters={
          scope === 'all' && !isSearching
            ? {
                genres,
                values: { genreId },
                onChange: (patch) =>
                  updateSearch({ ...patch, page: undefined }),
              }
            : undefined
        }
        sortItems={scope === 'all' && !isSearching ? ALBUM_SORT_ITEMS : []}
        sort={sort}
        order={order}
        onSortChange={(sort, order) =>
          updateSearch({ sort, order, page: undefined })
        }
        count={
          scope === 'favorites' && (favoritesLoading || isError)
            ? (isError ? '' : '正在加载收藏…')
            : `${displayedTotal.toLocaleString('zh-CN')} 张专辑`
        }
        onClear={() => {
          searchInput.setValue('')
          updateSearch({ q: undefined, genreId: undefined, page: undefined })
        }}
      />

      {scope === 'favorites' && isError ? (
        <FavoritesError {...favoritesQuery} />
      ) : scope === 'favorites' && favoritesLoading ? (
        <div className="rounded-[20px] bg-card py-16 text-center text-muted-foreground text-sm">
          正在加载收藏专辑…
        </div>
      ) : displayedAlbums.length === 0 ? (
        <div className="rounded-[20px] bg-card">
          <Empty className="py-14 md:py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <AlbumIcon />
              </EmptyMedia>
              <EmptyTitle className="text-base">
                {scope === 'favorites' && !search.q?.trim()
                  ? '暂无收藏专辑'
                  : hasFilters
                    ? '未找到匹配的专辑'
                    : '曲库中还没有专辑'}
              </EmptyTitle>
            </EmptyHeader>
            {hasFilters && (
              <EmptyContent>
                <Button
                  onClick={() => {
                    searchInput.setValue('')
                    updateSearch({
                      q: undefined,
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
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(9.5rem,calc(100%/7))),1fr))] gap-4 max-sm:grid-cols-2 max-sm:gap-2.5">
          {displayedAlbums.map((album, index) => (
            <AlbumCard
              album={album}
              key={album.id}
              onOpenDetail={openDetail}
              priority={index < 6}
            />
          ))}
        </div>
      )}

      {scope === 'all' && !isSearching && (
        <PaginationBar
          limit={ALBUMS_PAGE_SIZE}
          onPageChange={(nextPage) => updateSearch({ page: nextPage })}
          page={page}
          total={total}
        />
      )}
    </div>
  )
}
