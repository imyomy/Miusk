import { describe, expect, test } from 'bun:test'
import { MiuskApiError } from '@miusk/api-client'
import {
  consumeScanEventStream,
  parseSseStream,
  streamScanEvents,
  type SseMessage,
} from './scan-events'

function streamFromChunks(
  chunks: string[],
  onCancel?: () => void,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
    cancel() {
      onCancel?.()
    },
  })
}

async function collect(body: ReadableStream<Uint8Array>): Promise<SseMessage[]> {
  const messages: SseMessage[] = []
  for await (const message of parseSseStream(body)) messages.push(message)
  return messages
}

describe('Bearer scan event stream', () => {
  test('parses chunked CRLF SSE with comments, multi-line data and ids', async () => {
    const body = streamFromChunks([
      ': heartbeat\r\n',
      'retry: 3000\r\n',
      'id: job-1-1\r\n',
      'event: snapshot\r',
      '\ndata: {\n',
      'data: "activeScans":[]}\n',
      '\n',
      'event: scan_progress\r\ndata: {"libraryId":"lib-1",\r\n',
      'data: "phase":"RUNNING"}\r\n\r\n',
    ])

    expect(await collect(body)).toEqual([
      {
        event: 'snapshot',
        data: '{\n"activeScans":[]}',
        id: 'job-1-1',
        retry: 3000,
      },
      {
        event: 'scan_progress',
        data: '{"libraryId":"lib-1",\n"phase":"RUNNING"}',
        id: 'job-1-1',
      },
    ])
  })

  test('dispatches typed scan events and supports cancellation without trailing frames', async () => {
    const encoder = new TextEncoder()
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: snapshot\ndata: {"activeScans":[]}\n\n' +
              'event: scan_progress\ndata: {"libraryId":"lib-1","phase":"COMPLETED"}',
          ),
        )
      },
      cancel() {
        cancelled = true
      },
    })
    const abort = new AbortController()
    const snapshots: unknown[] = []
    const progress: unknown[] = []
    await consumeScanEventStream(new Response(body), {
      signal: abort.signal,
      onSnapshot: (snapshot) => {
        snapshots.push(snapshot)
        abort.abort()
      },
      onProgress: (event) => progress.push(event),
    })
    expect(snapshots).toEqual([{ activeScans: [] }])
    expect(progress).toEqual([])
    expect(cancelled).toBe(true)
  })

  test('drops unfinished frames at EOF and ignores malformed events', async () => {
    const body = streamFromChunks([
      'event: snapshot\ndata: {"activeScans":[]}\n\n',
      'event: scan_progress\ndata: not-json\n\n',
      'event: scan_progress\ndata: {"libraryId":"lib-1","phase":"COMPLETED"}',
    ])
    const snapshots: unknown[] = []
    const progress: unknown[] = []
    await consumeScanEventStream(new Response(body), {
      onSnapshot: (snapshot) => snapshots.push(snapshot),
      onProgress: (event) => progress.push(event),
    })
    expect(snapshots).toEqual([{ activeScans: [] }])
    expect(progress).toEqual([])
  })

  test('reconnects after disconnects but stops on terminal auth errors', async () => {
    let opens = 0
    const states: string[] = []
    const snapshots: unknown[] = []
    const abort = new AbortController()
    const client = {
      async openScanEvents() {
        opens += 1
        if (opens === 1) {
          return new Response(streamFromChunks([]), {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return new Response(
          streamFromChunks([
            'event: snapshot\ndata: {"activeScans":[]}\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        )
      },
    }
    await streamScanEvents(client, {
      reconnectDelayMs: 1,
      onStateChange: (state) => states.push(state),
      onSnapshot: (snapshot) => {
        snapshots.push(snapshot)
        abort.abort()
      },
      signal: abort.signal,
    })
    expect(opens).toBe(2)
    expect(snapshots).toEqual([{ activeScans: [] }])
    expect(states).toEqual(['connecting', 'connected', 'reconnecting', 'connected', 'closed'])

    let failedOpens = 0
    const errors: unknown[] = []
    await streamScanEvents(
      {
        async openScanEvents() {
          failedOpens += 1
          throw new MiuskApiError({ status: 401, code: 'UNAUTHORIZED', message: 'expired' })
        },
      },
      { reconnectDelayMs: 1, onError: (error) => errors.push(error) },
    )
    expect(failedOpens).toBe(1)
    expect(errors).toHaveLength(1)
  })
})
