import { useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { ArtistResponse } from '@miusk/shared'
import { ArtistIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import type { BrowseScope, SortOrder } from './albums-page'
import { ArtistGrid } from './catalog-cards'
import { BrowseToolbar } from './browse-toolbar'
import { useBrowseSearch } from './use-browse-search'
import { PaginationBar } from './pagination-bar'
import { FavoritesError } from './favorites-error'
import { useFavorites } from './use-favorites'
import { useBrowseListMemory } from '@/hooks/use-browse-list-memory'
import { focusVisible } from '@/lib/focus'

export type ArtistSort = 'name' | 'albums' | 'tracks' | 'recent'

export interface ArtistsSearchParams {
  q?: string
  sort?: ArtistSort
  order?: SortOrder
  scope?: BrowseScope
  page?: number
}

const ARTIST_SORT_ITEMS: Array<{ value: ArtistSort; label: string }> = [
  { value: 'name', label: '名称' },
  { value: 'albums', label: '专辑数' },
  { value: 'tracks', label: '曲目数' },
  { value: 'recent', label: '最近添加' },
]

export const ARTISTS_PAGE_SIZE = 36

interface ArtistsPageProps {
  artists: ArtistResponse[]
  total: number
  search: ArtistsSearchParams
}

export function ArtistsPage({ artists, total, search }: ArtistsPageProps) {
  const navigate = useNavigate({ from: '/artists/' })
  const listRef = useRef<HTMLDivElement>(null)
  const focusedId = useRef<string | null>(null)
  const restoreSearchKey = useRef<string | null>(null)
  const searchKey = JSON.stringify(search)
  const { memory, restoring } = useBrowseListMemory('artists', search, next =>
    void navigate({ search: next, replace: true }),
  )
  const favoritesQuery = useFavorites()
  const { favorites, isLoading: favoritesLoading, isError } = favoritesQuery

  const scope: BrowseScope = search.scope ?? 'all'
  const sort: ArtistSort = search.sort ?? 'name'
  const order: SortOrder = search.order ?? (sort === 'name' ? 'asc' : 'desc')
  const page = search.page ?? 1

  const updateSearch = (patch: Partial<ArtistsSearchParams>) => {
    void navigate({
      search: (prev) => {
        const next: ArtistsSearchParams = { ...prev, ...patch }
        if (!next.q?.trim()) delete next.q
        if (!next.sort || next.sort === 'name') delete next.sort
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

  const displayedArtists =
    scope === 'favorites'
      ? favorites.artists.filter((artist) => {
          const q = (search.q ?? '').trim().toLowerCase()
          if (!q) return true
          return [artist.name, artist.tagName, ...(artist.aliases ?? [])].some(name => name?.toLowerCase().includes(q))
        })
      : artists

  const displayedTotal = scope === 'favorites' ? displayedArtists.length : total

  useEffect(() => {
    const focus = memory?.focus
    if (!focus || restoring) return
    if (focus.pending) restoreSearchKey.current = searchKey
    const lostFocus = Boolean(
      focusedId.current &&
      !displayedArtists.some(artist => artist.id === focusedId.current),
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
      const target = displayedArtists.some(artist => artist.id === focus.id)
        ? focus.id
        : displayedArtists.length
          ? displayedArtists[Math.min(Math.max(focus.index, 0), displayedArtists.length - 1)].id
          : null
      const escaped = target ? CSS.escape(target) : ''
      const link = escaped
        ? document.querySelector(`[data-artist-id="${escaped}"] a`)
        : null
      if (focusVisible(link)) focusedId.current = target
      else if (focusVisible(listRef.current)) focusedId.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [displayedArtists, memory, restoring, searchKey])

  const openArtist = (artistId: string) => {
    if (!memory) return
    memory.y = window.scrollY
    memory.focus = {
      id: artistId,
      index: Math.max(0, displayedArtists.findIndex(artist => artist.id === artistId)),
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
          ?.closest('[data-artist-id]')
          ?.getAttribute('data-artist-id') ?? null
      }}
      ref={listRef}
      tabIndex={-1}
    >
      <BrowseToolbar
        label="艺术家"
        searchInput={searchInput}
        favorites={scope === 'favorites'}
        onToggleFavorites={() =>
          updateSearch({
            scope: scope === 'all' ? 'favorites' : 'all',
            page: undefined,
          })
        }
        sortItems={scope === 'all' && !isSearching ? ARTIST_SORT_ITEMS : []}
        sort={sort}
        order={order}
        onSortChange={(sort, order) =>
          updateSearch({ sort, order, page: undefined })
        }
        count={
          scope === 'favorites' && (favoritesLoading || isError)
            ? (isError ? '' : '正在加载收藏…')
            : `${displayedTotal.toLocaleString('zh-CN')} 位艺术家`
        }
        onClear={() => {
          searchInput.setValue('')
          updateSearch({ q: undefined, page: undefined })
        }}
      />

      {scope === 'favorites' && isError ? (
        <FavoritesError {...favoritesQuery} />
      ) : scope === 'favorites' && favoritesLoading ? (
        <div className="rounded-[20px] bg-card py-16 text-center text-muted-foreground text-sm">
          正在加载收藏艺术家…
        </div>
      ) : displayedArtists.length === 0 ? (
        <div className="rounded-[20px] bg-card">
          <Empty className="py-14 md:py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ArtistIcon />
              </EmptyMedia>
              <EmptyTitle className="text-base">
                {scope === 'favorites' && !search.q?.trim()
                  ? '暂无收藏艺术家'
                  : isSearching
                    ? '未找到匹配的艺术家'
                    : '曲库中还没有艺术家'}
              </EmptyTitle>
            </EmptyHeader>
            {isSearching && (
              <EmptyContent>
                <Button
                  onClick={() => {
                    searchInput.setValue('')
                    updateSearch({ q: undefined, page: undefined })
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  清除搜索
                </Button>
              </EmptyContent>
            )}
          </Empty>
        </div>
      ) : (
        <ArtistGrid artists={displayedArtists} onOpenArtist={openArtist} />
      )}

      {scope === 'all' && !isSearching && (
        <PaginationBar
          limit={ARTISTS_PAGE_SIZE}
          onPageChange={(nextPage) => updateSearch({ page: nextPage })}
          page={page}
          total={total}
        />
      )}
    </div>
  )
}
