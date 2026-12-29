import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

const direct = `http://${process.argv[2]}:3000`
const proxy = 'http://127.0.0.1:3000'
const credentials = { username: 'smoke', password: crypto.randomUUID() }
async function api(path, token, body) {
  const response = await fetch(`http://miusk:8080/api/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  assert(response.ok, `${path}: ${response.status}`)
  return response.json()
}

const initial = await fetch(direct, { redirect: 'manual' })
assert.equal(initial.headers.get('location'), '/register')
assert.equal((await api('auth/register', null, credentials)).user.role, 'ADMIN')
const { accessToken } = await api('auth/login', null, credentials)
const { libraries } = await api('libraries', accessToken)
await api(`libraries/${libraries[0].id}/scan`, accessToken, { scanType: 'FULL' })
let track
for (let i = 0; i < 60 && !track; i++) {
  await sleep(500)
  track = (await api('tracks', accessToken)).items[0]
}
assert(track, 'Sample WAV was not indexed')

for (const origin of [direct, proxy]) {
  const { refreshToken } = await api('auth/login', null, credentials)
  const audio = await fetch(`${origin}/api/tracks/${track.id}/stream`, {
    headers: {
      Range: 'bytes=0-3',
      Cookie: `miusk_refresh_token=${refreshToken}`,
      'X-Forwarded-For': '192.0.2.1, 192.0.2.2',
      'X-Forwarded-Proto': 'https',
    },
    signal: AbortSignal.timeout(10000),
  })
  assert.equal(audio.status, 206)
  assert.match(audio.headers.get('content-range'), /^bytes 0-3\//)
  assert.equal(await audio.text(), 'RIFF')
  const cookies = audio.headers.getSetCookie()
  assert.equal(cookies.length, 2)
  for (const cookie of cookies) {
    assert.match(cookie, /; HttpOnly/i)
    assert.equal(/; Secure/i.test(cookie), origin === proxy)
  }
  const token = cookies.find(c => c.startsWith('miusk_token=')).split(';')[0].split('=')[1]
  const rotated = cookies.find(c => c.startsWith('miusk_refresh_token=')).split(';')[0].split('=')[1]
  assert(rotated && rotated !== refreshToken)
  const { sessions } = await api('auth/sessions', token)
  assert.equal(sessions.find(s => s.isCurrent).ipAddress, origin === proxy ? '192.0.2.2' : process.argv[2])
}

const events = await fetch(`${direct}/api/scans/events`, {
  headers: { Cookie: `miusk_token=${accessToken}` },
  signal: AbortSignal.timeout(10000),
})
assert.equal(events.status, 200)
assert.match(events.headers.get('content-type'), /^text\/event-stream/)
const reader = events.body.pipeThrough(new TextDecoderStream()).getReader()
let data = ''
while (!data.includes('snapshot')) {
  const chunk = await reader.read()
  assert(!chunk.done, 'SSE ended before initial snapshot')
  data += chunk.value
}
await reader.cancel()
console.log('Release smoke passed: initialization, auth, cookies, IP, scan, Range, SSE')
