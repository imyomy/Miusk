import type { TrackResponse } from '@miusk/shared'
import { getScopedStorageKey } from '@/api/storage'
import {
  clearPersistedPlayback,
  savePersistedCursor,
  savePersistedQueue,
  type PersistedCursorInput,
  type PersistedQueueWindow,
  type StorageLike,
} from './player-storage'

// Only explicit player actions claim ownership. Restoring, native media events
// and automatic transitions must never take it back from another tab.
export function createPlaybackWriter(serverUrl: string, userId: string, storage?: StorageLike) {
  const key = getScopedStorageKey(serverUrl, userId, 'player.writer.v1')
  let owner: string | undefined
  let savedQueue: TrackResponse[] | undefined
  let savedWindow: PersistedQueueWindow | null = null

  function currentOwner() {
    try {
      return (storage ?? window.localStorage).getItem(key)
    } catch {
      return null
    }
  }

  function ownsPlayback() {
    return !!owner && currentOwner() === owner
  }

  function claim() {
    if (ownsPlayback()) return
    savedQueue = undefined
    try {
      const target = storage ?? window.localStorage
      // randomUUID is unavailable on LAN HTTP origins.
      owner = crypto.getRandomValues(new Uint32Array(4)).join('-')
      target.setItem(key, owner)
    } catch {
      owner = undefined
    }
  }

  function save(queue: TrackResponse[], cursor: PersistedCursorInput) {
    if (!ownsPlayback()) return
    const index = cursor.currentIndex
    if (
      queue !== savedQueue ||
      !savedWindow ||
      index < savedWindow.start ||
      index >= savedWindow.start + savedWindow.length
    ) {
      savedWindow = savePersistedQueue(serverUrl, userId, queue, index, storage)
      if (!savedWindow) return
      savedQueue = queue
    }
    savePersistedCursor(
      serverUrl,
      userId,
      { ...cursor, currentIndex: index - savedWindow.start },
      storage,
    )
  }

  function clear() {
    savedQueue = undefined
    // Explicitly closing a restored queue also invalidates older writers.
    clearPersistedPlayback(serverUrl, userId, storage)
    try {
      const target = storage ?? window.localStorage
      target.removeItem(key)
    } catch {
      // Storage may have become unavailable.
    }
    owner = undefined
  }

  return { key, claim, save, clear, ownsPlayback, currentOwner }
}
