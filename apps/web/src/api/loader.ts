import { redirect } from '@tanstack/react-router'
import { formatLibraryError } from '@miusk/shared'
import type { MiuskClient } from '@miusk/api-client'
import { getApiClient, normalizeApiError } from './client'

/** Run a route loader against the active client, redirecting on 401/403 and formatting errors. */
export async function loadApi<T>(
  currentPath: string,
  fn: (client: MiuskClient) => Promise<T>,
): Promise<T> {
  try {
    return await fn(await getApiClient())
  } catch (error) {
    const { status, error: apiError } = normalizeApiError(error)
    if (status === 401) {
      throw redirect({ to: '/login', search: { redirect: currentPath } })
    }
    if (status === 403) {
      throw redirect({ to: '/forbidden' })
    }
    throw new Error(formatLibraryError(apiError), { cause: error })
  }
}
