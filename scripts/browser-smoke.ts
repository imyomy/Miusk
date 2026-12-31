import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join, extname, resolve, sep } from 'node:path'

const backendUrl = process.env.SMOKE_BACKEND_URL!
const mode = process.env.SMOKE_MODE ?? 'same-origin'
const webUrl = (process.env.SMOKE_WEB_URL ?? backendUrl).replace(/\/+$/, '')
const distDir = resolve(process.env.SMOKE_DIST_DIR ?? '')
const pagePort = Number(process.env.SMOKE_PAGE_PORT ?? '0')
const runDir = process.env.SMOKE_RUN_DIR!
const musicDir = process.env.SMOKE_MUSIC_DIR!

const editedTitle = 'Browser Smoke Edited'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

let staticServer: ReturnType<typeof Bun.serve> | null = null
let browser: ReturnType<typeof Bun.spawn> | null = null
const profile = join(runDir, 'profile')

function startCrossOriginServer(): void {
  if (!Number.isInteger(pagePort) || pagePort <= 0) {
    throw new Error('cross-origin smoke requires SMOKE_PAGE_PORT')
  }
  const indexFile = Bun.file(join(distDir, 'index.html'))
  staticServer = Bun.serve({
    hostname: '127.0.0.1',
    port: pagePort,
    async fetch(request) {
      if (request.method !== 'GET') return new Response('not found', { status: 404 })
      const url = new URL(request.url)
      if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
        return new Response('not found', { status: 404 })
      }
      let decoded: string
      try {
        decoded = decodeURIComponent(url.pathname)
      } catch {
        return new Response('bad request', { status: 400 })
      }
      const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
      const absolute = resolve(distDir, relative)
      if (absolute === distDir || !absolute.startsWith(distDir + sep)) {
        return new Response('not found', { status: 404 })
      }
      const file = Bun.file(absolute)
      if (await file.exists()) {
        return new Response(file, {
          headers: { 'content-type': MIME[extname(absolute)] ?? 'application/octet-stream' },
        })
      }
      if (relative.includes('.')) return new Response('not found', { status: 404 })
      return new Response(indexFile, { headers: { 'content-type': MIME['.html']! } })
    },
  })
}

let nextId = 0
const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
let ws: WebSocket | null = null
const sseRequestIds = new Set<string>()
let sseDataReceived = false

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
  return new Promise((resolvePromise, reject) => {
    if (!ws) return reject(new Error('CDP socket is closed'))
    const id = ++nextId
    pending.set(id, { resolve: resolvePromise, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate<T = unknown>(expression: string): Promise<T> {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) {
    throw new Error('page evaluation failed')
  }
  return result.result?.value as T
}

async function nextPaint(): Promise<void> {
  await evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`)
}

async function waitFor(label: string, expression: string, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await evaluate<boolean>(expression)) return
    } catch {
      // Navigation or page reload in progress.
    }
    await Bun.sleep(75)
  }
  let path = ''
  try {
    path = await evaluate<string>('location.pathname')
  } catch {
    // ignore
  }
  throw new Error(`Timed out waiting for ${label} (path=${path})`)
}

async function clickSelector(selector: string, label: string): Promise<void> {
  const clicked = await evaluate<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!(el instanceof HTMLElement) || el.hasAttribute('disabled')) return false
    el.click()
    return true
  })()`)
  if (!clicked) throw new Error(`Missing or disabled control: ${label}`)
}

async function waitUntil(label: string, predicate: () => boolean, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await Bun.sleep(75)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function clickButtonText(text: string, scope = 'document'): Promise<void> {
  const clicked = await evaluate<boolean>(`(() => {
    const root = ${scope === 'document' ? 'document' : `document.querySelector(${JSON.stringify(scope)})`}
    if (!root) return false
    const button = [...root.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === ${JSON.stringify(text)} && !el.hasAttribute('disabled'),
    )
    if (!button) return false
    button.click()
    return true
  })()`)
  if (!clicked) throw new Error(`Missing or disabled button: ${text}`)
}

async function setInput(selector: string, value: string): Promise<void> {
  const focused = await evaluate<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false
    el.focus()
    el.select()
    return document.activeElement === el
  })()`)
  if (!focused) throw new Error('Missing or unfocusable input field')
  for (const char of value) {
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: char,
      text: char,
      unmodifiedText: char,
    })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: char })
  }
  await waitFor(
    'input value',
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value === ${JSON.stringify(value)}
        : false
    })()`,
  )
}

