import { useEffect, useMemo, useRef, useState } from 'react'
import type { ScanProgressEvent } from '@miusk/shared'
import { streamScanEvents, type ScanStreamConnectionState } from '@/api/scan-events'
import { useApiClient } from '@/api/use-connection'

export type { ScanStreamConnectionState }

const TERMINAL_PHASES = new Set<ScanProgressEvent['phase']>([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
])

function toLibraryMap(
  events: ScanProgressEvent[],
): Map<string, ScanProgressEvent> {
  const map = new Map<string, ScanProgressEvent>()
  for (const event of events) {
    if (!TERMINAL_PHASES.has(event.phase)) map.set(event.libraryId, event)
  }
  return map
}

export interface UseScanEventsOptions {
  enabled: boolean
  initialActiveScans: ScanProgressEvent[]
  onScanTerminal?: (event: ScanProgressEvent) => void
  onSnapshotSync?: () => void
}

export function useScanEvents({
  enabled,
  initialActiveScans,
  onScanTerminal,
  onSnapshotSync,
}: UseScanEventsOptions) {
  const client = useApiClient()
  const [activeScanByLibrary, setActiveScanByLibrary] = useState<
    Map<string, ScanProgressEvent>
  >(() => toLibraryMap(initialActiveScans))
  const [connectionState, setConnectionState] =
    useState<ScanStreamConnectionState>(enabled ? 'connecting' : 'idle')

  const onTerminalRef = useRef(onScanTerminal)
  const onSnapshotSyncRef = useRef(onSnapshotSync)
  onTerminalRef.current = onScanTerminal
  onSnapshotSyncRef.current = onSnapshotSync

  useEffect(() => {
    if (!enabled || !client) {
      setConnectionState('idle')
      return
    }
    const controller = new AbortController()
    setConnectionState('connecting')
    void streamScanEvents(client.media, {
      signal: controller.signal,
      onStateChange: setConnectionState,
      onSnapshot: (snapshot) => {
        const next = toLibraryMap(snapshot.activeScans ?? [])
        let lostActive = false
        setActiveScanByLibrary((prev) => {
          for (const libId of prev.keys()) {
            if (!next.has(libId)) {
              lostActive = true
              break
            }
          }
          return next
        })
        if (lostActive) onSnapshotSyncRef.current?.()
      },
      onProgress: (event) => {
        if (TERMINAL_PHASES.has(event.phase)) {
          setActiveScanByLibrary((prev) => {
            if (!prev.has(event.libraryId)) return prev
            const next = new Map(prev)
            next.delete(event.libraryId)
            return next
          })
          onTerminalRef.current?.(event)
        } else {
          setActiveScanByLibrary((prev) => {
            const next = new Map(prev)
            next.set(event.libraryId, event)
            return next
          })
        }
      },
    }).catch(() => {
      if (!controller.signal.aborted) setConnectionState('closed')
    })
    return () => {
      controller.abort()
    }
  }, [enabled, client])

  const activeScans = useMemo(
    () => Array.from(activeScanByLibrary.values()),
    [activeScanByLibrary],
  )

  return { activeScans, activeScanByLibrary, connectionState }
}
