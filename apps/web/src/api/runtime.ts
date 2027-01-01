import { getDesktopBridge } from '../lib/desktop'
import type { DesktopStoredSession, MiuskDesktopBridge, ServerInfoResponse } from '@miusk/shared'
import {
  InvalidServerUrlError,
  isInvalidSession,
  normalizeServerBaseUrl,
  connectMiuskServer,
  type ConnectMiuskServerResult,
  type LogoutResult,
  type SessionLossReason,
  type MiuskClient,
  type ProbeFetch,
  type ProbeUnsupportedReason,
} from '@miusk/api-client'
import { clearImageUrlStore } from './media'
import {
  clearPersistedServerUrl,
  createDeviceId,
  createSessionOwnership,
  createStorageScope,
  getOrCreateServerDeviceId,
  persistServerUrl,
  readPersistedServerUrl,
  readRefreshSession,
  saveRefreshSession,
  type LockManagerLike,
  type StorageLike,
  type StorageScope,
} from './storage'

export type ConnectionSource = 'same-origin' | 'configured' | 'selected'

export interface ApiConnection {
  readonly client: MiuskClient
  readonly serverUrl: string
  readonly apiMajorVersion: number
  readonly info: ServerInfoResponse
  readonly source: ConnectionSource
}

export type ConnectionFailure =
  | { kind: 'invalid-url'; targetUrl: string; message: string }
  | { kind: 'mixed-content'; targetUrl: string; message: string }
  | {
      kind: 'incompatible'
      targetUrl: string
      message: string
      supportedClientMajorVersions: number[]
      supportedServerMajorVersions: number[]
    }
  | {
      kind: 'unsupported'
      targetUrl: string
      reason: ProbeUnsupportedReason
      httpStatus?: number
      message: string
    }
  | { kind: 'network-error'; targetUrl: string; message: string }

export type ConnectionSnapshot =
  | {
      status: 'idle'
      connection: null
      targetUrl: null
      error: null
    }
  | {
      status: 'connecting'
      connection: null
      targetUrl: string
      error: null
    }
  | {
      status: 'ready'
      userId: string | null
      loss?: SessionLossReason
      connection: ApiConnection
      targetUrl: string
      error: null
    }
  | {
      status: 'error'
      connection: null
      targetUrl: string | null
      error: ConnectionFailure
    }

export interface ConnectionRuntimeOptions {
  desktopSession?: MiuskDesktopBridge['session'] | null
  onSessionWarning?: (message: string) => void
  defaultServerUrl?: string | null
  isDesktop?: boolean
  env?: { VITE_MIUSK_SERVER_URL?: string }
  storage?: StorageLike | null
  sessionStorage?: StorageLike | null
  locks?: LockManagerLike | null
  origin?: string
  fetch?: ProbeFetch
  now?: () => number
  probeTimeoutMs?: number
  generateDeviceId?: () => string
}

export interface ConnectionRuntime {
  getSnapshot(): ConnectionSnapshot
  subscribe(listener: (snapshot: ConnectionSnapshot) => void): () => void
  retry(): Promise<ConnectionSnapshot>
  initialize(): Promise<ConnectionSnapshot>
  selectServer(serverUrl: string): Promise<ConnectionSnapshot>
  useDefaultServer(): Promise<ConnectionSnapshot>
  logout(): Promise<LogoutResult>
  getDeviceId(): string
  getStorageScope(userId?: string | null): StorageScope | null
  dispose(): void
}

const IDLE_SNAPSHOT: ConnectionSnapshot = {
  status: 'idle',
  connection: null,
  targetUrl: null,
  error: null,
}

function readWindowOrigin(): string | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    return window.location.origin
  } catch {
    return undefined
  }
}

function readViteEnv(): { VITE_MIUSK_SERVER_URL?: string } {
  try {
    const env = import.meta.env as { VITE_MIUSK_SERVER_URL?: unknown } | undefined
    return typeof env?.VITE_MIUSK_SERVER_URL === 'string'
      ? { VITE_MIUSK_SERVER_URL: env.VITE_MIUSK_SERVER_URL }
      : {}
  } catch {
    return {}
  }
}

function readDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function readTabStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

function readNavigationType(): NavigationTimingType | undefined {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return undefined
  }
  return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type
}

