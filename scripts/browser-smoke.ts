import { readdir, readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'

const backendUrl = process.env.SMOKE_BACKEND_URL!
const mode = process.env.SMOKE_MODE ?? 'same-origin'
const webUrl = (process.env.SMOKE_WEB_URL ?? backendUrl).replace(/\/+$/, '')
const distDir = resolve(process.env.SMOKE_DIST_DIR ?? '')
const pagePort = Number(process.env.SMOKE_PAGE_PORT ?? '0')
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
let browser: Browser | null = null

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

async function waitUntil(label: string, predicate: () => boolean, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await Bun.sleep(75)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function ensureServerConnected(page: Page): Promise<void> {
  const connected = page.locator(`[data-server-url=${JSON.stringify(backendUrl)}]`)
  const anyConnected = page.locator('[data-server-url]')
  const input = page.locator('#auth-server-url')

  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('[data-server-url]')) ||
      (Boolean(document.querySelector('#auth-server-url')) &&
        [...document.querySelectorAll('button')].some(
          (el) =>
            (el.textContent?.trim() === '连接' || el.textContent?.trim() === '切换') &&
            !el.hasAttribute('disabled'),
        )),
    undefined,
    { timeout: 20000 },
  )

  if ((await connected.count()) > 0) return

  if ((await anyConnected.count()) > 0) {
    await page.getByRole('button', { name: '更换', exact: true }).click()
    await input.waitFor({ state: 'visible', timeout: 20000 })
  }

  await input.fill(backendUrl)
  const connectButton = page.getByRole('button', { name: /^(连接|切换)$/ })
  await connectButton.click()
  await connected.waitFor({ state: 'visible', timeout: 20000 })
}

