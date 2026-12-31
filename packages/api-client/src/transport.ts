import { MiuskApiError, discardBody, isRedirectResponse } from './http'
import type { ProbeFetch } from './probe'

export const DEFAULT_TIMEOUT_MS = 15_000

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface RequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

export interface ApiRequest {
  method: ApiMethod
  path: string
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

/** Stateless authenticated JSON request transport bound to one server base URL. */
export interface MiuskTransport {
  request<T>(request: ApiRequest): Promise<T>
}

export function getJson<T>(
  transport: MiuskTransport,
  path: string,
  options?: RequestOptions,
): Promise<T> {
  return transport.request<T>({
    method: 'GET',
    path,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
  })
}

export function sendJson<T>(
  transport: MiuskTransport,
  method: ApiMethod,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<T> {
  return transport.request<T>({
    method,
    path,
    body,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
  })
}

interface SendOptions {
  headers?: Record<string, string>
  accept?: string
  signal?: AbortSignal
  sessionSignal?: AbortSignal
}

export async function sendRequest(
  fetchImpl: ProbeFetch,
  baseUrl: string,
  method: ApiMethod | 'HEAD',
  path: string,
  body: unknown,
  accessToken: string | null,
  options: SendOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = { Accept: options.accept ?? 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.headers) {
    for (const [key, value] of Object.entries(options.headers)) headers[key] = value
  }
  if (accessToken !== null) headers.Authorization = `Bearer ${accessToken}`

  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      signal: combineSignals(options.signal, options.sessionSignal),
    })
  } catch (error) {
    if (options.signal?.reason?.name === 'TimeoutError') throw timeoutError(DEFAULT_TIMEOUT_MS)
    if (options.signal?.aborted) throw abortedError()
    throw new MiuskApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: error instanceof Error ? error.message : String(error),
    })
  }
  if (isRedirectResponse(response)) {
    await discardBody(response)
    throw new MiuskApiError({
      status: response.status,
      code: 'REDIRECT_BLOCKED',
      message: 'Server redirected an API request; redirects are not followed',
      requestId: response.headers.get('x-request-id'),
    })
  }
  return response
}

export function combineSignals(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal | undefined {
  const active = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  if (active.length === 0) return undefined
  if (active.length === 1) return active[0]
  return AbortSignal.any(active)
}

export function abortedError(): MiuskApiError {
  return new MiuskApiError({
    status: 0,
    code: 'ABORTED',
    message: 'Request aborted',
  })
}

function timeoutError(timeoutMs: number): MiuskApiError {
  return new MiuskApiError({
    status: 0,
    code: 'TIMEOUT',
    message: `Request timed out after ${timeoutMs}ms`,
  })
}

export async function withTimeout<T>(
  options: RequestOptions,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (options.signal?.aborted) throw abortedError()
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const signal = combineSignals(options.signal, controller.signal)!
  try {
    return await waitForAbortable(task(signal), signal)
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) throw timeoutError(timeoutMs)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export async function waitForAbortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return await promise
  if (signal.aborted) throw abortedError()
  return await new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(abortedError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}