function mixedContentMessage(targetUrl: string, origin: string | undefined): string | null {
  if (!origin) return null
  let page: URL
  let target: URL
  try {
    page = new URL(origin)
    target = new URL(targetUrl)
  } catch {
    return null
  }
  if (page.protocol === 'https:' && target.protocol === 'http:') {
    return `当前页面使用 HTTPS，无法连接 HTTP 地址 ${target.origin}。请改用 HTTPS 地址或为服务器启用 HTTPS。`
  }
  return null
}

function describeProbeFailure(
  result: Exclude<ConnectMiuskServerResult, { status: 'connected' }>,
  targetUrl: string,
): ConnectionFailure {
  if (result.status === 'incompatible') {
    return {
      kind: 'incompatible',
      targetUrl,
      message: '服务器版本与当前应用不兼容，请更新应用或服务器。',
      supportedClientMajorVersions: result.supportedClientMajorVersions,
      supportedServerMajorVersions: result.supportedServerMajorVersions,
    }
  }
  if (result.status === 'network-error') {
    return {
      kind: 'network-error',
      targetUrl,
      message: '无法连接到该服务器，请检查地址和网络；若地址正常，请联系管理员检查访问设置。',
    }
  }
  const descriptions: Record<ProbeUnsupportedReason, string> = {
    'missing-probe': '该地址不是有效的 Miusk 服务器',
    'not-miusk': '该地址不是有效的 Miusk 服务器',
    redirect: '该地址发生跳转，请填写最终的服务器地址',
    'invalid-response': '服务器返回了无法识别的响应，请确认地址正确',
  }
  return {
    kind: 'unsupported',
    targetUrl,
    reason: result.reason,
    ...(result.httpStatus !== undefined ? { httpStatus: result.httpStatus } : {}),
    message: descriptions[result.reason],
  }
}

