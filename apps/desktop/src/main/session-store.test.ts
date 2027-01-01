import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DesktopStoredSession } from '@miusk/shared'
import { createSessionStore, resolveLinuxPasswordStore, type SafeStorageLike } from './session-store'

const session: DesktopStoredSession = {
  serverUrl: 'https://music.example.org', refreshToken: 'secret', sessionId: 'sid', userId: 'uid',
}
const crypto: SafeStorageLike = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async value => Buffer.from(value).reverse(),
  decryptStringAsync: async bytes => ({ result: Buffer.from(bytes).reverse().toString(), shouldReEncrypt: false }),
}
let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'miusk-session-'))
  file = join(dir, 'session.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('encrypted sessions round trip only with working safe storage', async () => {
  await createSessionStore(file, crypto).save(session)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
    version: 1, encrypted: true, payload: (await crypto.encryptStringAsync(JSON.stringify(session))).toString('base64'),
  })
  expect(await createSessionStore(file, crypto).load()).toEqual(session)
  await expect(createSessionStore(file).load()).rejects.toThrow('Could not read desktop session')
  const locked = createSessionStore(file, { ...crypto, async decryptStringAsync() { throw Error('locked') } })
  await expect(locked.load()).rejects.toThrow('Could not read desktop session')
})

test('no secure storage keeps credentials in memory only and clears old files', async () => {
  const store = createSessionStore(file, { ...crypto, isAsyncEncryptionAvailable: async () => false })
  await createSessionStore(file, crypto).save(session)
  expect(await store.save(session)).toBe(false)
  expect(readdirSync(dir)).toEqual([])
  expect(await store.load()).toEqual(session)
  expect(await createSessionStore(file).load()).toBeNull()
  await store.clear()
  await store.clear()
  expect(await store.load()).toBeNull()
})

test.skipIf(process.platform !== 'linux')('basic_text cannot persist even if encryption reports available', async () => {
  const store = createSessionStore(file, { ...crypto, getSelectedStorageBackend: () => 'basic_text' })
  expect(await store.save(session)).toBe(false)
  expect(await store.load()).toEqual(session)
  expect(readdirSync(dir)).toEqual([])
})

test('legacy plaintext sessions are discarded without restoration', async () => {
  writeFileSync(file, JSON.stringify({ version: 1, encrypted: false, payload: session }))
  expect(await createSessionStore(file, crypto).load()).toBeNull()
  expect(readdirSync(dir)).toEqual([])
})

test('failed encryption keeps the latest session in memory without overwriting ciphertext', async () => {
  await createSessionStore(file, crypto).save(session)
  const store = createSessionStore(file, { ...crypto, async encryptStringAsync() { throw Error('locked') } })
  await expect(store.save({ ...session, refreshToken: 'new' })).rejects.toThrow()
  expect(await store.load()).toEqual({ ...session, refreshToken: 'new' })
  expect(await createSessionStore(file, crypto).load()).toEqual(session)
})

test('failed removal never reloads stale disk credentials in the same process', async () => {
  const store = createSessionStore(file, crypto)
  mkdirSync(file)
  await expect(store.clear()).rejects.toThrow()
  rmSync(file, { recursive: true })
  await createSessionStore(file, crypto).save(session)
  expect(await store.load()).toBeNull()
})

test('corrupt envelopes report a generic error without disclosing their contents', async () => {
  const store = createSessionStore(file, crypto)
  for (const raw of ['{', 'null', JSON.stringify({ version: 2, encrypted: false, payload: session }),
    JSON.stringify({ version: 1, encrypted: 'false', payload: session }),
    JSON.stringify({ version: 1, encrypted: true, payload: '???' })]) {
    writeFileSync(file, raw)
    await expect(store.load()).rejects.toThrow('Could not read desktop session')
  }
})

