import type { AlbumResponse, ArtistResponse, TrackResponse } from './library'

export type FavoriteEntityType = 'TRACK' | 'ALBUM' | 'ARTIST'

export type PlaySource = 'WEB' | 'NATIVE' | 'SCROBBLE'

export interface PlayEvent {
  eventId: string
  trackId: string
  playedAtMs: number
  timeZone?: string | null
  listenedMs?: number | null
}

export interface PlayBatchRequest {
  expectedUserId?: string | null
  events: PlayEvent[]
  source?: Exclude<PlaySource, 'SCROBBLE'> | null
}

export interface PlayHistoryItem {
  sequence: number
  eventId: string | null
  trackId: string
  playedAtMs: number | null
  timeZone: string | null
  localDate: string | null
  listenedMs: number | null
  source: PlaySource | null
  deviceId: string | null
}

export interface PlayBatchResponse {
  items: PlayHistoryItem[]
}

export interface PlayHistoryPage extends PlayBatchResponse {
  nextAfter: number
  hasMore: boolean
}

export interface ScrobbleRequest {
  trackId: string
  playedAtMs?: number | null
  submission?: boolean
}

export interface CreatePlaylistRequest {
  name: string
  comment?: string | null
  isPublic?: boolean
  trackIds?: string[]
}

export interface UpdatePlaylistRequest {
  name?: string | null
  comment?: string | null
  isPublic?: boolean | null
  addTrackIds?: string[]
  removePositions?: number[]
}

export interface PlaylistResponse {
  id: string
  ownerUserId: string
  ownerUsername: string
  name: string
  comment?: string | null
  isPublic: boolean
  songCount: number
  totalDurationMs: number
  coverArtId?: string | null
  coverArtUrl?: string | null
  createdAt: number
  updatedAt: number
}

export interface PlaylistListResponse {
  playlists: PlaylistResponse[]
}

export interface PlaylistDetailResponse {
  playlist: PlaylistResponse
  tracks: TrackResponse[]
}

export interface FavoritesResponse {
  artists: ArtistResponse[]
  albums: AlbumResponse[]
  tracks: TrackResponse[]
}

export interface PlayedTrackResponse {
  track: TrackResponse
  albumTitle?: string | null
  playCount: number
  lastPlayedAt: number | null
}

export interface PlayedAlbumResponse {
  album: AlbumResponse
  playCount: number
  lastPlayedAt: number | null
}

export interface PlayedTrackPageResponse {
  items: PlayedTrackResponse[]
  total: number
  limit: number
  offset: number
}

export interface PlayedAlbumPageResponse {
  items: PlayedAlbumResponse[]
  total: number
  limit: number
  offset: number
}