export function createConnectionRuntime(options: ConnectionRuntimeOptions = {}): ConnectionRuntime {
  let snapshot: ConnectionSnapshot = IDLE_SNAPSHOT
  let retryTarget: {
    url: string
    source: ConnectionSource
    persist: boolean
    restore: DesktopStoredSession | null
  } | null = null
  let generation = 0
  let disposed = false
  let pending: Promise<ConnectionSnapshot> | null = null
  const listeners = new Set<(snapshot: ConnectionSnapshot) => void>()
  const deviceIds = new Map<string, string>()

  const desktop = getDesktopBridge()
  const {
    desktopSession = desktop?.session,
    defaultServerUrl = desktop?.defaultServerUrl,
    isDesktop = desktop !== null,
  } = options
  const storage = () => (options.storage !== undefined ? options.storage : readDefaultStorage())
  const tab = options.sessionStorage === undefined ? readTabStorage() : options.sessionStorage
  if (desktopSession) saveRefreshSession(tab, '', null)
  const tabStorage = desktopSession ? null : tab
  const warnSession = options.onSessionWarning ?? console.warn
  let warnedAboutSave = false
  let pendingClear: Promise<void> | undefined
  const ownership = createSessionOwnership(options.locks)
  const attachWindowLifecycle =
    options.sessionStorage === undefined && typeof window !== 'undefined'
  const onPageHide = () => {
    ownership.release()
  }
  const onPageShow = (event: PageTransitionEvent) => {
    if (!event.persisted || disposed || snapshot.status !== 'ready') return
    const saved = readRefreshSession(tabStorage, snapshot.connection.serverUrl)
    if (saved) void ownership.claim(saved.serverUrl, saved.sessionId)
  }
  if (attachWindowLifecycle) {
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    if (window.opener && readNavigationType() === 'navigate') {
      saveRefreshSession(tabStorage, '', null)
    }
  }
  const origin = () => options.origin ?? readWindowOrigin()
  const env = () => options.env ?? readViteEnv()

  function emit() {
    for (const listener of [...listeners]) {
      try {
        listener(snapshot)
      } catch {
        // A listener failure must not break connection state updates.
      }
    }
  }

  function setSnapshot(next: ConnectionSnapshot) {
    snapshot = next
    emit()
  }

  function assertActive() {
    if (disposed) throw new Error('Connection runtime has been disposed')
  }

  function disposeConnection(connection: ApiConnection | null) {
    if (!connection) return
    clearImageUrlStore(connection.client.media)
    connection.client.dispose()
  }

  function defaultTarget(): { url: string; source: ConnectionSource } | null {
    const configured = env().VITE_MIUSK_SERVER_URL?.trim() || defaultServerUrl?.trim()
    if (configured) return { url: configured, source: 'configured' }
    const url = origin()
    if (isDesktop || !url || !/^https?:\/\//i.test(url)) return null
    return { url, source: 'same-origin' }
  }

  function clearSession() {
    saveRefreshSession(tabStorage, '', null)
    pendingClear = desktopSession?.clear().catch(() => {
      warnSession('无法清除本机登录凭据，重启后可能恢复原账号。请检查应用数据目录权限。')
    })
    return pendingClear
  }

  function resetToIdle() {
    generation++
    desktop?.resetServer()
    pending = null
    retryTarget = null
    ownership.release()
    disposeConnection(snapshot.connection)
    setSnapshot(IDLE_SNAPSHOT)
    return snapshot
  }

  function start(saved: DesktopStoredSession | null) {
    const selected = saved?.serverUrl ?? readPersistedServerUrl(storage())
    if (selected) return connect(selected, 'selected', false, saved)
    const target = defaultTarget()
    return target ? connect(target.url, target.source, false) : resetToIdle()
  }

  function connect(
    targetUrl: string,
    source: ConnectionSource,
    persist: boolean,
    restore: DesktopStoredSession | null = null,
  ): Promise<ConnectionSnapshot> {
    retryTarget = { url: targetUrl, source, persist, restore }
    const attempt = ++generation
    desktop?.resetServer()
    ownership.release()
    disposeConnection(snapshot.connection)
    const rawTarget = targetUrl.trim()
    setSnapshot({
      status: 'connecting',
      connection: null,
      targetUrl: rawTarget,
      error: null,
    })

    const run = (async (): Promise<ConnectionSnapshot> => {
      const current = () => !disposed && attempt === generation
      const mixed = mixedContentMessage(rawTarget, origin())
      if (mixed) {
        if (current()) {
          setSnapshot({
            status: 'error',
            connection: null,
            targetUrl: rawTarget,
            error: { kind: 'mixed-content', targetUrl: rawTarget, message: mixed },
          })
        }
        return snapshot
      }

      let result: ConnectMiuskServerResult
      let serverUrl: string | undefined
      try {
        result = await connectMiuskServer(rawTarget, {
          probe: desktop ? url => desktop.probeServer(normalizeServerBaseUrl(url)) : undefined,
          fetch: options.fetch,
          now: options.now,
          timeoutMs: options.probeTimeoutMs,
          onRefreshSessionChange(session, reason) {
            if (!current() || !serverUrl) return
            if (session) {
              saveRefreshSession(tabStorage, serverUrl, session)
              void desktopSession?.save({ serverUrl, ...session }).catch(() => false).then(stored => {
                if (!current() || stored || warnedAboutSave) return
                warnedAboutSave = true
                warnSession('无法安全保存登录状态，重启应用后请重新登录')
              })
              void ownership.claim(serverUrl, session.sessionId)
            } else {
              clearSession()
              ownership.release()
            }
            if (snapshot.status === 'ready') {
              const userId = session?.userId ?? null
              if (snapshot.userId !== userId) {
                clearImageUrlStore(snapshot.connection.client.media)
                setSnapshot({ ...snapshot, userId, loss: reason })
              }
            }
          },
        })
      } catch (error) {
        if (current()) {
          const failure: ConnectionFailure =
            error instanceof InvalidServerUrlError
              ? { kind: 'invalid-url', targetUrl: rawTarget, message: error.message }
              : {
                  kind: 'network-error',
                  targetUrl: rawTarget,
                  message: error instanceof Error ? error.message : String(error),
                }
          setSnapshot({
            status: 'error',
            connection: null,
            targetUrl: rawTarget,
            error: failure,
          })
        }
        return snapshot
      }

      if (!current()) {
        if (result.status === 'connected') result.client.dispose()
        return snapshot
      }

      if (result.status !== 'connected') {
        const target = result.baseUrl || rawTarget
        setSnapshot({
          status: 'error',
          connection: null,
          targetUrl: target,
          error: describeProbeFailure(result, target),
        })
        return snapshot
      }

      serverUrl = result.probe.baseUrl
      if (restore && normalizeServerBaseUrl(restore.serverUrl) === serverUrl) {
        const saved = restore
        try {
          const available = await ownership.claim(serverUrl, saved.sessionId)
          if (current() && available) {
            await result.client.restoreSession(saved, AbortSignal.timeout(10_000))
          } else if (current()) {
            saveRefreshSession(tabStorage, serverUrl, null)
          }
        } catch (error) {
          if (current()) ownership.release()
          if (current() && isInvalidSession(error)) {
            await clearSession()
          } else if (current()) {
            result.client.dispose()
            setSnapshot({
              status: 'error',
              connection: null,
              targetUrl: serverUrl,
              error: {
                kind: 'network-error',
                targetUrl: serverUrl,
                message: '会话恢复失败，请检查网络后重试。',
              },
            })
            return snapshot
          }
        }
      }
      if (!current()) {
        result.client.dispose()
        return snapshot
      }

      retryTarget = null
      const connection: ApiConnection = {
        client: result.client,
        serverUrl: result.probe.baseUrl,
        apiMajorVersion: result.probe.apiMajorVersion,
        info: result.probe.info,
        source,
      }
      if (source === 'selected' && persist) {
        persistServerUrl(storage(), connection.serverUrl)
      }
      setSnapshot({
        status: 'ready',
        userId: result.client.currentUser?.id ?? null,
        connection,
        targetUrl: connection.serverUrl,
        error: null,
      })
      return snapshot
    })()

    pending = run
    void run.finally(() => {
      if (pending === run) pending = null
    })
    return run
  }

  return {
    getSnapshot() {
      return snapshot
    },

    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async initialize() {
      assertActive()
      if (snapshot.status === 'ready') return snapshot
      if (pending) return await pending
      const tab = readRefreshSession(tabStorage)
      if (tab || !desktopSession) return start(tab)
      const attempt = generation
      const loading = desktopSession.load().catch(() => {
        if (!disposed && generation === attempt) warnSession('无法读取本机登录凭据，请重新登录')
        return null
      }).then((saved) => {
        if (disposed || generation !== attempt) return snapshot
        return start(saved)
      })
      pending = loading
      try {
        return await loading
      } finally {
        if (pending === loading) pending = null
      }
    },

    async retry() {
      assertActive()
      if (snapshot.status !== 'error' || !retryTarget) return this.initialize()
      const { url, source, persist, restore } = retryTarget
      return connect(url, source, persist, restore)
    },

    async selectServer(serverUrl) {
      assertActive()
      const [, next] = await Promise.all([clearSession(), connect(serverUrl, 'selected', true)])
      return next
    },

    async useDefaultServer() {
      assertActive()
      clearPersistedServerUrl(storage())
      const target = defaultTarget()
      const [, next] = await Promise.all([
        clearSession(),
        target ? connect(target.url, target.source, false) : resetToIdle(),
      ])
      return next
    },

    async logout() {
      const connection = snapshot.connection
      if (!connection) return { remoteLogout: 'not-authenticated' }
      // logout synchronously invalidates the session before starting remote revocation.
      const [result] = await Promise.all([connection.client.logout(), pendingClear])
      return result
    },

    getDeviceId() {
      const connection = snapshot.connection
      if (!connection) throw new Error('No active server connection')
      const cached = deviceIds.get(connection.serverUrl)
      if (cached) return cached
      const id = getOrCreateServerDeviceId(
        storage(),
        connection.serverUrl,
        options.generateDeviceId ?? createDeviceId,
      )
      deviceIds.set(connection.serverUrl, id)
      return id
    },

    getStorageScope(userId) {
      const connection = snapshot.connection
      if (!connection) return null
      const resolvedUserId =
        userId === undefined ? (connection.client.currentUser?.id ?? null) : userId
      return createStorageScope(connection.serverUrl, resolvedUserId)
    },

    dispose() {
      if (disposed) return
      disposed = true
      desktop?.resetServer()
      ownership.release()
      if (attachWindowLifecycle) {
        window.removeEventListener('pagehide', onPageHide)
        window.removeEventListener('pageshow', onPageShow)
      }
      generation += 1
      disposeConnection(snapshot.connection)
      snapshot = IDLE_SNAPSHOT
      retryTarget = null
      pending = null
      deviceIds.clear()
      emit()
      listeners.clear()
    },
  }
}

let defaultRuntime: ConnectionRuntime | null = null

export function getConnectionRuntime(): ConnectionRuntime {
  defaultRuntime ??= createConnectionRuntime({
    onSessionWarning(title) {
      console.warn(title)
      void import('../components/ui/toast').then(({ toastManager }) => {
        toastManager.add({ type: 'warning', title })
      })
    },
  })
  return defaultRuntime
}