async function main(): Promise<void> {
  const executablePath = process.env.CHROME_BIN || undefined
  browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--disable-background-networking', '--disable-gpu', '--mute-audio'],
  })

  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)

  const sseRequestIds = new Set<string>()
  let sseDataReceived = false
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  cdp.on('Network.responseReceived', (event) => {
    const response = event.response
    if (
      typeof response?.url === 'string' &&
      response.url.split('?')[0]!.endsWith('/api/v1/libraries/scans/events') &&
      response.status === 200 &&
      String(response.mimeType ?? '').toLowerCase() === 'text/event-stream'
    ) {
      sseRequestIds.add(String(event.requestId))
    }
  })
  cdp.on('Network.dataReceived', (event) => {
    if (sseRequestIds.has(String(event.requestId)) && Number(event.dataLength ?? 0) > 0) {
      sseDataReceived = true
    }
  })

  const username = `browser_${crypto.randomUUID().slice(0, 8)}`
  const password = `Browser-${crypto.randomUUID()}`

  await page.goto(`${webUrl}/register`)
  await page.locator('#register-username').waitFor({ state: 'visible' })
  await page.locator('[data-shape]').first().waitFor({ state: 'attached' })
  await ensureServerConnected(page)
  console.log('[browser-smoke] server connected')

  await page.locator('#register-username').fill(username)
  await page.locator('#register-password').fill(password)
  await page.locator('#register-confirm-password').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/dashboard')
  await page.getByText('概览').first().waitFor({ state: 'visible' })
  console.log('[browser-smoke] admin registered')

  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    page.evaluate(() => {
      window.open('/dashboard')
    }),
  ])
  await popup.waitForURL('**/login*')
  await popup.locator('#login-username').waitFor({ state: 'visible' })
  await popup.close()
  await page.bringToFront()
  console.log('[browser-smoke] new window did not consume the original session')

  await page.reload()
  await page.waitForURL('**/dashboard')
  await page.getByText(`@${username}`).first().waitFor({ state: 'visible' })
  console.log('[browser-smoke] session restored after refresh')

  await page.locator('[data-sidebar="footer"] [aria-haspopup="menu"]').click()
  await page.getByRole('menuitem', { name: '退出登录', exact: true }).click()
  await page.waitForURL('**/login*')
  await page.locator('#login-username').waitFor({ state: 'visible' })

  await page.reload()
  await page.waitForURL('**/login*')
  await page.locator('#login-username').waitFor({ state: 'visible' })
  await page.locator('[data-shape]').first().waitFor({ state: 'attached' })
  await ensureServerConnected(page)
  await page.locator('#login-username').fill(username)
  await page.locator('#login-password').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/dashboard')
  await page.getByText('概览').first().waitFor({ state: 'visible' })
  console.log('[browser-smoke] logout survived reload; explicit re-login verified')

  sseRequestIds.clear()
  sseDataReceived = false
  await page.locator('a[href="/libraries"]').first().click()
  await page.waitForURL('**/libraries*')
  await page.getByText('曲库目录').first().waitFor({ state: 'visible' })
  await waitUntil('scan event stream data', () => sseRequestIds.size > 0 && sseDataReceived)
  console.log('[browser-smoke] scan stream connected')

  await page.getByRole('button', { name: '扫描', exact: true }).click()
  await page.waitForFunction(
    () =>
      document.body.innerText.includes('扫描完成') || document.body.innerText.includes('扫描失败'),
    undefined,
    { timeout: 40000 },
  )
  if (await page.evaluate(() => document.body.innerText.includes('扫描失败'))) {
    throw new Error('Library scan failed')
  }
  console.log('[browser-smoke] scan completed')

  await page.locator('a[href="/tracks"]').first().click()
  await page.waitForURL('**/tracks*')
  await page.getByText('Browser Smoke Song').first().waitFor({ state: 'visible' })
  await page.locator('[data-slot="table-row-action"]').first().click()
  const drawer = page.locator('[data-slot="drawer-popup"]')
  await drawer.getByRole('button', { name: '编辑标签', exact: true }).waitFor({ state: 'visible' })
  await drawer.getByRole('button', { name: '编辑标签', exact: true }).click()

  const dialog = page.locator('[data-slot="dialog-popup"]')
  const titleInput = dialog.getByLabel('曲名', { exact: true })
  await titleInput.waitFor({ state: 'visible' })
  const unlock = dialog.locator('button[aria-label="解锁曲名"]')
  if ((await unlock.count()) > 0) {
    await unlock.click()
    await page.waitForFunction(() => {
      const label = [...document.querySelectorAll('label')].find(
        (el) => el.textContent?.trim() === '曲名',
      )
      const input = label?.htmlFor ? document.getElementById(label.htmlFor) : null
      return input instanceof HTMLInputElement && !input.readOnly
    })
  }
  await titleInput.fill(editedTitle)
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('标签已保存到曲库').waitFor({ state: 'visible' })
  await dialog.waitFor({ state: 'hidden' })
  console.log('[browser-smoke] metadata edited')

  await drawer.getByRole('button', { name: '写回文件', exact: true }).click()
  await dialog.getByRole('button', { name: '备份并写回', exact: true }).click()
  await page.getByText('标签已写回').waitFor({ state: 'visible', timeout: 30000 })
  await dialog.waitFor({ state: 'hidden', timeout: 10000 })

  const musicEntries = await readdir(musicDir)
  const backup = musicEntries.find((name) => name.startsWith('.miusk-') && name.endsWith('.bak'))
  if (!backup) throw new Error('Writeback backup file was not created')
  const wavBytes = await readFile(join(musicDir, 'browser-smoke.wav'))
  if (!wavBytes.includes(Buffer.from(editedTitle))) {
    throw new Error('Edited title was not written back to the temporary WAV')
  }
  console.log('[browser-smoke] writeback verified')

  const historyRecorded = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().split('?')[0]!.endsWith('/api/v1/plays/history') &&
      response.status() === 200,
    { timeout: 20000 },
  )
  await drawer.getByRole('button', { name: '播放', exact: true }).click()
  await page.waitForFunction(
    () => {
      const audio = document.querySelector('audio')
      return (
        Boolean(audio) &&
        audio!.src.includes('/api/v1/playback/') &&
        audio!.readyState >= 1 &&
        Number.isFinite(audio!.duration) &&
        audio!.duration > 2 &&
        !audio!.paused &&
        audio!.currentTime > 0.1
      )
    },
    undefined,
    { timeout: 20000 },
  )
  console.log('[browser-smoke] audio played')

  await historyRecorded
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden', timeout: 10000 })

  await page.locator('a[href="/reports"]').first().click()
  await page.waitForURL('**/reports*')
  await page.getByText('播放最多的曲目', { exact: true }).waitFor({ state: 'visible' })
  await page.getByText(editedTitle).first().waitFor({ state: 'visible' })
  await page.getByText('未记录', { exact: true }).first().waitFor({ state: 'visible' })
  await page.getByText('Web 播放器', { exact: true }).first().waitFor({ state: 'visible' })
  await page.getByRole('radio', { name: '周', exact: true }).click()
  await page.waitForURL('**/reports*granularity=WEEK*')
  await page.getByText(editedTitle).first().waitFor({ state: 'visible' })
  await page.getByRole('radio', { name: '年', exact: true }).click()
  await page.waitForURL('**/reports*granularity=YEAR*')
  await page.getByText('按月分布', { exact: true }).waitFor({ state: 'visible' })
  await page.getByText(editedTitle).first().waitFor({ state: 'visible' })
  console.log('[browser-smoke] listening reports verified')
}

let failed: unknown = null
try {
  if (mode === 'cross-origin') startCrossOriginServer()
  await main()
} catch (error) {
  failed = error
  const message = error instanceof Error ? error.message : 'unknown failure'
  console.error(`[browser-smoke] FAILED: ${message}`)
} finally {
  try {
    await browser?.close()
  } catch {
    // ignore
  }
  try {
    staticServer?.stop(true)
  } catch {
    // ignore
  }
}

if (failed) process.exit(1)
console.log(`[browser-smoke] PASS (${mode})`)
