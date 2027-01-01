import { formatAuthError, formatLibraryError, type ApiErrorResponse } from '@miusk/shared'
import { MiuskApiError, type MiuskClient } from '@miusk/api-client'
import { getConnectionRuntime, type ApiConnection } from './runtime'

export function normalizeApiError(error: unknown): { status: number; error: ApiErrorResponse } {
  const requestId = error instanceof MiuskApiError ? error.requestId : null
  const result = (status: number, code: string, message: string) => ({
    status,
    error: { code, message, requestId },
  })
  if (error instanceof MiuskApiError) {
    switch (error.code) {
      case 'NOT_AUTHENTICATED':
      case 'UNAUTHORIZED':
      case 'STALE_SESSION':
      case 'CLIENT_DISPOSED':
        return result(401, 'UNAUTHORIZED', '登录已失效，请重新登录')
      case 'NETWORK_ERROR':
      case 'TIMEOUT':
      case 'REDIRECT_BLOCKED':
        return result(503, 'BACKEND_UNAVAILABLE', '无法连接到 Miusk 服务器，请确认服务已启动')
      case 'ABORTED':
        return result(499, 'ABORTED', '请求已取消')
      default:
        return result(error.status, error.code, error.message)
    }
  }
  return result(
    500,
    'INTERNAL_SERVER_ERROR',
    error instanceof Error && error.message ? error.message : '服务端发生内部错误，请稍后重试',
  )
}

export function toApiError(error: unknown): ApiErrorResponse {
  return normalizeApiError(error).error
}

export function formatApiError(error: unknown, domain: 'library' | 'auth' = 'library'): string {
  const apiError = toApiError(error)
  return domain === 'auth' ? formatAuthError(apiError) : formatLibraryError(apiError)
}

export async function ensureConnection(): Promise<ApiConnection> {
  const runtime = getConnectionRuntime()
  let snapshot = runtime.getSnapshot()
  if (snapshot.status === 'idle' || snapshot.status === 'connecting') {
    snapshot = await runtime.initialize()
  }
  if (snapshot.status === 'ready') return snapshot.connection
  if (snapshot.status === 'error') {
    throw new MiuskApiError({
      status: 503,
      code: 'BACKEND_UNAVAILABLE',
      message: snapshot.error.message,
    })
  }
  throw new MiuskApiError({
    status: 503,
    code: 'BACKEND_UNAVAILABLE',
    message: snapshot.status === 'idle' ? '请先连接服务器' : '服务器连接已中断',
  })
}

export async function getApiClient(): Promise<MiuskClient> {
  return (await ensureConnection()).client
}

/** Run an API call and rethrow with a localized message for TanStack Query and dialogs. */
export async function callApi<T>(
  fn: (client: MiuskClient) => Promise<T>,
  domain: 'library' | 'auth' = 'library',
): Promise<T> {
  try {
    return await fn(await getApiClient())
  } catch (error) {
    throw new Error(formatApiError(error, domain), { cause: error })
  }
}
