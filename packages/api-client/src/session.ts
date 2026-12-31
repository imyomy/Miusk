import type { AuthResponse, UserProfileResponse } from '@miusk/shared'
import type { MiuskClientOptions, RefreshSession, SessionLossReason } from './client'
import { cloneUserProfile, isInvalidSession, MiuskApiError } from './http'

interface SessionState {
  accessToken: string
  refreshToken: string
  sessionId: string
  userId: string
  user: UserProfileResponse
  accessTokenExpiresAt: number
  abortController: AbortController
}

export class Session {
  disposed = false
  state: SessionState | null = null
  epoch = 0
  refreshInFlight: { request: Promise<AuthResponse>; ready: Promise<AuthResponse> } | null = null
  #sessionLostListeners = new Set<(reason: SessionLossReason) => void>()

  constructor(
    readonly now: () => number,
    private readonly onRefreshSessionChange: MiuskClientOptions['onRefreshSessionChange'],
  ) {}

  onSessionLost(listener: (reason: SessionLossReason) => void): () => void {
    if (this.disposed) return () => {}
    this.#sessionLostListeners.add(listener)
    return () => {
      this.#sessionLostListeners.delete(listener)
    }
  }

  dispose() {
    this.disposed = true
    this.invalidate()
    this.#sessionLostListeners.clear()
  }

  updateProfile(profile: UserProfileResponse): UserProfileResponse {
    const state = this.requireState()
    if (profile.id !== state.userId) {
      this.lose('session-mismatch')
      throw new MiuskApiError({
        status: 0,
        code: 'SESSION_MISMATCH',
        message: 'Server returned a profile for a different account',
      })
    }
    state.user = cloneUserProfile(profile)
    return cloneUserProfile(profile)
  }

  refresh(epoch: number, requestRefresh: (state: RefreshSession) => Promise<AuthResponse>) {
    this.assertEpoch(epoch)
    const state = this.requireState()
    if (this.refreshInFlight) return this.refreshInFlight.ready
    const request = requestRefresh(state)
    const ready = request.then(
      (auth) => {
        this.assertEpoch(epoch)
        this.apply(auth)
        return auth
      },
      (error) => {
        this.assertEpoch(epoch)
        if (isInvalidSession(error)) this.lose('refresh-failed')
        throw error
      },
    )
    this.refreshInFlight = { request, ready }
    const clear = () => {
      if (this.refreshInFlight?.ready === ready) this.refreshInFlight = null
    }
    void ready.then(clear, clear)
    return ready
  }

  apply(auth: AuthResponse): void {
    const previous = this.state
    const sameSession =
      previous !== null &&
      previous.sessionId === auth.sessionId &&
      previous.userId === auth.user.id &&
      !previous.abortController.signal.aborted
    const abortController = sameSession ? previous.abortController : new AbortController()
    if (!sameSession) previous?.abortController.abort()
    this.state = {
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      sessionId: auth.sessionId,
      userId: auth.user.id,
      user: cloneUserProfile(auth.user),
      accessTokenExpiresAt: this.now() + auth.expiresIn * 1000,
      abortController,
    }
    if (previous?.refreshToken !== auth.refreshToken) {
      this.save({
        refreshToken: auth.refreshToken,
        sessionId: auth.sessionId,
        userId: auth.user.id,
      })
    }
  }

  save(session: RefreshSession | null, reason?: SessionLossReason): void {
    try {
      this.onRefreshSessionChange?.(session, reason)
    } catch {
      // Host storage may be unavailable; keep the in-memory session usable.
    }
  }

  lose(reason: SessionLossReason): void {
    this.invalidate()
    this.save(null, reason)
    for (const listener of [...this.#sessionLostListeners]) {
      try {
        listener(reason)
      } catch {
        // Listener failures must not block auth flow completion.
      }
    }
  }

  /** Clears local state, aborts in-flight requests, bumps the epoch, and returns the new epoch. */
  invalidate(): number {
    this.epoch += 1
    const previous = this.state
    this.state = null
    this.refreshInFlight = null
    previous?.abortController.abort()
    return this.epoch
  }

  requireState(): SessionState {
    if (!this.state) throw notAuthenticatedError()
    return this.state
  }

  assertActive(): void {
    if (this.disposed) {
      throw new MiuskApiError({
        status: 0,
        code: 'CLIENT_DISPOSED',
        message: 'Client has been disposed',
      })
    }
  }

  assertEpoch(epoch: number): void {
    this.assertActive()
    if (this.epoch !== epoch) {
      throw staleSessionError()
    }
  }
}

export function notAuthenticatedError(): MiuskApiError {
  return new MiuskApiError({
    status: 0,
    code: 'NOT_AUTHENTICATED',
    message: 'No active session',
  })
}

function staleSessionError(): MiuskApiError {
  return new MiuskApiError({
    status: 0,
    code: 'STALE_SESSION',
    message: 'Session changed or ended before the request completed',
  })
}
