import type { AudioStreamQuery, PlaybackTicketResponse } from '@miusk/shared'
import type { RequestOptions } from './transport'

const MATCH_COVER_ID = /^[a-f0-9-]{36}$/

export interface TrackAudioRequestOptions extends Pick<RequestOptions, 'signal'> {
  method?: 'GET' | 'HEAD'
  range?: string
  query?: AudioStreamQuery
}

export type ArtworkSize = 128 | 384

export interface ArtworkRequestOptions extends Pick<RequestOptions, 'signal'> {
  method?: 'GET' | 'HEAD'
  size?: ArtworkSize
  ifNoneMatch?: string
}

export type AvatarRequestOptions = Pick<RequestOptions, 'signal'>

export interface ScanEventsRequestOptions extends Pick<RequestOptions, 'signal'> {
  libraryId?: string
}

export type PlaybackTicketRequestOptions = Pick<RequestOptions, 'signal'>

export type MatchCoverRequestOptions = Pick<RequestOptions, 'signal'>

export interface PlaybackSource {
  trackId: string
  url: string
  expiresAt: number
}

function buildAudioQuery(query: AudioStreamQuery | undefined): string {
  if (!query) return ''
  const params = new URLSearchParams()
  if (query.format !== undefined) params.set('format', query.format)
  if (query.maxBitRate !== undefined) params.set('maxBitRate', String(query.maxBitRate))
  if (query.timeOffset !== undefined) params.set('timeOffset', String(query.timeOffset))
  if (query.verify !== undefined) params.set('verify', query.verify)
  return params.size > 0 ? `?${params.toString()}` : ''
}

export function createMediaApi(
  baseUrl: string,
  request: (
    method: 'GET' | 'HEAD',
    path: string,
    options: {
      headers: Record<string, string>
      signal?: AbortSignal
    },
  ) => Promise<Response>,
  fetchTicket: (
    trackId: string,
    options: PlaybackTicketRequestOptions,
  ) => Promise<PlaybackTicketResponse>,
) {
  return {
    /**
     * Requests track audio (original by default) as a raw streaming Response.
     * Preserves 200/206/304/416 statuses, supports Range headers and AbortSignal,
     * refreshes once on 401, and aborts the stream on logout, login or dispose.
     */
    async requestTrackAudio(
      trackId: string,
      options: TrackAudioRequestOptions = {},
    ): Promise<Response> {
      const path = `/api/v1/tracks/${encodeURIComponent(trackId)}/stream${buildAudioQuery(options.query)}`
      const headers: Record<string, string> = { Accept: '*/*' }
      if (options.range !== undefined) headers.Range = options.range
      return await request(options.method ?? 'GET', path, {
        headers,
        signal: options.signal,
      })
    },

    /**
     * Requests cover artwork (original or 128/384 thumbnail) as a raw Response.
     * Preserves statuses including 304 for conditional ETag requests.
     */
    async requestArtwork(
      artworkId: string,
      options: ArtworkRequestOptions = {},
    ): Promise<Response> {
      const params = new URLSearchParams()
      if (options.size !== undefined) params.set('size', String(options.size))
      const suffix = params.size > 0 ? `?${params.toString()}` : ''
      const path = `/api/v1/artworks/${encodeURIComponent(artworkId)}${suffix}`
      const headers: Record<string, string> = { Accept: '*/*' }
      if (options.ifNoneMatch !== undefined) headers['If-None-Match'] = options.ifNoneMatch
      return await request(options.method ?? 'GET', path, {
        headers,
        signal: options.signal,
      })
    },

    /**
     * Requests a user avatar from the protected fixed endpoint as a raw Response.
     * Preserves 200 image bytes or 204/404 statuses.
     */
    async requestAvatar(userId: string, options: AvatarRequestOptions = {}): Promise<Response> {
      return await request('GET', `/api/v1/auth/avatars/${encodeURIComponent(userId)}`, {
        headers: { Accept: '*/*' },
        signal: options.signal,
      })
    },

    /**
     * Requests a matched cover image from the fixed scrape-cover endpoint as a
     * raw streaming Response. Validates IDs and revision locally like the Web proxy.
     */
    async requestMatchCover(
      trackId: string,
      coverKey: string,
      revision: number,
      options: MatchCoverRequestOptions = {},
    ): Promise<Response> {
      if (
        !MATCH_COVER_ID.test(trackId) ||
        !MATCH_COVER_ID.test(coverKey) ||
        !Number.isSafeInteger(revision) ||
        revision < 0
      ) {
        return new Response(null, { status: 400 })
      }
      return await request(
        'GET',
        `/api/v1/tracks/${trackId}/scrape/covers/${coverKey}?revision=${revision}`,
        {
          headers: { Accept: '*/*' },
          signal: options.signal,
        },
      )
    },

    /**
     * Opens the server-sent events stream for library scan progress, optionally
     * filtered to one library, and returns the raw streaming Response for the caller to parse.
     */
    async openScanEvents(options: ScanEventsRequestOptions = {}): Promise<Response> {
      const params = new URLSearchParams()
      if (options.libraryId !== undefined) params.set('libraryId', options.libraryId)
      const suffix = params.size > 0 ? `?${params.toString()}` : ''
      return await request('GET', `/api/v1/libraries/scans/events${suffix}`, {
        headers: { Accept: 'text/event-stream' },
        signal: options.signal,
      })
    },

    /**
     * Requests a short-lived opaque playback ticket for one track and returns a
     * trusted same-base URL (for native audio elements) plus its expiry.
     */
    async createPlaybackTicket(
      trackId: string,
      options: PlaybackTicketRequestOptions = {},
    ): Promise<PlaybackSource> {
      const ticket = await fetchTicket(trackId, options)
      return {
        trackId,
        url: `${baseUrl}/api/v1/playback/${encodeURIComponent(ticket.ticket)}`,
        expiresAt: ticket.expiresAt,
      }
    },
  }
}

export type MediaApi = ReturnType<typeof createMediaApi>
