import type { ComponentType, SVGProps } from 'react'
import type {
  AlbumResponse,
  ArtistResponse,
  SearchResponse,
  TrackResponse,
  TrackSearchMetadata,
} from '@miusk/shared'
import { formatTrackDuration } from '@/lib/format'

export const COMMAND_SEARCH_DEBOUNCE_MS = 220
export const COMMAND_SEARCH_REQUEST_LIMIT = 24
export const COMMAND_SEARCH_SECTION_LIMIT = 6

export interface CommandActionItem {
  kind: 'command'
  id: string
  label: string
  keywords: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  onSelect: () => void
  navigates?: boolean
}

export interface CommandTrackItem {
  kind: 'track'
  id: string
  label: string
  subtitle: string
  metadata?: TrackSearchMetadata
  durationLabel: string
  track: TrackResponse
  queue: TrackResponse[]
  queueIndex: number
}

export interface CommandAlbumItem {
  kind: 'album'
  id: string
  label: string
  subtitle: string
  album: AlbumResponse
}

export interface CommandArtistItem {
  kind: 'artist'
  id: string
  label: string
  subtitle: string
  artist: ArtistResponse
}

export interface SearchCompletion {
  kind: 'completion'
  id: string
  label: string
  value: string
  hint: string
}

export const searchFields: Record<string, string> = {
  lyrics: '歌词', title: '歌名', artist: '艺术家', album: '专辑', genre: '流派',
  year: '年份', format: '格式', bpm: 'BPM', albumartist: '专辑艺术家',
  grouping: '分组', disc: '唱片副标题', sort: '排序名称', comment: '注释',
}

export function completions(query: string, suggestions?: string[]): SearchCompletion[] {
  const match = /(^|\s)[:：]([^\s:：]*)$/.exec(query)
  if (match) {
    const prefix = query.slice(0, match.index) + match[1]
    const filter = match[2].toLowerCase()
    return Object.entries(searchFields)
      .filter(([name, label]) => name.startsWith(filter) || label.toLowerCase().includes(filter))
      .map(([name, label]) => ({
        kind: 'completion', label, id: 'field:' + name, hint: name + ':', value: prefix + name + ':',
      }))
  }
  return (suggestions ?? []).map((label) => ({
    kind: 'completion', id: 'value:' + label, label, hint: '',
    value: query + (/\s/.test(label) ? '"' + label + '"' : label),
  }))
}

export function playbackStart(startMs?: number | null) {
  return Math.max(0, (startMs ?? 0) - 3000) / 1000
}

export type CommandPaletteItem =
  | { kind: 'more'; id: string; label: string }
  | SearchCompletion
  | CommandActionItem
  | CommandTrackItem
  | CommandAlbumItem
  | CommandArtistItem

export interface CommandPaletteGroup {
  id: string
  value: string
  items: CommandPaletteItem[]
}

export type CatalogSearchStatus = 'idle' | 'loading' | 'success' | 'error'

export interface CatalogSearchState {
  trackLimit?: number
  more?: 'loading' | 'failed'
  status: CatalogSearchStatus
  query: string
  data: SearchResponse | null
  error: string | null
}

export const INITIAL_CATALOG_SEARCH_STATE: CatalogSearchState = {
  status: 'idle',
  query: '',
  data: null,
  error: null,
}

export interface ResolvedCatalogSearchView {
  isSearching: boolean
  error: string | null
  data: SearchResponse | null
}

export function normalizeCommandQuery(raw: string): string {
  return raw.trim()
}

export function resolveCatalogSearchView(
  state: CatalogSearchState,
  normalizedQuery: string,
  canReadLibrary: boolean,
): ResolvedCatalogSearchView {
  if (!canReadLibrary || !normalizedQuery) {
    return { isSearching: false, error: null, data: null }
  }
  if (state.query !== normalizedQuery || state.status === 'loading') {
    return { isSearching: true, error: null, data: null }
  }
  if (state.status === 'error') {
    return { isSearching: false, error: state.error, data: null }
  }
  if (state.status === 'success') {
    return { isSearching: false, error: null, data: state.data }
  }
  return { isSearching: false, error: null, data: null }
}

