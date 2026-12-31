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
  albumId: string | null
  artistIds: string[]
}

export interface PlayBatchResponse {
  items: PlayHistoryItem[]
}

export interface PlayHistoryPage extends PlayBatchResponse {
  nextAfter: number
  hasMore: boolean
}

export type ListeningReportGranularity = 'WEEK' | 'MONTH' | 'YEAR'

export interface ListeningReportResponse {
  granularity: ListeningReportGranularity
  period: string
  startDate: string
  endDate: string
  summary: ListeningReportSummary
  buckets: ListeningReportBucket[]
  topTracks: ListeningReportTrackEntry[]
  topAlbums: ListeningReportAlbumEntry[]
  topArtists: ListeningReportArtistEntry[]
  sources: ListeningReportSourceEntry[]
  devices: ListeningReportDeviceEntry[]
  unattributedPlayCount: number
  availablePeriods: string[]
}

export interface ListeningReportSummary {
  playCount: number
  knownDurationPlayCount: number
  unknownDurationPlayCount: number
  totalListenedMs: number
  activeDays: number
  uniqueTrackCount: number
  uniqueAlbumCount: number
  uniqueArtistCount: number
}

export interface ListeningReportBucket {
  key: string
  startDate: string
  endDate: string
  playCount: number
  knownDurationPlayCount: number
  totalListenedMs: number
}

export interface ListeningReportTrackEntry {
  trackId: string
  track: TrackResponse | null
  albumTitle: string | null
  playCount: number
  knownDurationPlayCount: number
  totalListenedMs: number
}

export interface ListeningReportAlbumEntry {
  album: AlbumResponse
  playCount: number
  knownDurationPlayCount: number
  totalListenedMs: number
}

export interface ListeningReportArtistEntry {
  artist: ArtistResponse
  playCount: number
  knownDurationPlayCount: number
  totalListenedMs: number
}

export interface ListeningReportSourceEntry {
  source: PlaySource | null
  playCount: number
  knownDurationPlayCount: number
  totalListenedMs: number
}

export interface ListeningReportDeviceEntry {
  deviceId: string | null
  lastUserAgent: string | null
  playCount: number
  knownDurationPlayCount: number
  totalListenedMs: number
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