test('rejects invalid URLs and malformed sessions on save and load', async () => {
  const store = createSessionStore(file)
  for (const patch of [
    ...['', 'ftp://example.org', 'file:///tmp', 'javascript:alert(1)', 'https://', 'http://bad host']
      .map(serverUrl => ({ serverUrl })),
    { refreshToken: ' ' }, { sessionId: '' }, { userId: 42 }, { extra: true },
  ]) {
    const invalid = { ...session, ...patch } as DesktopStoredSession
    await expect(store.save(invalid)).rejects.toThrow()
    writeFileSync(file, JSON.stringify({ version: 1, encrypted: false, payload: invalid }))
    expect(await store.load()).toBeNull()
  }
})

const rotating: SafeStorageLike = {
  ...crypto,
  async decryptStringAsync(bytes) {
    return { result: bytes.toString(), shouldReEncrypt: true }
  },
}

function seedLegacySession() {
  writeFileSync(file, JSON.stringify({
    version: 1, encrypted: true, payload: Buffer.from(JSON.stringify(session)).toString('base64'),
  }))
}

test('rotates legacy ciphertext on load and preserves private permissions', async () => {
  seedLegacySession()
  expect(await createSessionStore(file, rotating).load()).toEqual(session)
  expect(await createSessionStore(file, crypto).load()).toEqual(session)
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
})

test('failed rotation returns the session and retains the original ciphertext', async () => {
  seedLegacySession()
  const original = readFileSync(file, 'utf8')
  const store = createSessionStore(file, {
    ...rotating, async encryptStringAsync() { throw Error('locked') },
  })
  expect(await store.load()).toEqual(session)
  expect(readFileSync(file, 'utf8')).toBe(original)
})

test('availability errors do not downgrade encrypted data to plaintext', async () => {
  await createSessionStore(file, crypto).save(session)
  const store = createSessionStore(file, {
    ...crypto, async isAsyncEncryptionAvailable() { throw Error('unavailable') },
  })
  await expect(store.save(session)).rejects.toThrow('unavailable')
  expect(await store.load()).toEqual(session)
  expect(await createSessionStore(file, crypto).load()).toEqual(session)
})

function pauseFirstEncryption(storage: SafeStorageLike) {
  let start!: () => void
  let resume!: () => void
  const started = new Promise<void>(resolve => { start = resolve })
  const gate = new Promise<void>(resolve => { resume = resolve })
  let first = true
  const store = createSessionStore(file, {
    ...storage,
    async encryptStringAsync(value) {
      if (first) {
        first = false
        start()
        await gate
      }
      return storage.encryptStringAsync(value)
    },
  })
  return { store, started, resume }
}

for (const operation of ['save', 'rotation']) {
  for (const action of ['logout', 'overwrite']) {
    test(`pending ${operation} cannot undo ${action}`, async () => {
      seedLegacySession()
      const { store, started, resume } = pauseFirstEncryption(rotating)
      const pending = operation === 'save' ? store.save(session) : store.load()
      await started
      const newer = { ...session, refreshToken: 'new' }
      if (action === 'logout') await store.clear()
      else await store.save(newer)
      resume()
      const result = await pending
      if (operation === 'rotation') expect(result).toBeNull()
      expect(await createSessionStore(file, crypto).load()).toEqual(action === 'logout' ? null : newer)
    })
  }
}

test('load observes the latest session even during encryption', async () => {
  const { store, started, resume } = pauseFirstEncryption(crypto)
  const saving = store.save(session)
  await started
  expect(await store.load()).toEqual(session)
  resume()
  await saving
  expect(await store.load()).toEqual(session)
})

const bus = 'unix:path=/run/user/1000/bus'
const secrets = 'org.freedesktop.secrets'
const kwallet6 = 'org.kde.kwalletd6'
const kwallet5 = 'org.kde.kwalletd5'
const busListing = (names: string[]) =>
  `method return time=1700000000.123456 sender=org.freedesktop.DBus -> destination=:1.2 serial=4 reply_serial=2\n`
  + `   array [\n${names.map(name => `      string "${name}"`).join('\n')}\n   ]\n`