async function setLabeledInput(label: string, value: string): Promise<void> {
  const updated = await evaluate<boolean>(`(() => {
    const label = [...document.querySelectorAll('label')].find(
      (el) => el.textContent?.trim() === ${JSON.stringify(label)},
    )
    if (!label) return false
    const el = label.htmlFor ? document.getElementById(label.htmlFor) : null
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false
    const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    setter?.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
  if (!updated) throw new Error('Missing labeled input field')
}

async function realClickSelector(selector: string, label: string): Promise<void> {
  const point = await evaluate<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!(el instanceof HTMLElement) || el.hasAttribute('disabled')) return null
    el.scrollIntoView({ block: 'center' })
    const rect = el.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })()`)
  if (!point) throw new Error(`Missing or disabled control: ${label}`)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 })
}

async function realClickButtonText(text: string, scope: string): Promise<void> {
  const point = await evaluate<{ x: number; y: number } | null>(`(() => {
    const root = document.querySelector(${JSON.stringify(scope)})
    if (!root) return null
    const button = [...root.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === ${JSON.stringify(text)} && !el.hasAttribute('disabled'),
    )
    if (!button) return null
    button.scrollIntoView({ block: 'center' })
    const rect = button.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })()`)
  if (!point) throw new Error(`Missing playable button: ${text}`)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 })
}

