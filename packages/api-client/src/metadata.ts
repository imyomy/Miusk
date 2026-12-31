import type {
  ArtistAvatarCover,
  ArtistAvatarEdit,
  ArtistResponse,
  EntityProfile,
  EntityProfileKind,
  LyricsEdit,
  MetadataBatchRequest,
  MetadataBatchResponse,
  ProfileEdit,
  TrackBatchRequest,
  TrackCoverEdit,
  TrackMedia,
  TrackSelectionPageRequest,
  TrackSelectionPageResponse,
  TrackSelectionRequest,
  TrackSelectionResponse,
  WritebackRequest,
  WritebackResult,
} from '@miusk/shared'
import {
  getJson,
  sendJson,
  type MiuskTransport,
  type RequestOptions,
} from './transport'

const WRITEBACK_TIMEOUT_MS = 300_000

export function createMetadataApi(transport: MiuskTransport) {
  const trackPath = (id: string) => `/api/v1/tracks/${encodeURIComponent(id)}`
  const artistPath = (id: string) => `/api/v1/artists/${encodeURIComponent(id)}`
  const profilePath = (kind: EntityProfileKind, id: string) =>
    `/api/v1/${kind}/${encodeURIComponent(id)}/profile`

  return {
    createTrackSelection(
      request: TrackSelectionRequest,
      options?: RequestOptions,
    ): Promise<TrackSelectionResponse> {
      return sendJson<TrackSelectionResponse>(
        transport,
        'POST',
        '/api/v1/tracks/selection',
        request,
        options,
      )
    },

    loadTrackSelectionPage(
      request: TrackSelectionPageRequest,
      options?: RequestOptions,
    ): Promise<TrackSelectionPageResponse> {
      return sendJson<TrackSelectionPageResponse>(
        transport,
        'POST',
        '/api/v1/tracks/selection/page',
        request,
        options,
      )
    },

    loadTagBatch(
      request: TrackBatchRequest,
      options?: RequestOptions,
    ): Promise<MetadataBatchResponse> {
      return sendJson<MetadataBatchResponse>(
        transport,
        'POST',
        '/api/v1/tracks/metadata/batch',
        request,
        options,
      )
    },

    saveTagBatch(
      request: MetadataBatchRequest,
      options?: RequestOptions,
    ): Promise<MetadataBatchResponse> {
      return sendJson<MetadataBatchResponse>(
        transport,
        'PATCH',
        '/api/v1/tracks/metadata/batch',
        request,
        options,
      )
    },

    loadProfile(
      kind: EntityProfileKind,
      id: string,
      options?: RequestOptions,
    ): Promise<EntityProfile> {
      return getJson<EntityProfile>(transport, profilePath(kind, id), options)
    },

    saveProfile(
      kind: EntityProfileKind,
      id: string,
      edit: ProfileEdit,
      options?: RequestOptions,
    ): Promise<EntityProfile> {
      return sendJson<EntityProfile>(
        transport,
        'PATCH',
        profilePath(kind, id),
        edit,
        options,
      )
    },

    loadMedia(trackId: string, options?: RequestOptions): Promise<TrackMedia> {
      return getJson<TrackMedia>(transport, `${trackPath(trackId)}/media`, options)
    },

    saveCover(
      trackId: string,
      edit: TrackCoverEdit,
      options?: RequestOptions,
    ): Promise<TrackMedia> {
      return sendJson<TrackMedia>(
        transport,
        'PUT',
        `${trackPath(trackId)}/cover`,
        edit,
        options,
      )
    },

    listArtistAvatarCovers(
      artistId: string,
      options?: RequestOptions,
    ): Promise<ArtistAvatarCover[]> {
      return getJson<ArtistAvatarCover[]>(
        transport,
        `${artistPath(artistId)}/avatar/covers`,
        options,
      )
    },

    saveArtistAvatar(
      artistId: string,
      edit: ArtistAvatarEdit,
      options?: RequestOptions,
    ): Promise<ArtistResponse> {
      return sendJson<ArtistResponse>(
        transport,
        'PUT',
        `${artistPath(artistId)}/avatar`,
        edit,
        options,
      )
    },

    saveLyrics(
      trackId: string,
      edit: LyricsEdit,
      options?: RequestOptions,
    ): Promise<TrackMedia> {
      return sendJson<TrackMedia>(
        transport,
        'PUT',
        `${trackPath(trackId)}/lyrics`,
        edit,
        options,
      )
    },

    writeTags(
      trackId: string,
      request: WritebackRequest,
      options?: RequestOptions,
    ): Promise<WritebackResult> {
      return sendJson<WritebackResult>(
        transport,
        'POST',
        `${trackPath(trackId)}/writeback`,
        request,
        { ...options, timeoutMs: options?.timeoutMs ?? WRITEBACK_TIMEOUT_MS },
      )
    },
  }
}

export type MetadataApi = ReturnType<typeof createMetadataApi>
