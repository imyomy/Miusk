import type { ServerInfoResponse } from '@miusk/shared'

export const NATIVE_API_MAJOR_VERSIONS = [1] as const

const DEFAULT_TIMEOUT_MS = 8_000
const INFO_PATH = '/api/info'

export class InvalidServerUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidServerUrlError'
  }
}

export type ProbeFetch = (input: string, init: RequestInit) => Promise<Response>

export interface ProbeServerOptions {
  timeoutMs?: number
  fetch?: ProbeFetch
}

export type ProbeUnsupportedReason =
  | 'missing-probe'
  | 'not-miusk'
  | 'redirect'
  | 'invalid-response'

export type ProbeServerResult =
  | {
      status: 'compatible'
      baseUrl: string
      apiMajorVersion: number
      info: ServerInfoResponse
    }
  | {
      status: 'incompatible'
      baseUrl: string
      supportedClientMajorVersions: number[]
      supportedServerMajorVersions: number[]
      info: ServerInfoResponse
    }
  | {
      status: 'unsupported'
      baseUrl: string
      reason: ProbeUnsupportedReason
      httpStatus?: number
    }
  | {
      status: 'network-error'
      baseUrl: string
      message: string
    }

export function normalizeServerBaseUrl(input: string): string {
  const raw = input.trim()
  if (!raw) {
    throw new InvalidServerUrlError('Server URL is required')
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new InvalidServerUrlError('Server URL must be an absolute http(s) URL')
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new InvalidServerUrlError('Server URL must use http or https')
  }
  if (url.username !== '' || url.password !== '') {
    throw new InvalidServerUrlError('Server URL must not contain credentials')
  }
  if (url.search !== '' || url.hash !== '') {
    throw new InvalidServerUrlError('Server URL must not contain query or fragment')
  }

  const path = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${path}`
}

export async function probeServer(
  input: string,
  options: ProbeServerOptions = {},
): Promise<ProbeServerResult> {
  const baseUrl = normalizeServerBaseUrl(input)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const controller = new AbortController()
  let rejectTimeout: (error: Error) => void = () => {}
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    rejectTimeout = reject
  })
  const timer = setTimeout(() => {
    rejectTimeout(new Error(`Probe timed out after ${timeoutMs}ms`))
    controller.abort()
  }, timeoutMs)

  const withinDeadline = <T>(promise: Promise<T>): Promise<T> =>
    Promise.race([promise, timeoutPromise])
  const request = (url: string, accept: string): Promise<Response> =>
    withinDeadline(
      fetchImpl(url, {
        method: 'GET',
        headers: { Accept: accept },
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
      }),
    )
  const readText = (response: Response): Promise<string> =>
    withinDeadline(response.text())

  try {
    const response = await request(`${baseUrl}${INFO_PATH}`, 'application/json')

    if (isRedirectResponse(response)) {
      return unsupported(baseUrl, 'redirect', response.status || undefined)
    }

    if (!response.ok) {
      if (response.status === 404 || response.status === 405) {
        return await classifyMissingProbe(baseUrl, request, readText)
      }
      return unsupported(baseUrl, 'invalid-response', response.status)
    }

    const text = await readText(response)

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return await classifyMissingProbe(baseUrl, request, readText)
    }

    if (!isRecord(parsed)) {
      return await classifyMissingProbe(baseUrl, request, readText)
    }
    if (typeof parsed.service === 'string' && parsed.service !== 'miusk') {
      return unsupported(baseUrl, 'not-miusk')
    }

    const info = parseServerInfo(parsed)
    if (!info) {
      return unsupported(baseUrl, 'invalid-response', response.status)
    }

    const clientVersions: number[] = [...NATIVE_API_MAJOR_VERSIONS]
    const serverVersions = info.nativeApi.supportedMajorVersions
    const commonVersions = serverVersions.filter((version) => clientVersions.includes(version))
    if (commonVersions.length === 0) {
      return {
        status: 'incompatible',
        baseUrl,
        supportedClientMajorVersions: clientVersions,
        supportedServerMajorVersions: serverVersions,
        info,
      }
    }

    return {
      status: 'compatible',
      baseUrl,
      apiMajorVersion: Math.max(...commonVersions),
      info,
    }
  } catch (error) {
    return networkError(baseUrl, error)
  } finally {
    clearTimeout(timer)
  }
}

async function classifyMissingProbe(
  baseUrl: string,
  request: (url: string, accept: string) => Promise<Response>,
  readText: (response: Response) => Promise<string>,
): Promise<ProbeServerResult> {
  const response = await request(`${baseUrl}/`, 'text/plain')
  if (isRedirectResponse(response)) {
    return unsupported(baseUrl, 'redirect', response.status || undefined)
  }
  if (response.ok) {
    const text = (await readText(response)).trim()
    if (text === 'Miusk Server') {
      return unsupported(baseUrl, 'missing-probe')
    }
  }
  return unsupported(baseUrl, 'not-miusk')
}

function unsupported(
  baseUrl: string,
  reason: ProbeUnsupportedReason,
  httpStatus?: number,
): ProbeServerResult {
  return {
    status: 'unsupported',
    baseUrl,
    reason,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
  }
}

function isRedirectResponse(response: Response): boolean {
  return response.type === 'opaqueredirect' || response.status === 0 || (response.status >= 300 && response.status < 400)
}

function parseServerInfo(value: unknown): ServerInfoResponse | null {
  if (!isRecord(value) || value.service !== 'miusk') return null
  if (!isRecord(value.nativeApi)) return null
  const versions = value.nativeApi.supportedMajorVersions
  if (!Array.isArray(versions) || versions.length === 0) return null
  if (!versions.every(isPositiveInteger)) return null
  return {
    service: 'miusk',
    nativeApi: {
      supportedMajorVersions: [...new Set(versions)],
    },
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function networkError(baseUrl: string, error: unknown): ProbeServerResult {
  const message = error instanceof Error ? error.message : String(error)
  return { status: 'network-error', baseUrl, message }
}