async function main() {
  const portFile = join(profile, 'DevToolsActivePort')
  let devtoolsPort = 0
  for (let i = 0; i < 150 && devtoolsPort <= 0; i++) {
    try {
      const text = await Bun.file(portFile).text()
      devtoolsPort = Number(text.split('\n')[0])
    } catch {
      await Bun.sleep(100)
    }
  }
  if (!(devtoolsPort > 0)) throw new Error('Browser DevTools port was not created')

  let target: { webSocketDebuggerUrl: string } | undefined
  for (let i = 0; i < 100 && !target; i++) {
    const list = (await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json()) as Array<{
      type: string
      webSocketDebuggerUrl: string
    }>
    target = list.find((item) => item.type === 'page')
    if (!target) await Bun.sleep(50)
  }
  if (!target) throw new Error('No browser page target found')

  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise<void>((resolvePromise, reject) => {
    ws!.addEventListener('open', () => resolvePromise(), { once: true })
    ws!.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true })
  })
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number
      method?: string
      params?: any
      result?: any
      error?: any
    }
    if (message.method === 'Network.responseReceived') {
      const response = message.params?.response
      if (
        typeof response?.url === 'string' &&
        response.url.split('?')[0].endsWith('/api/v1/libraries/scans/events') &&
        response.status === 200 &&
        String(response.mimeType ?? '').toLowerCase() === 'text/event-stream'
      ) {
        sseRequestIds.add(String(message.params.requestId))
      }
    } else if (message.method === 'Network.dataReceived') {
      if (
        sseRequestIds.has(String(message.params?.requestId)) &&
        Number(message.params?.dataLength ?? 0) > 0
      ) {
        sseDataReceived = true
      }
    }
    if (message.id === undefined) return
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error) request.reject(new Error('CDP command failed'))
    else request.resolve(message.result)
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Page.bringToFront')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  })

  const username = `browser_${crypto.randomUUID().slice(0, 8)}`
  const password = `Browser-${crypto.randomUUID()}`

  const serverSelector = JSON.stringify(`[data-server-url=${JSON.stringify(backendUrl)}]`)
  async function ensureServerConnected() {
    await waitFor(
      'server selection ready',
      `!!document.querySelector('[data-server-url]') ||
        (!!document.querySelector('#auth-server-url') &&
          [...document.querySelectorAll('button')].some(
            (el) => (el.textContent?.trim() === '连接' || el.textContent?.trim() === '切换') && !el.hasAttribute('disabled'),
          ))`,
    )
    if (await evaluate<boolean>(`!!document.querySelector(${serverSelector})`)) {
      return
    }
    if (await evaluate<boolean>(`!!document.querySelector('[data-server-url]')`)) {
      await clickButtonText('更换')
      await waitFor('server address field', `!!document.querySelector('#auth-server-url')`)
    }
    await setInput('#auth-server-url', backendUrl)
    await nextPaint()
    await waitFor(
      'server connect button',
      `[...document.querySelectorAll('button')].some(
        (el) => (el.textContent?.trim() === '连接' || el.textContent?.trim() === '切换') && !el.hasAttribute('disabled'),
      )`,
    )
    const connected = await evaluate<boolean>(`(() => {
      const button = [...document.querySelectorAll('button')].find(
        (el) => (el.textContent?.trim() === '连接' || el.textContent?.trim() === '切换') && !el.hasAttribute('disabled'),
      )
      if (!button) return false
      button.click()
      return true
    })()`)
    if (!connected) throw new Error('Could not select server address')
    await waitFor('connected server', `!!document.querySelector(${serverSelector})`)
  }

  await send('Page.navigate', { url: `${webUrl}/register` })
  await waitFor('register page', `location.pathname === '/register' && !!document.querySelector('#register-username')`)
  await waitFor(
    'register page settled',
    `document.readyState === 'complete' && !!document.querySelector('[data-shape]')`,
  )
  await ensureServerConnected()
  console.log('[browser-smoke] server connected')

  await setInput('#register-username', username)
  await setInput('#register-password', password)
  await setInput('#register-confirm-password', password)
  await nextPaint()
  await waitFor(
    'enabled register submit',
    `(() => { const b = document.querySelector('form button[type=submit]'); return b instanceof HTMLButtonElement && !b.disabled })()`,
  )
  await realClickSelector('form button[type=submit]', 'register submit')
  await waitFor('dashboard after registration', `location.pathname === '/dashboard' && document.body.innerText.includes('概览')`)
  console.log('[browser-smoke] admin registered')

  await evaluate(`window.miuskChild = window.open('/dashboard'); true`)
  await waitFor('new window requires its own login',
    `window.miuskChild?.location.pathname === '/login' && !!window.miuskChild.document.querySelector('#login-username')`)
  await evaluate(`window.miuskChild.close(); true`)
  await send('Page.bringToFront')
  console.log('[browser-smoke] new window did not consume the original session')

  const registeredAt = await evaluate<number>('performance.timeOrigin')
  await send('Page.reload')
  await waitFor(
    'restored dashboard after refresh',
    `performance.timeOrigin !== ${registeredAt} && location.pathname === '/dashboard' && document.body.innerText.includes(${JSON.stringify(`@${username}`)})`,
  )
  console.log('[browser-smoke] session restored after refresh')

  await realClickSelector('[data-sidebar="footer"] [aria-haspopup="menu"]', 'account menu')
  await waitFor('logout menu', `!![...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.trim() === '退出登录')`)
  await evaluate(`([...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.trim() === '退出登录')).click()`)
  await waitFor('logout', `location.pathname === '/login' && !!document.querySelector('#login-username')`)

  const loggedOutAt = await evaluate<number>('performance.timeOrigin')
  await send('Page.reload', { ignoreCache: true })
  await waitFor(
    'still logged out after refresh',
    `performance.timeOrigin !== ${loggedOutAt} && location.pathname === '/login' && !!document.querySelector('#login-username')`,
  )
  await waitFor(
    'login page settled',
    `document.readyState === 'complete' && !!document.querySelector('[data-shape]')`,
  )
  await ensureServerConnected()
  await setInput('#login-username', username)
  await setInput('#login-password', password)
  await nextPaint()
  await waitFor(
    'enabled login submit',
    `(() => { const b = document.querySelector('form button[type=submit]'); return b instanceof HTMLButtonElement && !b.disabled })()`,
  )
  await realClickSelector('form button[type=submit]', 'login submit')
  await waitFor('dashboard after re-login', `location.pathname === '/dashboard' && document.body.innerText.includes('概览')`)
  console.log('[browser-smoke] logout survived reload; explicit re-login verified')

  sseRequestIds.clear()
  sseDataReceived = false
  await clickSelector('a[href="/libraries"]', 'libraries navigation')
  await waitFor('libraries page', `location.pathname === '/libraries' && document.body.innerText.includes('曲库目录')`)
  await waitUntil('scan event stream data', () => sseRequestIds.size > 0 && sseDataReceived)
  console.log('[browser-smoke] scan stream connected')
  await waitFor(
    'library scan button',
    `[...document.querySelectorAll('button')].some((el) => el.textContent?.trim() === '扫描' && !el.hasAttribute('disabled'))`,
  )
  await clickButtonText('扫描')
  await waitFor(
    'scan completion toast',
    `document.body.innerText.includes('扫描完成') || document.body.innerText.includes('扫描失败')`,
    40000,
  )
  const scanFailed = await evaluate<boolean>(`document.body.innerText.includes('扫描失败')`)
  if (scanFailed) throw new Error('Library scan failed')
  console.log('[browser-smoke] scan completed')

  await clickSelector('a[href="/tracks"]', 'tracks navigation')
  await waitFor(
    'indexed track row',
    `location.pathname === '/tracks' && document.body.innerText.includes('Browser Smoke Song')`,
  )
  await clickSelector('[data-slot="table-row-action"]', 'track row action')
  await waitFor(
    'track detail drawer',
    `!!document.querySelector('[data-slot="drawer-popup"]') && document.body.innerText.includes('编辑标签')`,
  )
  await clickButtonText('编辑标签')
  await waitFor(
    'tag dialog title input',
    `(() => {
      const dialog = document.querySelector('[data-slot="dialog-popup"]')
      if (!dialog) return false
      return [...dialog.querySelectorAll('label')].some((el) => el.textContent?.trim() === '曲名')
    })()`,
  )
  const locked = await evaluate<boolean>(`!!document.querySelector('button[aria-label="解锁曲名"]')`)
  if (locked) {
    await clickSelector('button[aria-label="解锁曲名"]', 'unlock title')
    await waitFor(
      'title input unlocked',
      `(() => {
        const label = [...document.querySelectorAll('label')].find((el) => el.textContent?.trim() === '曲名')
        const input = label?.htmlFor ? document.getElementById(label.htmlFor) : null
        return input instanceof HTMLInputElement && !input.readOnly
      })()`,
    )
  }
  await setLabeledInput('曲名', editedTitle)
  await waitFor(
    'enabled tag save',
    `(() => {
      const dialog = document.querySelector('[data-slot="dialog-popup"]')
      const button = dialog ? [...dialog.querySelectorAll('button')].find((el) => el.textContent?.trim() === '保存') : null
      return button instanceof HTMLButtonElement && !button.disabled
    })()`,
  )
  await clickButtonText('保存', '[data-slot="dialog-popup"]')
  await waitFor('tag saved toast', `document.body.innerText.includes('标签已保存到曲库')`)
  await waitFor('tag dialog closed', `!document.querySelector('[data-slot="dialog-popup"]')`)
  console.log('[browser-smoke] metadata edited')

  await waitFor(
    'writeback button',
    `!!document.querySelector('[data-slot="drawer-popup"]') && document.body.innerText.includes('写回文件')`,
  )
  await clickButtonText('写回文件')
  await waitFor(
    'writeback submit enabled',
    `(() => {
      const dialog = document.querySelector('[data-slot="dialog-popup"]')
      const button = dialog ? [...dialog.querySelectorAll('button')].find((el) => el.textContent?.trim() === '备份并写回') : null
      return button instanceof HTMLButtonElement && !button.disabled
    })()`,
  )
  await clickButtonText('备份并写回', '[data-slot="dialog-popup"]')
  await waitFor('writeback success toast', `document.body.innerText.includes('标签已写回')`, 30000)
  await waitFor('writeback dialog closed', `!document.querySelector('[data-slot="dialog-popup"]')`, 10000)

  const musicEntries = await readdir(musicDir)
  const backup = musicEntries.find((name) => name.startsWith('.miusk-') && name.endsWith('.bak'))
  if (!backup) throw new Error('Writeback backup file was not created')
  const wavBytes = await readFile(join(musicDir, 'browser-smoke.wav'))
  if (!wavBytes.includes(Buffer.from(editedTitle))) {
    throw new Error('Edited title was not written back to the temporary WAV')
  }
  console.log('[browser-smoke] writeback verified')

  await waitFor(
    'drawer playback button',
    `!!document.querySelector('[data-slot="drawer-popup"]') && document.body.innerText.includes('播放')`,
  )
  await realClickButtonText('播放', '[data-slot="drawer-popup"]')
  await waitFor(
    'audio playback',
    `(() => {
      const audio = document.querySelector('audio')
      return Boolean(audio) &&
        audio.src.includes('/api/v1/playback/') &&
        audio.readyState >= 1 &&
        Number.isFinite(audio.duration) &&
        audio.duration > 2 &&
        !audio.paused &&
        audio.currentTime > 0.1
    })()`,
    20000,
  )
  console.log('[browser-smoke] audio played')
}

let failed: unknown = null
try {
  if (mode === 'cross-origin') startCrossOriginServer()
  const chrome =
    process.env.CHROME_BIN ??
    ['chromium-browser', 'chromium', 'google-chrome'].map((name) => Bun.which(name)).find(Boolean)
  if (!chrome) throw new Error('No Chromium/Chrome executable found; set CHROME_BIN')
  await mkdir(profile, { recursive: true })
  browser = Bun.spawn(
    [
      chrome,
      '--headless=new',
      '--disable-background-networking',
      '--disable-gpu',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  )
  await main()
} catch (error) {
  failed = error
  const message = error instanceof Error ? error.message : 'unknown failure'
  console.error(`[browser-smoke] FAILED: ${message}`)
} finally {
  if (browser) {
    try {
      browser.kill()
    } catch {
      // ignore
    }
    try {
      await browser.exited
    } catch {
      // ignore
    }
  }
  try {
    staticServer?.stop(true)
  } catch {
    // ignore
  }
  try {
    ws?.close()
  } catch {
    // ignore
  }
}

if (failed) process.exit(1)
console.log(`[browser-smoke] PASS (${mode})`)
