import { useSyncExternalStore } from 'react'
import type { MiuskClient } from '@miusk/api-client'
import { getConnectionRuntime, type ConnectionSnapshot } from './runtime'

export function useConnectionSnapshot(): ConnectionSnapshot {
  const runtime = getConnectionRuntime()
  return useSyncExternalStore(
    (listener) => runtime.subscribe(listener),
    () => runtime.getSnapshot(),
    () => runtime.getSnapshot(),
  )
}

export function useApiClient(): MiuskClient | null {
  const snapshot = useConnectionSnapshot()
  return snapshot.status === 'ready' ? snapshot.connection.client : null
}
