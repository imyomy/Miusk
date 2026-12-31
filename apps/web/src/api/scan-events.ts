import type { ScanEventSnapshot, ScanProgressEvent } from '@miusk/shared'
import { MiuskApiError, type MiuskClient } from '@miusk/api-client'

export interface SseMessage {
  event: string
  data: string
  id: string | null
  retry?: number
}

export type ScanStreamConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed'

/** Parses a raw SSE stream, including chunk splits, CRLF and multi-line data. */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  options: { signal?: AbortSignal } = {},
): AsyncGenerator<SseMessage> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName = ''
  let dataLines: string[] = []
  let lastEventId: string | null = null
  let retry: number | undefined
  let cancelled = false
  const signal = options.signal

  const cancel = () => {
    if (cancelled) return
    cancelled = true
    void reader.cancel().catch(() => {})
  }
  const onAbort = () => cancel()
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', onAbort, { once: true })

  function extractLines(flush: boolean): string[] {
    const lines: string[] = []
    let start = 0
    let index = 0
    while (index < buffer.length) {
      const char = buffer[index]
      if (char === '\n') {
        lines.push(buffer.slice(start, index))
        index += 1
        start = index
        continue
      }
      if (char === '\r') {
        if (index === buffer.length - 1 && !flush) break
        lines.push(buffer.slice(start, index))
        index += buffer[index + 1] === '\n' ? 2 : 1
        start = index
        continue
      }
      index += 1
    }
    buffer = buffer.slice(start)
    if (flush && buffer.length > 0) {
      lines.push(buffer)
      buffer = ''
    }
    return lines
  }

  function applyLine(line: string): SseMessage | null {
    if (line === '') {
      if (dataLines.length === 0) {
        eventName = ''
        retry = undefined
        return null
      }
      const message: SseMessage = {
        event: eventName || 'message',
        data: dataLines.join('\n'),
        id: lastEventId,
        ...(retry !== undefined ? { retry } : {}),
      }
      eventName = ''
      dataLines = []
      retry = undefined
      return message
    }
    if (line.startsWith(':')) return null
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventName = value
    else if (field === 'data') dataLines.push(value)
    else if (field === 'id') {
      if (!value.includes('\0')) lastEventId = value
    } else if (field === 'retry' && /^\d+$/.test(value)) {
      retry = Number(value)
    }
    return null
  }

  function* processLines(lines: string[]): Generator<SseMessage> {
    for (const line of lines) {
      if (cancelled || signal?.aborted) return
      const message = applyLine(line)
      if (message) yield message
    }
  }

  try {
    while (!cancelled) {
      let result: ReadableStreamReadResult<Uint8Array>
      try {
        result = await reader.read()
      } catch (error) {
        if (cancelled || signal?.aborted) break
        throw error
      }
      if (result.done) {
        if (!cancelled && !signal?.aborted) {
          buffer += decoder.decode()
          yield* processLines(extractLines(true))
        }
        break
      }
      buffer += decoder.decode(result.value, { stream: true })
      yield* processLines(extractLines(false))
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try {
      reader.releaseLock()
    } catch {
      // Reader may already be released after cancellation.
    }
  }
}

export interface ConsumeScanEventsOptions {
  signal?: AbortSignal
  onSnapshot?: (snapshot: ScanEventSnapshot) => void
  onProgress?: (event: ScanProgressEvent) => void
}

export async function consumeScanEventStream(
  response: Response,
  options: ConsumeScanEventsOptions = {},
): Promise<void> {
  if (!response.body) return
  for await (const message of parseSseStream(response.body, {
    signal: options.signal,
  })) {
    if (message.event === 'snapshot') {
      try {
        const snapshot = JSON.parse(message.data) as ScanEventSnapshot
        if (snapshot && Array.isArray(snapshot.activeScans)) {
          options.onSnapshot?.(snapshot)
        }
      } catch {
        // Ignore malformed snapshot frames.
      }
    } else if (message.event === 'scan_progress') {
      try {
        const event = JSON.parse(message.data) as ScanProgressEvent
        if (event && typeof event.libraryId === 'string' && typeof event.phase === 'string') {
          options.onProgress?.(event)
        }
      } catch {
        // Ignore malformed progress frames.
      }
    }
  }
}

export interface ScanEventStreamOptions extends ConsumeScanEventsOptions {
  libraryId?: string
  reconnectDelayMs?: number
  maxReconnectDelayMs?: number
  onStateChange?: (state: ScanStreamConnectionState) => void
  onError?: (error: unknown) => void
}

type ScanEventClient = Pick<MiuskClient['media'], 'openScanEvents'>

function isTerminalScanError(error: unknown): boolean {
  if (!(error instanceof MiuskApiError)) return false
  if (error.status === 401 || error.status === 403) return true
  return (
    error.code === 'NOT_AUTHENTICATED' ||
    error.code === 'STALE_SESSION' ||
    error.code === 'CLIENT_DISPOSED' ||
    error.code === 'ABORTED'
  )
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Opens the authenticated Bearer SSE stream and reconnects after disconnects.
 * Terminal auth/session errors stop the loop instead of retrying forever.
 */
export async function streamScanEvents(
  client: ScanEventClient,
  options: ScanEventStreamOptions = {},
): Promise<void> {
  const signal = options.signal
  const baseDelay = options.reconnectDelayMs ?? 3000
  const maxDelay = options.maxReconnectDelayMs ?? Math.max(baseDelay, 30_000)
  let failures = 0
  options.onStateChange?.('connecting')

  while (!signal?.aborted) {
    try {
      const response = await client.openScanEvents({
        libraryId: options.libraryId,
        signal,
      })
      if (!response.ok) {
        const status = response.status
        await response.body?.cancel().catch(() => {})
        throw new MiuskApiError({
          status,
          code: `HTTP_${status}`,
          message: `Scan stream request failed with status ${status}`,
        })
      }
      options.onStateChange?.('connected')
      failures = 0
      await consumeScanEventStream(response, {
        signal,
        onSnapshot: options.onSnapshot,
        onProgress: options.onProgress,
      })
    } catch (error) {
      if (signal?.aborted) break
      options.onError?.(error)
      if (isTerminalScanError(error)) break
      failures += 1
    }
    if (signal?.aborted) break
    options.onStateChange?.('reconnecting')
    const delay = Math.min(
      maxDelay,
      baseDelay * 2 ** Math.min(Math.max(failures - 1, 0), 5),
    )
    await sleep(delay, signal)
  }
  options.onStateChange?.('closed')
}
