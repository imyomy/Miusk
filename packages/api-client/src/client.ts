import type {
  AlbumDetailResponse,
  AlbumPageResponse,
  ArtistDetailResponse,
  ArtistPageResponse,
  AuthResponse,
  ChangePasswordRequest,
  GenreResponse,
  LoginRequest,
  LyricsListResponse,
  RefreshTokenRequest,
  RegisterRequest,
  SearchResponse,
  UpdateProfileRequest,
  TrackDetailResponse,
  TrackPageResponse,
  UserProfileResponse,
} from '@miusk/shared'
import {
  AUTH_PATHS,
  createAccountAuthApi,
  createAuthApi,
  type AccountAuthApi,
  type AuthApi,
} from './auth'
import {
  getAlbumDetail,
  getArtistDetail,
  getTrackDetail,
  getTrackLyrics,
  listGenres,
  queryAlbums,
  queryArtists,
  queryTracks,
  searchCatalog,
  type QueryAlbumsParams,
  type QueryArtistsParams,
  type QueryTracksParams,
  type SearchCatalogParams,
} from './catalog'
import { createCollectionApi, type CollectionApi } from './collection'
import {
  MiuskApiError,
  asMiuskApiError,
  cloneUserProfile,
  decodeApiError,
  decodeJson,
  discardBody,
  requireAuthResponse,
  requirePlaybackTicket,
  requireUserProfile,
} from './http'
import { createLibraryApi, type LibraryApi } from './library'
import { createMetadataApi, type MetadataApi } from './metadata'
import {
  probeServer,
  type ProbeFetch,
  type ProbeServerOptions,
  type ProbeServerResult,
} from './probe'
import { createScrapeApi, type ScrapeApi } from './scrape'
import type { ApiMethod, ApiRequest, MiuskTransport, RequestOptions } from './transport'

import { Session, notAuthenticatedError } from './session'
import { createMediaApi } from './media'
import {
  DEFAULT_TIMEOUT_MS,
  abortedError,
  sendRequest,
  waitForAbortable,
  withTimeout,
} from './transport'

export type { RequestOptions } from './transport'
export type {
  ArtworkRequestOptions,
  ArtworkSize,
  AvatarRequestOptions,
  MatchCoverRequestOptions,
  PlaybackSource,
  PlaybackTicketRequestOptions,
  ScanEventsRequestOptions,
  TrackAudioRequestOptions,
} from './media'

export interface RefreshSession {
  refreshToken: string
  sessionId: string
  userId: string
}

export interface MiuskClientOptions {
  fetch?: ProbeFetch
  /** Injectable clock in milliseconds, mainly for deterministic expiry tests. */
  now?: () => number
  /** Optional host storage hook. Never receives an access token. */
  onRefreshSessionChange?: (session: RefreshSession | null) => void
}

export type ConnectMiuskServerOptions = ProbeServerOptions & MiuskClientOptions

export type ConnectMiuskServerResult =
  | {
      status: 'connected'
      client: MiuskClient
      probe: Extract<ProbeServerResult, { status: 'compatible' }>
    }
  | Exclude<ProbeServerResult, { status: 'compatible' }>

export type LogoutResult =
  | { remoteLogout: 'revoked' }
  | { remoteLogout: 'not-authenticated' }
  | { remoteLogout: 'failed'; error: MiuskApiError }

/** Why the client dropped its local session outside a deliberate replacement. */
export type SessionLossReason =
  'unauthorized' | 'refresh-failed' | 'session-mismatch' | 'revoked' | 'logout'

interface AuthenticatedRequestOptions {
  headers?: Record<string, string>
  accept?: string
  signal?: AbortSignal
  body?: unknown
}

type MediaApi = ReturnType<typeof createMediaApi>

export class MiuskClient {
  readonly #baseUrl: string
  readonly #apiMajorVersion: number
  readonly #fetchImpl: ProbeFetch
  readonly #session: Session
  readonly #transport: MiuskTransport
  readonly #authApi: AuthApi
  readonly #accountAuth: AccountAuthApi
  readonly #collection: CollectionApi
  readonly #library: LibraryApi
  readonly #metadata: MetadataApi
  readonly #scrape: ScrapeApi
  readonly #media: MediaApi

