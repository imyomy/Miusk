import type { RefreshSession } from '@miusk/api-client'

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type LockManagerLike = Pick<LockManager, 'request'>

const SELECTED_SERVER_KEY = 'miusk.api.server.v1'
const REFRESH_SESSION_KEY = 'miusk.api.refresh-session.v1'
const DEVICE_ID_PREFIX = 'miusk.api.device-id.v1:'
const SCOPED_KEY_PREFIX = 'miusk.api.scope.v1:'
const SESSION_LOCK_PREFIX = 'miusk.session.v1:'
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function read(storage: StorageLike | null | undefined, key: string): string | null {
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function write(storage: StorageLike | null | undefined, key: string, value: string): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function remove(storage: StorageLike | null | undefined, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignore storage failures (private mode / unavailable storage).
  }
}

export function readRefreshSession(
  storage: StorageLike | null,
  serverUrl?: string,
): (RefreshSession & { serverUrl: string }) | null {
  const raw = read(storage, REFRESH_SESSION_KEY)
  if (!raw) return null
  try {
    const entry = JSON.parse(raw)
    if (
      typeof entry?.serverUrl === 'string' &&
      entry.serverUrl &&
      (!serverUrl || entry.serverUrl === serverUrl) &&
      typeof entry.refreshToken === 'string' &&
      entry.refreshToken &&
      typeof entry.sessionId === 'string' &&
      entry.sessionId &&
      typeof entry.userId === 'string' &&
      entry.userId
    ) {
      return {
        serverUrl: entry.serverUrl,
        refreshToken: entry.refreshToken,
        sessionId: entry.sessionId,
        userId: entry.userId,
      }
    }
  } catch {
    // An invalid entry is discarded below.
  }
  remove(storage, REFRESH_SESSION_KEY)
  return null
}

export function saveRefreshSession(
  storage: StorageLike | null,
  serverUrl: string,
  session: RefreshSession | null,
): void {
  if (!session) {
    remove(storage, REFRESH_SESSION_KEY)
    return
  }
  write(storage, REFRESH_SESSION_KEY, JSON.stringify({ serverUrl, ...session }))
}

function sessionLockKey(serverUrl: string, sessionId: string): string {
  return `${SESSION_LOCK_PREFIX}${encodeURIComponent(serverUrl)}:${encodeURIComponent(sessionId)}`
}

// A duplicated tab may inherit sessionStorage. When Web Locks are available
// (secure contexts), hold an exclusive lock for the page's active lifetime so
// only the owning tab rotates this session's token.
export function createSessionOwnership(locks?: LockManagerLike | null) {
  let active: { key: string; release: () => void; acquired: Promise<boolean> } | null = null

  function resolveLocks(): LockManagerLike | null {
    if (locks !== undefined) return locks
    if (typeof navigator === 'undefined') return null
    return navigator.locks ?? null
  }

  function release() {
    active?.release()
    active = null
  }

  function claim(serverUrl: string, sessionId: string): Promise<boolean> {
    const manager = resolveLocks()
    if (!manager) return Promise.resolve(true)
    const key = sessionLockKey(serverUrl, sessionId)
    if (active?.key === key) return active.acquired
    release()
    let unlock!: () => void
    const held = new Promise<void>((resolve) => {
      unlock = resolve
    })
    let finish!: (value: boolean) => void
    const acquired = new Promise<boolean>((resolve) => {
      finish = resolve
    })
    const handle = { key, acquired, release: unlock }
    active = handle
    void manager
      .request(key, { ifAvailable: true }, (lock) => {
        if (!lock || active !== handle) {
          finish(false)
          return
        }
        finish(true)
        return held
      })
      .catch(() => finish(false))
    return acquired
  }

  return { claim, release }
}

/** The server address is persisted only after an explicit user selection. */
export function readPersistedServerUrl(storage: StorageLike | null | undefined): string | null {
  const raw = read(storage, SELECTED_SERVER_KEY)?.trim()
  return raw ? raw : null
}

export function persistServerUrl(
  storage: StorageLike | null | undefined,
  serverUrl: string,
): boolean {
  return write(storage, SELECTED_SERVER_KEY, serverUrl)
}

export function clearPersistedServerUrl(storage: StorageLike | null | undefined): void {
  remove(storage, SELECTED_SERVER_KEY)
}

function deviceIdKey(serverUrl: string): string {
  return `${DEVICE_ID_PREFIX}${encodeURIComponent(serverUrl)}`
}

export function readServerDeviceId(
  storage: StorageLike | null | undefined,
  serverUrl: string,
): string | null {
  const value = read(storage, deviceIdKey(serverUrl))?.toLowerCase()
  return value && DEVICE_ID_PATTERN.test(value) ? value : null
}

export function writeServerDeviceId(
  storage: StorageLike | null | undefined,
  serverUrl: string,
  deviceId: string,
): boolean {
  return write(storage, deviceIdKey(serverUrl), deviceId.toLowerCase())
}

export function createDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toLowerCase()
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function getOrCreateServerDeviceId(
  storage: StorageLike | null | undefined,
  serverUrl: string,
  generate: () => string = createDeviceId,
): string {
  const existing = readServerDeviceId(storage, serverUrl)
  if (existing) return existing
  const created = generate().toLowerCase()
  writeServerDeviceId(storage, serverUrl, created)
  return created
}

/** Stable key for per-server/per-user local data such as player persistence. */
export function getScopedStorageKey(
  serverUrl: string,
  userId: string | null,
  name: string,
): string {
  const server = encodeURIComponent(serverUrl)
  const user = userId ? encodeURIComponent(userId) : 'anonymous'
  return `${SCOPED_KEY_PREFIX}${server}:${user}:${name}`
}

export interface StorageScope {
  readonly serverUrl: string
  readonly userId: string | null
  key(name: string): string
}

export function createStorageScope(serverUrl: string, userId: string | null): StorageScope {
  return {
    serverUrl,
    userId,
    key: (name) => getScopedStorageKey(serverUrl, userId, name),
  }
}
