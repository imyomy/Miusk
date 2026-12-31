import type { AuthResponse, PlaybackTicketResponse, UserProfileResponse } from '@miusk/shared'

export class MiuskApiError extends Error {
  /** HTTP status code, or `0` when no HTTP response was received. */
  readonly status: number
  /** Server error code, or a stable client-side code (for example `NETWORK_ERROR`). */
  readonly code: string
  /** Server request id when available, never a token or credential. */
  readonly requestId: string | null

  constructor(details: {
    status: number
    code: string
    message: string
    requestId?: string | null
  }) {
    super(details.message)
    this.name = 'MiuskApiError'
    this.status = details.status
    this.code = details.code
    this.requestId = details.requestId ?? null
  }
}

export function invalidResponseError(status: number, requestId: string | null): MiuskApiError {
  return new MiuskApiError({
    status,
    code: 'INVALID_RESPONSE',
    message: 'Server returned an invalid response',
    requestId,
  })
}

export function asMiuskApiError(error: unknown): MiuskApiError {
  if (error instanceof MiuskApiError) return error
  return new MiuskApiError({
    status: 0,
    code: 'NETWORK_ERROR',
    message: error instanceof Error ? error.message : String(error),
  })
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export function isRedirectResponse(response: Response): boolean {
  return (
    response.type === 'opaqueredirect' ||
    response.status === 0 ||
    REDIRECT_STATUSES.has(response.status)
  )
}

export async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Ignore body cleanup failures on responses we do not need.
  }
}

export async function decodeApiError(response: Response): Promise<MiuskApiError> {
  let text = ''
  try {
    text = await response.text()
  } catch {
    // Keep the status and header fallback when the body cannot be read.
  }

  let code = `HTTP_${response.status}`
  let message = response.statusText || `Request failed with status ${response.status}`
  let requestId: string | null = response.headers.get('x-request-id')

  if (text) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed)) {
        if (isNonEmptyString(parsed.code)) code = parsed.code
        if (isNonEmptyString(parsed.message)) message = parsed.message
        if (isNonEmptyString(parsed.requestId)) requestId = parsed.requestId
      }
    } catch {
      // Non-JSON error bodies fall back to status and headers.
    }
  }
  return new MiuskApiError({ status: response.status, code, message, requestId })
}

export async function decodeJson(response: Response): Promise<unknown> {
  let text: string
  try {
    text = await response.text()
  } catch (error) {
    throw new MiuskApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: error instanceof Error ? error.message : String(error),
    })
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw invalidResponseError(response.status, response.headers.get('x-request-id'))
  }
}

export function requireAuthResponse(response: Response, value: unknown): AuthResponse {
  const auth = parseAuthResponse(value)
  if (!auth) throw invalidResponseError(response.status, response.headers.get('x-request-id'))
  return auth
}

export function requireUserProfile(response: Response, value: unknown): UserProfileResponse {
  const profile = parseUserProfile(value)
  if (!profile) throw invalidResponseError(response.status, response.headers.get('x-request-id'))
  return profile
}

export function requirePlaybackTicket(
  response: Response,
  value: unknown,
): PlaybackTicketResponse {
  if (!isRecord(value)) {
    throw invalidResponseError(response.status, response.headers.get('x-request-id'))
  }
  if (
    !isNonEmptyString(value.ticket) ||
    value.ticket.length > 256 ||
    !/^[A-Za-z0-9_-]+$/.test(value.ticket)
  ) {
    throw invalidResponseError(response.status, response.headers.get('x-request-id'))
  }
  if (!isPositiveNumber(value.expiresAt) || !Number.isFinite(value.expiresAt)) {
    throw invalidResponseError(response.status, response.headers.get('x-request-id'))
  }
  return { ticket: value.ticket, expiresAt: value.expiresAt }
}

export function parseAuthResponse(value: unknown): AuthResponse | null {
  if (!isRecord(value)) return null
  if (!isNonEmptyString(value.accessToken) || !isNonEmptyString(value.refreshToken)) return null
  if (!isNonEmptyString(value.sessionId)) return null
  if (typeof value.tokenType !== 'string') return null
  if (!isPositiveNumber(value.expiresIn) || !isPositiveNumber(value.refreshExpiresIn)) return null
  if (parseUserProfile(value.user) === null) return null
  return value as unknown as AuthResponse
}

export function parseUserProfile(value: unknown): UserProfileResponse | null {
  if (!isRecord(value)) return null
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.username)) return null
  if (typeof value.displayName !== 'string' || typeof value.role !== 'string') return null
  if (
    !Array.isArray(value.permissions) ||
    !value.permissions.every((permission) => typeof permission === 'string')
  ) {
    return null
  }
  if (typeof value.isActive !== 'boolean') return null
  return value as unknown as UserProfileResponse
}

export function cloneUserProfile(profile: UserProfileResponse): UserProfileResponse {
  return { ...profile, permissions: [...profile.permissions] }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function isInvalidSession(error: unknown): boolean {
  return error instanceof MiuskApiError && (
    error.status === 401 || error.status === 403 || error.code === 'SESSION_MISMATCH' ||
    error.code === 'REDIRECT_BLOCKED' ||
    (error.code === 'INVALID_RESPONSE' && error.status >= 200 && error.status < 300)
  )
}