  private constructor(baseUrl: string, apiMajorVersion: number, options: MiuskClientOptions) {
    this.#baseUrl = baseUrl
    this.#apiMajorVersion = apiMajorVersion
    this.#fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
    this.#session = new Session(options.now ?? Date.now, options.onRefreshSessionChange)
    this.#transport = {
      request: <T>(request: ApiRequest) => this.#requestJson<T>(request),
    }
    const publicTransport: MiuskTransport = {
      request: <T>(request: ApiRequest) => this.#requestPublicJson<T>(request),
    }
    this.#authApi = createAuthApi(this.#transport, publicTransport)
    const accountAuth = createAccountAuthApi(this.#authApi)
    this.#accountAuth = {
      ...accountAuth,
      revokeSession: async (id: string, options?: RequestOptions) => {
        const result = await accountAuth.revokeSession(id, options)
        if (this.#session.state?.sessionId === id) {
          this.#session.lose('revoked')
        }
        return result
      },
    }
    this.#collection = createCollectionApi(this.#transport)
    this.#library = createLibraryApi(this.#transport)
    this.#metadata = createMetadataApi(this.#transport)
    this.#scrape = createScrapeApi(this.#transport)
    this.#media = createMediaApi(
      baseUrl,
      (method, path, options) =>
        this.#authenticatedFetch(this.#beginAuthenticatedRequest(), method, path, options),
      async (trackId, options) => {
        const epoch = this.#beginAuthenticatedRequest()
        return withTimeout(options, async (signal) => {
          const response = await this.#authenticatedFetch(
            epoch,
            'POST',
            `/api/v1/tracks/${encodeURIComponent(trackId)}/playback-ticket`,
            { signal },
          )
          if (!response.ok) throw await this.#withinEpoch(epoch, decodeApiError(response))
          return requirePlaybackTicket(
            response,
            await this.#withinEpoch(epoch, decodeJson(response)),
          )
        })
      },
    )
  }

  /** Canonical server base URL, including any reverse-proxy subpath. */
  get baseUrl(): string {
    return this.#baseUrl
  }

  /** Highest native API major version negotiated by a successful probe. */
  get apiMajorVersion(): number {
    return this.#apiMajorVersion
  }

  /**
   * Probes the server and only returns a client after a compatible native API
   * major version is confirmed. A client is bound to this single canonical URL.
   */
  static async connect(
    serverUrl: string,
    options: ConnectMiuskServerOptions = {},
  ): Promise<ConnectMiuskServerResult> {
    const probe = await probeServer(serverUrl, options)
    if (probe.status !== 'compatible') {
      return probe
    }
    return {
      status: 'connected',
      probe,
      client: new MiuskClient(probe.baseUrl, probe.apiMajorVersion, {
        fetch: options.fetch,
        now: options.now,
        onRefreshSessionChange: options.onRefreshSessionChange,
      }),
    }
  }

  /** Current account profile copy, or `null` when logged out. Tokens are never exposed. */
  get currentUser(): UserProfileResponse | null {
    return this.#session.state ? cloneUserProfile(this.#session.state.user) : null
  }

  get isAuthenticated(): boolean {
    return !this.#session.disposed && this.#session.state !== null
  }

  /**
   * Subscribes to terminal local session loss (revocation, refresh failure,
   * terminal 401 or logout). Deliberate login/register/password rotations do
   * not notify. Returns an unsubscribe function.
   */
  onSessionLost(listener: (reason: SessionLossReason) => void): () => void {
    return this.#session.onSessionLost(listener)
  }

  /** Collection, playback and playlist operations bound to this session. */
  get collection(): CollectionApi {
    return this.#collection
  }

  /** Library administration, scan, split rules and search index operations. */
  get library(): LibraryApi {
    return this.#library
  }

  /** Track selection, metadata, media, profile and tag writeback operations. */
  get metadata(): MetadataApi {
    return this.#metadata
  }

  /** Provider catalog, matching, preview and batch scrape operations. */
  get scrape(): ScrapeApi {
    return this.#scrape
  }

  /** Account, session, Subsonic credential, admin and audit operations. */
  get auth(): AccountAuthApi {
    return this.#accountAuth
  }

  /**
   * Authenticates with credentials, invalidates any previous local session
   * first, and stores the returned tokens in runtime-private memory only.
   */
  async login(request: LoginRequest): Promise<UserProfileResponse> {
    return this.#authenticate(AUTH_PATHS.login, request)
  }

  /** Registers an account, replaces the local session and returns the profile. */
  async register(request: RegisterRequest): Promise<UserProfileResponse> {
    return this.#authenticate(AUTH_PATHS.register, request)
  }

  async #authenticate(path: string, request: LoginRequest | RegisterRequest) {
    this.#session.assertActive()
    const epoch = this.#session.invalidate()
    this.#session.save(null)
    const auth = await this.#requestAuthSession(epoch, false, path, request)
    this.#session.assertEpoch(epoch)
    this.#session.apply(auth)
    return cloneUserProfile(auth.user)
  }

  /** Recovers a saved session using this client's server and rotates its refresh token. */
  async restoreSession(
    session: RefreshSession,
    signal?: AbortSignal,
  ): Promise<UserProfileResponse> {
    this.#session.assertActive()
    const epoch = this.#session.invalidate()
    const auth = await this.#withinEpoch(epoch, this.#requestRefresh(session, signal))
    this.#session.apply(auth)
    return cloneUserProfile(auth.user)
  }

  /** Returns the current user's profile, refreshing the access token as needed. */
  async me(): Promise<UserProfileResponse> {
    const epoch = this.#beginAuthenticatedRequest()
    const profile = await this.#authenticatedRequest(epoch, AUTH_PATHS.me, requireUserProfile)
    this.#session.assertEpoch(epoch)
    return this.#session.updateProfile(profile)
  }

  /** Updates the current profile and refreshes the locally cached user copy. */
  async updateProfile(request: UpdateProfileRequest): Promise<UserProfileResponse> {
    const profile = await this.#authApi.updateProfile(request)
    return this.#session.updateProfile(profile)
  }

  /**
   * Changes the password, swaps the private session tokens and aborts old
   * in-flight work. Business 401 errors leave the current session untouched.
   */
  async changePassword(request: ChangePasswordRequest): Promise<UserProfileResponse> {
    const epoch = this.#beginAuthenticatedRequest()
    const auth = await this.#requestAuthSession(epoch, true, AUTH_PATHS.changePassword, request)
    this.#session.assertEpoch(epoch)
    const state = this.#session.requireState()
    if (auth.user.id !== state.userId) {
      this.#session.lose('session-mismatch')
      throw new MiuskApiError({
        status: 0,
        code: 'SESSION_MISMATCH',
        message: 'Server returned credentials for a different account',
      })
    }
    this.#session.invalidate()
    this.#session.apply(auth)
    return cloneUserProfile(this.#session.requireState().user)
  }

  queryAlbums(params?: QueryAlbumsParams, options?: RequestOptions): Promise<AlbumPageResponse> {
    return queryAlbums(this.#transport, params, options)
  }

  getAlbumDetail(id: string, options?: RequestOptions): Promise<AlbumDetailResponse> {
    return getAlbumDetail(this.#transport, id, options)
  }

  queryArtists(params?: QueryArtistsParams, options?: RequestOptions): Promise<ArtistPageResponse> {
    return queryArtists(this.#transport, params, options)
  }

  getArtistDetail(id: string, options?: RequestOptions): Promise<ArtistDetailResponse> {
    return getArtistDetail(this.#transport, id, options)
  }

  queryTracks(params?: QueryTracksParams, options?: RequestOptions): Promise<TrackPageResponse> {
    return queryTracks(this.#transport, params, options)
  }

  getTrackDetail(id: string, options?: RequestOptions): Promise<TrackDetailResponse> {
    return getTrackDetail(this.#transport, id, options)
  }

  getTrackLyrics(id: string, options?: RequestOptions): Promise<LyricsListResponse> {
    return getTrackLyrics(this.#transport, id, options)
  }

  listGenres(options?: RequestOptions): Promise<GenreResponse[]> {
    return listGenres(this.#transport, options)
  }

  searchCatalog(params: SearchCatalogParams, options?: RequestOptions): Promise<SearchResponse> {
    return searchCatalog(this.#transport, params, options)
  }

  requestTrackAudio(...args: Parameters<MediaApi['requestTrackAudio']>) {
    return this.#media.requestTrackAudio(...args)
  }

  requestArtwork(...args: Parameters<MediaApi['requestArtwork']>) {
    return this.#media.requestArtwork(...args)
  }

  requestAvatar(...args: Parameters<MediaApi['requestAvatar']>) {
    return this.#media.requestAvatar(...args)
  }

  requestMatchCover(...args: Parameters<MediaApi['requestMatchCover']>) {
    return this.#media.requestMatchCover(...args)
  }

  openScanEvents(...args: Parameters<MediaApi['openScanEvents']>) {
    return this.#media.openScanEvents(...args)
  }

  createPlaybackTicket(...args: Parameters<MediaApi['createPlaybackTicket']>) {
    return this.#media.createPlaybackTicket(...args)
  }

  /**
   * Clears the local session immediately, then best-effort revokes the server
   * session. Expired or 401 access tokens are refreshed before revoking; remote
   * failures are reported without touching a newer login or restoring tokens.
   */
  async logout(): Promise<LogoutResult> {
    this.#session.assertActive()
    const state = this.#session.state
    const inflight = this.#session.refreshInFlight?.request
    if (!state) {
      this.#session.invalidate()
      return { remoteLogout: 'not-authenticated' }
    }
    this.#session.lose('logout')

    try {
      let refreshed = false
      let accessToken = state.accessToken
      if (inflight) {
        accessToken = (await inflight).accessToken
        refreshed = true
      } else if (this.#session.now() >= state.accessTokenExpiresAt) {
        accessToken = (await this.#requestRefresh(state)).accessToken
        refreshed = true
      }

      let response = await sendRequest(
        this.#fetchImpl,
        this.#baseUrl,
        'POST',
        AUTH_PATHS.logout,
        undefined,
        accessToken,
        { signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) },
      )
      if (response.status === 401 && !refreshed) {
        await discardBody(response)
        accessToken = (await this.#requestRefresh(state)).accessToken
        response = await sendRequest(
          this.#fetchImpl,
          this.#baseUrl,
          'POST',
          AUTH_PATHS.logout,
          undefined,
          accessToken,
          { signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) },
        )
      }
      if (!response.ok) {
        return { remoteLogout: 'failed', error: await decodeApiError(response) }
      }
      await discardBody(response)
      return { remoteLogout: 'revoked' }
    } catch (error) {
      return { remoteLogout: 'failed', error: asMiuskApiError(error) }
    }
  }

  /**
   * Permanently invalidates this instance locally, clearing tokens and rejecting
   * in-flight work. It does not call the server; call `logout()` to revoke the
   * remote session before disposing.
   */
  dispose(): void {
    if (!this.#session.disposed) this.#session.dispose()
  }

  #beginAuthenticatedRequest(): number {
    this.#session.assertActive()
    if (!this.#session.state) throw notAuthenticatedError()
    return this.#session.epoch
  }

  async #authenticatedRequest<T>(
    epoch: number,
    path: string,
    decode: (response: Response, value: unknown) => T,
  ): Promise<T> {
    return withTimeout({}, async (signal) => {
      const response = await this.#authenticatedFetch(epoch, 'GET', path, { signal })
      if (!response.ok) {
        throw await this.#withinEpoch(epoch, decodeApiError(response))
      }
      const data = await this.#withinEpoch(epoch, decodeJson(response))
      return decode(response, data)
    })
  }

  async #requestAuthSession(
    epoch: number,
    authenticated: boolean,
    path: string,
    body: unknown,
  ): Promise<AuthResponse> {
    return withTimeout({}, async (signal) => {
      const response = await this.#withinEpoch(
        epoch,
        authenticated
          ? this.#authenticatedFetch(epoch, 'POST', path, { body, signal })
          : sendRequest(this.#fetchImpl, this.#baseUrl, 'POST', path, body, null, { signal }),
      )
      if (!response.ok) {
        throw await this.#withinEpoch(epoch, decodeApiError(response))
      }
      const data = await this.#withinEpoch(epoch, decodeJson(response))
      return requireAuthResponse(response, data)
    })
  }

  async #requestPublicJson<T>(request: ApiRequest): Promise<T> {
    this.#session.assertActive()
    return this.#json(request)
  }

  async #requestJson<T>(request: ApiRequest): Promise<T> {
    return this.#json(request, this.#beginAuthenticatedRequest())
  }

  async #json<T>(request: ApiRequest, epoch?: number): Promise<T> {
    const { method, path, body } = request
    return withTimeout(request, async (signal) => {
      const response =
        epoch === undefined
          ? await sendRequest(this.#fetchImpl, this.#baseUrl, method, path, body, null, { signal })
          : await this.#authenticatedFetch(epoch, method, path, { body, signal })
      const decode = response.ok ? decodeJson(response) : decodeApiError(response)
      const data = epoch === undefined ? await decode : await this.#withinEpoch(epoch, decode)
      if (!response.ok) throw data
      return data as T
    })
  }

  async #authenticatedFetch(
    epoch: number,
    method: ApiMethod | 'HEAD',
    path: string,
    options: AuthenticatedRequestOptions = {},
  ): Promise<Response> {
    if (options.signal?.aborted) throw abortedError()
    await waitForAbortable(this.#ensureFreshAccessToken(epoch), options.signal)

    const send = () => {
      this.#session.assertEpoch(epoch)
      const state = this.#session.requireState()
      return this.#withinEpoch(
        epoch,
        sendRequest(this.#fetchImpl, this.#baseUrl, method, path, options.body, state.accessToken, {
          ...options,
          sessionSignal: state.abortController.signal,
        }),
      )
    }

    this.#session.assertEpoch(epoch)
    const accessToken = this.#session.requireState().accessToken
    for (let attempt = 0; ; attempt++) {
      const response = await send()
      if (response.status !== 401) return response
      const error = await this.#withinEpoch(epoch, decodeApiError(response))
      if (error.code !== 'UNAUTHORIZED' && !(method === 'HEAD' && error.code === 'HTTP_401')) {
        throw error
      }
      if (attempt === 1) {
        this.#session.lose('unauthorized')
        throw error
      }
      if (this.#session.state?.accessToken === accessToken) {
        await waitForAbortable(this.#refreshForEpoch(epoch), options.signal)
      }
    }
  }

  async #ensureFreshAccessToken(epoch: number): Promise<void> {
    this.#session.assertEpoch(epoch)
    const state = this.#session.requireState()
    if (this.#session.now() >= state.accessTokenExpiresAt) {
      await this.#refreshForEpoch(epoch)
    }
  }

  async #refreshForEpoch(epoch: number): Promise<AuthResponse> {
    return this.#session.refresh(epoch, (state) => this.#requestRefresh(state))
  }

  async #requestRefresh(snapshot: RefreshSession, signal?: AbortSignal): Promise<AuthResponse> {
    const body: RefreshTokenRequest = { refreshToken: snapshot.refreshToken }
    const { auth, response } = await withTimeout({ signal }, async (signal) => {
      const response = await sendRequest(
        this.#fetchImpl,
        this.#baseUrl,
        'POST',
        AUTH_PATHS.refresh,
        body,
        null,
        { signal },
      )
      if (!response.ok) throw await decodeApiError(response)
      return { auth: requireAuthResponse(response, await decodeJson(response)), response }
    })
    if (auth.sessionId !== snapshot.sessionId || auth.user.id !== snapshot.userId) {
      throw new MiuskApiError({
        status: response.status,
        code: 'SESSION_MISMATCH',
        message: 'Refreshed session does not match the active user and session',
        requestId: response.headers.get('x-request-id'),
      })
    }
    return auth
  }

  async #withinEpoch<T>(epoch: number, task: Promise<T>): Promise<T> {
    try {
      const result = await task
      this.#session.assertEpoch(epoch)
      return result
    } catch (error) {
      this.#session.assertEpoch(epoch)
      throw error
    }
  }
}

export function connectMiuskServer(
  serverUrl: string,
  options: ConnectMiuskServerOptions = {},
): Promise<ConnectMiuskServerResult> {
  return MiuskClient.connect(serverUrl, options)
}