export function formatTrackSubtitle(track: TrackResponse, albumTitle?: string | null): string {
  const artist = track.displayArtist.trim() || '未知艺术家'
  return [artist, albumTitle?.trim(), track.year].filter(Boolean).join(' · ')
}

export function formatAlbumSubtitle(album: AlbumResponse): string {
  const artist = album.displayArtist.trim() || '未知艺术家'
  return album.year != null ? `${artist} · ${album.year}` : artist
}

export function formatArtistSubtitle(artist: ArtistResponse): string {
  return `${artist.albumCount} 张专辑 · ${artist.trackCount} 首曲目`
}

export function buildCatalogResultGroups(
  result: SearchResponse | null,
  sectionLimit = COMMAND_SEARCH_SECTION_LIMIT,
  trackLimit = sectionLimit,
): CommandPaletteGroup[] {
  if (!result) return []

  const groups: CommandPaletteGroup[] = []
  const tracks = result.tracks.slice(0, trackLimit)
  const albums = result.albums.slice(0, sectionLimit)
  const artists = result.artists.slice(0, sectionLimit)

  if (tracks.length > 0) {
    groups.push({
      id: 'catalog-tracks',
      value: '曲目',
      items: tracks.map((track, index) => ({
        kind: 'track',
        id: `track:${track.id}`,
        label: track.title,
        subtitle: formatTrackSubtitle(track, result.trackMetadata?.[track.id]?.albumTitle),
        metadata: result.trackMetadata?.[track.id],
        durationLabel: formatTrackDuration(track.durationMs),
        track,
        queue: tracks,
        queueIndex: index,
      })),
    })
  }

  if (albums.length > 0) {
    groups.push({
      id: 'catalog-albums',
      value: '专辑',
      items: albums.map((album) => ({
        kind: 'album',
        id: `album:${album.id}`,
        label: album.title,
        subtitle: formatAlbumSubtitle(album),
        album,
      })),
    })
  }

  if (artists.length > 0) {
    groups.push({
      id: 'catalog-artists',
      value: '艺术家',
      items: artists.map((artist) => ({
        kind: 'artist',
        id: `artist:${artist.id}`,
        label: artist.name,
        subtitle: formatArtistSubtitle(artist),
        artist,
      })),
    })
  }

  return groups
}

export function buildCommandPaletteGroups(params: {
  normalizedQuery: string
  staticGroups: CommandPaletteGroup[]
  catalogResult: SearchResponse | null
  sectionLimit?: number
  trackLimit?: number
  more?: CatalogSearchState['more']
}): CommandPaletteGroup[] {
  const { normalizedQuery, staticGroups, catalogResult, sectionLimit } = params
  if (!normalizedQuery) {
    return staticGroups
  }
  const catalogGroups = buildCatalogResultGroups(catalogResult, sectionLimit, params.trackLimit)
  const tracks = catalogGroups.find(group => group.id === 'catalog-tracks')
  if (tracks && catalogResult && tracks.items.length < catalogResult.tracks.length) {
    tracks.items.push({
      kind: 'more', id: 'more-tracks',
      label: params.more === 'loading' ? '正在加载…' : params.more === 'failed' ? '加载失败，重试' : '更多曲目',
    })
  }
  if (catalogGroups.length === 0) {
    return staticGroups
  }
  return [...catalogGroups, ...staticGroups]
}

export function isCommandPaletteItem(
  item: unknown,
): item is CommandPaletteItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'kind' in item &&
    'label' in item &&
    typeof (item as { kind: unknown }).kind === 'string'
  )
}

export function matchesCommandPaletteItem(
  item: unknown,
  query: string,
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true

  if (isCommandPaletteItem(item)) {
    // Server-side FTS5 / LIKE catalog matches must bypass client-side filtering.
    if (item.kind !== 'command') {
      return true
    }
    return `${item.label} ${item.keywords}`.toLowerCase().includes(q)
  }

  return String(item ?? '').toLowerCase().includes(q)
}

export function getCommandPaletteItemValue(item: unknown): string {
  if (isCommandPaletteItem(item)) {
    return item.label
  }
  return String(item ?? '')
}
