import assert from 'node:assert/strict'
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

const base = process.argv[2]
assert(base, 'release smoke requires a Web origin argument')
const timeout = (ms = 15000) => AbortSignal.timeout(ms)

async function request(path, { method = 'GET', token, body, headers = {}, timeoutMs = 15000 } = {}) {
  return await fetch(`${base}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  })
}

async function api(path, options = {}) {
  const response = await request(`/api/v1/${path}`, options)
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`${path}: ${response.status} ${detail}`)
  }
  return await response.json()
}

function rawRequest(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method: 'GET', headers }, (res) => {
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }))
    })
    req.on('error', reject)
    req.end()
  })
}

// Static SPA, deep links, precompressed index, health and API probe.
const index = await fetch(`${base}/`, { signal: timeout() })
assert.equal(index.status, 200)
assert.match(index.headers.get('content-type') ?? '', /^text\/html/)
const html = await index.text()
assert(html.includes('<div id="root"'), 'index.html missing SPA root')
const assetPath = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
assert(assetPath, 'index.html did not reference a built JS asset')
const asset = await fetch(`${base}${assetPath}`, { signal: timeout() })
assert.equal(asset.status, 200)
assert.match(asset.headers.get('content-type') ?? '', /javascript/)
assert.match(asset.headers.get('cache-control') ?? '', /immutable/)
const compressedAsset = await rawRequest(assetPath, { 'Accept-Encoding': 'br' })
assert.equal(compressedAsset.headers['content-encoding'], 'br')
for (const deepLink of ['/register', '/tracks', '/albums/deep-link']) {
  const response = await fetch(`${base}${deepLink}`, { redirect: 'manual', signal: timeout() })
  assert.equal(response.status, 200, `${deepLink}: ${response.status}`)
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/)
  assert((await response.text()).includes('<div id="root"'))
}
const health = await fetch(`${base}/healthz`, { signal: timeout() })
assert.equal(health.status, 200)
assert.equal(health.headers.get('cache-control'), 'no-store')
const healthBody = await health.json()
assert.equal(healthBody.status, 'UP')
assert.equal(healthBody.service, 'miusk-web')
assert.equal(typeof healthBody.version, 'string')
const info = await (await fetch(`${base}/api/info`, { signal: timeout() })).json()
assert.equal(info.service, 'miusk')
assert(info.nativeApi.supportedMajorVersions.includes(1))

// Registration, native token refresh, Bearer requests and JSON body proxying.
const credentials = { username: 'smoke', password: crypto.randomUUID(), deviceId: crypto.randomUUID() }
const statusBefore = await (await fetch(`${base}/api/v1/auth/status`, { signal: timeout() })).json()
assert.equal(statusBefore.initialized, false)
const registerResponse = await request('/api/v1/auth/register', {
  method: 'POST',
  body: credentials,
})
assert.equal(registerResponse.status, 201)
assert.equal(registerResponse.headers.get('set-cookie'), null)
const registered = await registerResponse.json()
assert.equal(registered.user.role, 'ADMIN')

const refreshResponse = await request('/api/v1/auth/refresh', {
  method: 'POST',
  body: { refreshToken: registered.refreshToken },
})
assert.equal(refreshResponse.status, 200)
const refreshed = await refreshResponse.json()
assert(refreshed.accessToken !== registered.accessToken, 'access token did not rotate')
assert(refreshed.refreshToken !== registered.refreshToken, 'refresh token did not rotate')
assert.equal(refreshed.sessionId, registered.sessionId)
let token = refreshed.accessToken
let refreshToken = refreshed.refreshToken
const me = await api('auth/me', { token })
assert.equal(me.id, registered.user.id)
const patched = await api('auth/me', { token, method: 'PATCH', body: { displayName: 'Smoke Admin' } })
assert.equal(patched.displayName, 'Smoke Admin')

// Direct host requests are untrusted by Caddy: spoofed forwarding headers must be ignored.
const sessions = await api('auth/sessions', { token })
const currentSession = sessions.sessions.find((session) => session.isCurrent)
assert(currentSession?.ipAddress, 'missing baseline session IP')
const baselineIp = currentSession.ipAddress
const spoofedLogin = await api('auth/login', {
  method: 'POST',
  body: { ...credentials, deviceId: crypto.randomUUID() },
  headers: {
    'X-Forwarded-For': '192.0.2.1, 192.0.2.2',
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-Host': 'spoof.example',
  },
})
const spoofedSessions = await api('auth/sessions', { token: spoofedLogin.accessToken })
const spoofedCurrent = spoofedSessions.sessions.find((session) => session.isCurrent)
assert.equal(spoofedCurrent.ipAddress, baselineIp)
assert.doesNotMatch(spoofedCurrent.ipAddress, /^192\.0\.2\./)

// Requests from localhost inside the Web container are from the trusted proxy peer.
// Caddy uses the rightmost verified X-Forwarded-For address (strict parsing) so a
// client-supplied prefix cannot spoof the address recorded by Ktor.
const trustedPayload = JSON.stringify({
  ...credentials,
  deviceId: crypto.randomUUID(),
})
const trustedLogin = JSON.parse(execFileSync(
  'docker',
  [
    'compose', 'exec', '-T', 'miusk-web', 'curl', '-fsS',
    '-X', 'POST', 'http://127.0.0.1:3000/api/v1/auth/login',
    '-H', 'Accept: application/json',
    '-H', 'Content-Type: application/json',
    '-H', 'X-Forwarded-For: 192.0.2.1, 192.0.2.2',
    '-H', 'X-Forwarded-Proto: https',
    '-H', 'X-Forwarded-Host: music.example',
    '--data-binary', '@-',
  ],
  { encoding: 'utf8', input: trustedPayload },
))
const trustedSessions = await api('auth/sessions', { token: trustedLogin.accessToken })
const trustedCurrent = trustedSessions.sessions.find((session) => session.isCurrent)
assert.equal(trustedCurrent.ipAddress, '192.0.2.2')

// Real library scan through the same-origin proxy.
const { libraries } = await api('libraries', { token })
assert(libraries.length > 0)
await api(`libraries/${libraries[0].id}/scan`, {
  token,
  method: 'POST',
  body: { scanType: 'FULL' },
})
let track
for (let i = 0; i < 60 && !track; i++) {
  await sleep(500)
  const page = await api('tracks?limit=10&offset=0', { token })
  track = page.items[0]
}
assert(track, 'Sample WAV was not indexed')

// Playback ticket median URL: Range works, cache is private and no-store, logs never see it.
const ticketResponse = await request(`/api/v1/tracks/${track.id}/playback-ticket`, {
  method: 'POST',
  token,
})
assert.equal(ticketResponse.status, 201)
assert.equal(ticketResponse.headers.get('cache-control'), 'private, no-store')
const ticket = await ticketResponse.json()
assert(ticket.ticket)
const audio = await fetch(`${base}/api/v1/playback/${encodeURIComponent(ticket.ticket)}`, {
  headers: {
    Range: 'bytes=0-3',
    'X-Forwarded-For': '192.0.2.1, 192.0.2.2',
  },
  signal: timeout(),
})
assert.equal(audio.status, 206)
assert.match(audio.headers.get('content-range') ?? '', /^bytes 0-3\//)
assert.equal(audio.headers.get('cache-control'), 'private, no-store')
assert.equal(await audio.text(), 'RIFF')
const webLogs = execFileSync('docker', ['compose', 'logs', '--no-color', 'miusk-web'], {
  encoding: 'utf8',
})
assert(!webLogs.includes(ticket.ticket), 'playback ticket leaked into Web logs')
assert(!webLogs.includes('/api/v1/playback/'), 'playback path was access-logged by Web')
const backendLogs = execFileSync('docker', ['compose', 'logs', '--no-color', 'miusk'], {
  encoding: 'utf8',
})
assert(!backendLogs.includes(ticket.ticket), 'playback ticket leaked into backend logs')

// Authenticated SSE scan stream through Caddy (must flush immediately).
const sseAbort = new AbortController()
const sseTimer = setTimeout(() => sseAbort.abort(), 8000)
try {
  const events = await fetch(`${base}/api/v1/libraries/scans/events`, {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
    signal: sseAbort.signal,
  })
  assert.equal(events.status, 200)
  assert.match(events.headers.get('content-type') ?? '', /^text\/event-stream/)
  const reader = events.body.pipeThrough(new TextDecoderStream()).getReader()
  let data = ''
  while (!data.includes('snapshot')) {
    const chunk = await reader.read()
    assert(!chunk.done, 'SSE ended before initial snapshot')
    data += chunk.value
  }
  await reader.cancel()
} finally {
  clearTimeout(sseTimer)
  sseAbort.abort()
}

// Error passthrough and logout invalidates both access and refresh tokens.
const invalidTicket = await request('/api/v1/playback/not-a-real-ticket')
assert.equal(invalidTicket.status, 401)
assert.equal((await invalidTicket.json()).code, 'PLAYBACK_TICKET_INVALID')
const logout = await request('/api/v1/auth/logout', { method: 'POST', token })
assert.equal(logout.status, 200)
const afterLogout = await request('/api/v1/auth/me', { token })
assert.equal(afterLogout.status, 401)
assert.equal((await afterLogout.json()).code, 'UNAUTHORIZED')
const refreshAfterLogout = await request('/api/v1/auth/refresh', {
  method: 'POST',
  body: { refreshToken },
})
assert.equal(refreshAfterLogout.status, 401)
assert.equal((await refreshAfterLogout.json()).code, 'INVALID_REFRESH_TOKEN')

console.log('Release smoke passed: static assets, deep links, auth refresh, IP boundary, scan, ticket Range, SSE, logout')