function probe(env: NodeJS.ProcessEnv, reply: string | ((file: string) => string), hasSessionBus = () => false) {
  const calls: string[] = []
  const store = resolveLinuxPasswordStore({
    env, hasSessionBus,
    runCommand(file, args) {
      calls.push([file, ...args].join(' '))
      return typeof reply === 'function' ? reply(file) : reply
    },
  })
  return { store, calls }
}

test('Chromium whitelisted desktops are left alone without querying D-Bus', () => {
  for (const env of [
    { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME', DBUS_SESSION_BUS_ADDRESS: bus },
    { XDG_CURRENT_DESKTOP: 'KDE', DBUS_SESSION_BUS_ADDRESS: bus },
    { XDG_CURRENT_DESKTOP: '  ', DESKTOP_SESSION: 'plasma', DBUS_SESSION_BUS_ADDRESS: bus },
    { DESKTOP_SESSION: 'gnome-wayland' },
  ]) {
    const { store, calls } = probe(env, busListing([secrets]), () => true)
    expect(store).toBeNull()
    expect(calls).toEqual([])
  }
})

test('other desktops prefer libsecret, then kwallet6, then kwallet5', () => {
  for (const desktop of ['niri', 'Hyprland', '']) {
    for (const [names, expected] of [
      [[secrets, kwallet6, kwallet5], 'gnome-libsecret'],
      [[kwallet6, kwallet5], 'kwallet6'],
      [[kwallet5], 'kwallet5'],
      [['org.freedesktop.secrets.extra', 'org.kde.kwalletd5.extra'], null],
      [['org.freedesktop.secrets.extra', kwallet5], 'kwallet5'],
      [['org.freedesktop.DBus', 'org.kde.KWallet5'], null],
    ] as const) {
      const { store } = probe({ XDG_CURRENT_DESKTOP: desktop, DBUS_SESSION_BUS_ADDRESS: bus }, busListing([...names]))
      expect(store).toBe(expected)
    }
  }
})

test('without a session bus no external command runs', () => {
  const { store, calls } = probe({ XDG_CURRENT_DESKTOP: 'niri' }, busListing([secrets]))
  expect(store).toBeNull()
  expect(calls).toEqual([])
  expect(probe({ XDG_CURRENT_DESKTOP: 'niri' }, busListing([secrets]), () => true).store).toBe('gnome-libsecret')
})

test('falls back from dbus-send to gdbus to busctl only when the previous one is missing', () => {
  const missing = (file: string) => { throw Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' }) }
  const listing = busListing([kwallet6])
  expect(probe({ DBUS_SESSION_BUS_ADDRESS: bus }, listing)).toMatchObject({ store: 'kwallet6', calls: [
    'dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply=literal /org/freedesktop/DBus org.freedesktop.DBus.ListNames',
  ] })
  expect(probe({ DBUS_SESSION_BUS_ADDRESS: bus }, file => file === 'dbus-send' ? missing(file) : listing))
    .toMatchObject({ store: 'kwallet6', calls: [
      'dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply=literal /org/freedesktop/DBus org.freedesktop.DBus.ListNames',
      'gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames',
    ] })
  expect(probe({ DBUS_SESSION_BUS_ADDRESS: bus }, file => file === 'busctl' ? listing : missing(file)))
    .toMatchObject({ store: 'kwallet6', calls: [
      'dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply=literal /org/freedesktop/DBus org.freedesktop.DBus.ListNames',
      'gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames',
      'busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus ListNames',
    ] })
  expect(probe({ DBUS_SESSION_BUS_ADDRESS: bus }, missing)).toMatchObject({ store: null, calls: [
    'dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply=literal /org/freedesktop/DBus org.freedesktop.DBus.ListNames',
    'gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames',
    'busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus ListNames',
  ] })
  for (const code of ['ETIMEDOUT', 1, undefined]) {
    const { store, calls } = probe({ DBUS_SESSION_BUS_ADDRESS: bus }, file => {
      throw Object.assign(new Error('failed'), { code })
    })
    expect(store).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toStartWith('dbus-send ')
  }
})
