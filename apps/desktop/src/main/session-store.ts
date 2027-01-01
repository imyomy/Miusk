import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DesktopStoredSession } from '@miusk/shared'

export interface SafeStorageLike {
  getSelectedStorageBackend?(): string
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(value: string): Promise<Buffer>
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
}

export type LinuxPasswordStore = 'gnome-libsecret' | 'kwallet6' | 'kwallet5'

// Chromium picks its own backend on these desktops; only probe elsewhere (niri, Hyprland, Sway, i3, ...).
const chromiumDesktops = ['gnome', 'x-cinnamon', 'cinnamon', 'xfce', 'kde', 'unity', 'pantheon', 'deepin', 'dde', 'ukui']
const chromiumSessions = [...chromiumDesktops, 'kde4', 'kde5', 'kde6', 'plasma']
const listBusNames = [
  ['dbus-send', ['--session', '--dest=org.freedesktop.DBus', '--type=method_call', '--print-reply=literal',
    '/org/freedesktop/DBus', 'org.freedesktop.DBus.ListNames']],
  ['gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus',
    '--method', 'org.freedesktop.DBus.ListNames']],
  ['busctl', ['--user', 'call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames']],
] as const

export function resolveLinuxPasswordStore(options: {
  env?: NodeJS.ProcessEnv
  hasSessionBus?: () => boolean
  runCommand?: (file: string, args: string[]) => string
} = {}): LinuxPasswordStore | null {
  const env = options.env ?? process.env
  const xdg = env.XDG_CURRENT_DESKTOP?.trim()
  if (xdg) {
    if (xdg.toLowerCase().split(':').some(desktop => chromiumDesktops.includes(desktop.trim()))) return null
  } else {
    const desktopSession = env.DESKTOP_SESSION?.trim().toLowerCase()
    if (desktopSession && chromiumSessions.some(name => desktopSession.startsWith(name))) return null
  }
  const hasSessionBus = options.hasSessionBus ?? (() => {
    const uid = process.getuid?.()
    return uid !== undefined && existsSync(`/run/user/${uid}/bus`)
  })
  const runCommand = options.runCommand ?? ((file: string, args: string[]) =>
    execFileSync(file, args, { encoding: 'utf8', timeout: 500 }))
  if (!env.DBUS_SESSION_BUS_ADDRESS && !hasSessionBus()) return null

  for (const [file, args] of listBusNames) {
    let output: string
    try {
      output = runCommand(file, [...args])
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
      continue
    }
    const names = new Set(output.match(/[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+/g))
    if (names.has('org.freedesktop.secrets')) return 'gnome-libsecret'
    if (names.has('org.kde.kwalletd6')) return 'kwallet6'
    if (names.has('org.kde.kwalletd5')) return 'kwallet5'
    return null
  }
  return null
}

function isSession(value: unknown): value is DesktopStoredSession {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return false
  const { serverUrl, refreshToken, sessionId, userId } = value as Partial<DesktopStoredSession>
  if (typeof serverUrl !== 'string' || !/^https?:\/\//i.test(serverUrl) || !URL.canParse(serverUrl)) {
    return false
  }
  return [refreshToken, sessionId, userId].every(field => typeof field === 'string' && field.trim() !== '')
}

export function createSessionStore(filePath: string, crypto?: SafeStorageLike) {
  // A newer save or logout invalidates any pending encryption or key rotation.
  let revision = 0
  // Only undefined permits a disk read. A failed unlink must not undo a logout on reload.
  let memory: DesktopStoredSession | null | undefined

  async function available(storage: SafeStorageLike) {
    return await storage.isAsyncEncryptionAvailable()
      && !(process.platform === 'linux' && storage.getSelectedStorageBackend?.() === 'basic_text')
  }

  function commit(expected: number, payload: string) {
    if (expected !== revision) return
    mkdirSync(dirname(filePath), { recursive: true })
    const temp = `${filePath}.${randomUUID()}.tmp`
    try {
      writeFileSync(temp, JSON.stringify({ version: 1, encrypted: true, payload }), { flag: 'wx', mode: 0o600 })
      renameSync(temp, filePath)
    } finally {
      rmSync(temp, { force: true })
    }
  }

  async function encryptAndCommit(expected: number, storage: SafeStorageLike, value: string) {
    const bytes = await storage.encryptStringAsync(value)
    commit(expected, bytes.toString('base64'))
  }

  return {
    async load(): Promise<DesktopStoredSession | null> {
      const expected = revision
      if (memory !== undefined) return memory && { ...memory }
      let raw: string
      try {
        raw = readFileSync(filePath, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw new Error('Could not read desktop session')
      }

      try {
        const { version, encrypted, payload } = JSON.parse(raw)
        if (version !== 1 || typeof encrypted !== 'boolean') throw new Error('Invalid session file')
        if (!encrypted) {
          // Discard legacy plaintext credentials without using them to log in.
          rmSync(filePath, { force: true })
          return null
        }
        if (!crypto || !await available(crypto)) throw new Error('Secure storage unavailable')
        if (typeof payload !== 'string') throw new Error('Invalid session data')
        const bytes = Buffer.from(payload, 'base64')
        if (!bytes.length || bytes.toString('base64') !== payload) throw new Error('Invalid ciphertext')
        const { result, shouldReEncrypt } = await crypto.decryptStringAsync(bytes)
        const session: unknown = JSON.parse(result)
        if (expected !== revision) return null
        if (!isSession(session)) throw new Error('Invalid session data')
        if (shouldReEncrypt) {
          try {
            await encryptAndCommit(expected, crypto, result)
          } catch {
            console.warn('Could not rotate desktop session encryption. Will retry on next load.')
          }
        }
        return expected === revision ? session : null
      } catch {
        if (expected !== revision) return null
        // JSON and decryption errors can contain credentials. Never forward them over IPC.
        throw new Error('Could not read desktop session')
      }
    },

    async save(session: DesktopStoredSession): Promise<boolean> {
      if (!isSession(session)) throw new TypeError('Invalid desktop session')
      const expected = ++revision
      const latest = { ...session }
      memory = latest
      if (!crypto || !await available(crypto)) {
        if (expected === revision) rmSync(filePath, { force: true })
        return false
      }
      await encryptAndCommit(expected, crypto, JSON.stringify(latest))
      if (expected === revision) memory = undefined
      return true
    },

    async clear(): Promise<void> {
      ++revision
      memory = null
      rmSync(filePath, { force: true })
    },
  }
}
