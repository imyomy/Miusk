import type { AuthStatusResponse, UserProfileResponse } from '@miusk/shared'
import { isInvalidSession, MiuskApiError } from '@miusk/api-client'
import { ensureConnection, toApiError } from './client'
import type { ApiConnection } from './runtime'

export type AuthStatusResult =
  | {
      status: AuthStatusResponse
      backendUnavailable: false
      error?: undefined
    }
  | {
      status: null
      backendUnavailable: true
      error: string
    }

export async function getAuthStatus(): Promise<AuthStatusResult> {
  try {
    const connection = await ensureConnection()
    const status = await connection.client.auth.getStatus()
    return { status, backendUnavailable: false }
  } catch (error) {
    return { status: null, backendUnavailable: true, error: toApiError(error).message }
  }
}

export async function getCurrentUser(): Promise<UserProfileResponse | null> {
  let connection: ApiConnection
  try {
    connection = await ensureConnection()
  } catch {
    // No reachable server and no in-memory session yet: let the login page explain and recover.
    return null
  }
  if (!connection.client.isAuthenticated) return null
  try {
    return await connection.client.me()
  } catch (error) {
    if (error instanceof MiuskApiError) {
      if (
        (isInvalidSession(error) && !connection.client.isAuthenticated) ||
        error.code === 'NOT_AUTHENTICATED' ||
        error.code === 'UNAUTHORIZED' ||
        error.code === 'STALE_SESSION' ||
        error.code === 'SESSION_MISMATCH' ||
        error.code === 'CLIENT_DISPOSED'
      ) {
        return null
      }
    }
    // A logged-in user's ordinary network failure must surface as an error, not a logout.
    throw error
  }
}
