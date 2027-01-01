import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'

const backendUrl = process.env.SMOKE_BACKEND_URL!
const userDataDir = process.env.SMOKE_USER_DATA_DIR!
const desktopDir = resolve(process.env.SMOKE_DESKTOP_DIR!)
const screenshotDir = process.env.SMOKE_SCREENSHOT_DIR || ''

const electronBinary = resolve(desktopDir, 'node_modules/electron/dist/electron')
const editedTitle = 'Desktop Smoke Edited'

async function maybeScreenshot(page: Page, name: string): Promise<void> {
  if (!screenshotDir) return
  await mkdir(screenshotDir, { recursive: true })
  await page.screenshot({ path: join(screenshotDir, `${name}.png`) })
}

async function launchDesktop(): Promise<{ app: ElectronApplication; page: Page; stderrLines: string[] }> {
  const stderrLines: string[] = []
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  env.MIUSK_DESKTOP_USER_DATA_DIR = userDataDir
  env.MIUSK_DESKTOP_DISABLE_TRAY = '1'
  delete env.MIUSK_DESKTOP_DEV_URL
  delete env.MIUSK_SERVER_URL

  const app = await electron.launch({
    executablePath: electronBinary,
    args: [desktopDir, '--mute-audio', ...(process.env.SMOKE_PASSWORD_STORE
      ? ['--password-store=' + process.env.SMOKE_PASSWORD_STORE] : [])],
    env,
  })
  app.process().stderr?.on('data', (chunk: Buffer) => {
    stderrLines.push(chunk.toString('utf8'))
  })

  const page = await app.firstWindow()
  page.setDefaultTimeout(25000)
  await page.waitForLoadState('domcontentloaded')
  return { app, page, stderrLines }
}

async function connectServer(page: Page): Promise<void> {
  const input = page.locator('#auth-server-url')
  await input.waitFor({ state: 'visible' })
  // First launch must never pre-fill miusk://app
  const initialValue = await input.inputValue()
  if (initialValue.startsWith('miusk://')) {
    throw new Error(`Unexpected custom scheme prefilled in server input: ${initialValue}`)
  }
  await input.fill(backendUrl)
  await page.getByRole('button', { name: /^(连接|切换)$/ }).click()
  await page.locator(`[data-server-url=${JSON.stringify(backendUrl)}]`).waitFor({ state: 'visible' })
}

async function main(): Promise<void> {
  let instance = await launchDesktop()
  let { app, page, stderrLines } = instance

  try {
    // 1. Verify sandboxed security, custom scheme origin, and clean first-launch login state
    await page.waitForURL('**/login*')
    const envCheck = await page.evaluate(() => ({
      origin: window.location.origin,
      isSecureContext: window.isSecureContext,
      hasNodeRequire: typeof (window as unknown as Record<string, unknown>).require !== 'undefined',
      platform: window.miuskDesktop?.platform ?? null,
      appVersion: window.miuskDesktop?.appVersion ?? null,
      electronVersion: window.miuskDesktop?.electronVersion ?? null,
    }))
    if (envCheck.origin !== 'miusk://app') throw new Error(`Expected miusk://app origin, got ${envCheck.origin}`)
    if (!envCheck.isSecureContext) throw new Error('Expected miusk://app to be a secure context')
    if (envCheck.hasNodeRequire) throw new Error('Node integration must be disabled in renderer')
    if (!envCheck.platform || !envCheck.electronVersion) {
      throw new Error(`Missing desktop bridge metadata: ${JSON.stringify(envCheck)}`)
    }
    if (process.platform === 'linux') {
      await page.getByRole('button', { name: '关闭', exact: true }).waitFor({ state: 'visible' })
      await page.getByRole('button', { name: '最小化', exact: true }).waitFor({ state: 'visible' })
    }
    // Verify no bogus error alert on clean first launch
    if ((await page.locator('[role="alert"]').count()) > 0) {
      throw new Error('Unexpected alert on desktop first launch before server selection')
    }
    // Verify editable input right-click uses custom Miusk menu with icons instead of OS native menu
    const serverInput = page.locator('#auth-server-url')
    await serverInput.click()
    await serverInput.click({ button: 'right' })
    const editMenu = page.locator('[data-slot="menu-popup"]')
    await editMenu.waitFor({ state: 'visible' })
    const editItems = editMenu.locator('[data-slot="menu-item"]')
    const editItemCount = await editItems.count()
    const editIconCount = await editItems.locator('svg').count()
    if (editItemCount < 4 || editIconCount < editItemCount) {
      throw new Error(`Expected custom edit context menu items with icons, got items=${editItemCount}, icons=${editIconCount}`)
    }
    await maybeScreenshot(page, '05-edit-context-menu')
    await page.keyboard.press('Escape')
    await editMenu.waitFor({ state: 'hidden' })
    await maybeScreenshot(page, '01-login-first-launch')
    console.log('[desktop-smoke] first launch verified (miusk://app, sandboxed, frameless controls)')

    // 2. Connect to strict-CORS Ktor server and register first admin
    await connectServer(page)
    await page.getByRole('link', { name: '创建管理员', exact: true }).click()
    await page.waitForURL('**/register*')

    const username = `desktop_${crypto.randomUUID().slice(0, 8)}`
    const password = `Desktop-${crypto.randomUUID()}`
    await page.locator('#register-username').fill(username)
    await page.locator('#register-password').fill(password)
    await page.locator('#register-confirm-password').fill(password)
    await page.locator('form button[type=submit]').click()
    await page.waitForURL('**/dashboard*')
    await page.getByText('概览').first().waitFor({ state: 'visible' })
    // Exercise max-w-7xl centering even on displays narrower than the content and sidebar.
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await page.setViewportSize({ ...viewport, width: 1920 })
    const topBar = await page.locator('header.desktop-drag > div').boundingBox()
    const main = await page.locator('[data-slot="app-main"]').boundingBox()
    await page.setViewportSize(viewport)
    if (!topBar || !main || Math.abs(topBar.x - main.x) > 1) {
      throw new Error(`Dashboard alignment mismatch: TopBar=${topBar?.x}, main=${main?.x}`)
    }
    await maybeScreenshot(page, '02-dashboard-light')
    console.log('[desktop-smoke] strict-CORS connect & admin registration verified')

    // 3. Test native history Back/Forward buttons & desktop menu navigation
    await page.locator('a[href="/tracks"]').first().click()
    await page.waitForURL('**/tracks*')
    const backBtn = page.getByRole('button', { name: '后退', exact: true })
    const forwardBtn = page.getByRole('button', { name: '前进', exact: true })
    await backBtn.waitFor({ state: 'visible' })
    if (await backBtn.isDisabled()) throw new Error('Expected Back button to be enabled after navigation')
    await backBtn.click()
    await page.waitForURL('**/dashboard*')
    if (await forwardBtn.isDisabled()) throw new Error('Expected Forward button to be enabled after Back')
    await forwardBtn.click()
    await page.waitForURL('**/tracks*')
    console.log('[desktop-smoke] native history back/forward verified')

    // 4. Check actual storage and restart behavior independently.
    const persistent = await app.evaluate(async ({ safeStorage }) =>
      await safeStorage.isAsyncEncryptionAvailable()
      && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'))
    if (await page.evaluate(() => sessionStorage.getItem('miusk.api.refresh-session.v1') !== null)) {
      throw new Error('Desktop copied refresh credentials to sessionStorage')
    }
    const file = Bun.file(join(userDataDir, 'session.json'))
    if (persistent) {
      const saved = await file.json()
      if (saved.encrypted !== true || typeof saved.payload !== 'string' || !saved.payload) {
        throw new Error('Expected an encrypted desktop session')
      }
    } else {
      if (await file.exists()) throw new Error('Memory-only session was written to disk')
      await page.reload()
      await page.getByText('@' + username).first().waitFor({ state: 'visible' })
    }
    await app.close()
    const deprecationBeforeRestart = stderrLines.join('').includes('DeprecationWarning')
    if (deprecationBeforeRestart) {
      throw new Error(`Electron emitted DeprecationWarning:\n${stderrLines.join('')}`)
    }

    instance = await launchDesktop()
    ;({ app, page, stderrLines } = instance)
    if (!persistent) {
      await page.waitForURL('**/login*')
      await page.locator('#login-username').fill(username)
      await page.locator('#login-password').fill(password)
      await page.locator('form button[type=submit]').click()
    }
    await page.waitForURL('**/dashboard*')
    await page.getByText(`@${username}`).first().waitFor({ state: 'visible' })
    console.log(persistent ? '[desktop-smoke] encrypted session restored across restart'
      : '[desktop-smoke] memory-only session survived reload and expired on restart')

    // 5. Library scan (SSE over Bearer) + track edit
    await page.locator('a[href="/libraries"]').first().click()
    await page.waitForURL('**/libraries*')
    await page.getByText('曲库目录').first().waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '扫描', exact: true }).click()
    await page.waitForFunction(
      () => document.body.innerText.includes('扫描完成') || document.body.innerText.includes('扫描失败'),
      undefined,
      { timeout: 40000 },
    )
    if (await page.evaluate(() => document.body.innerText.includes('扫描失败'))) {
      const bodyText = await page.evaluate(() => document.body.innerText)
      throw new Error(`Library scan failed in Electron:\n${bodyText}`)
    }
    console.log('[desktop-smoke] SSE library scan completed')

    await page.locator('a[href="/tracks"]').first().click()
    await page.waitForURL('**/tracks*')
    await page.getByText('Desktop Smoke Song').first().waitFor({ state: 'visible' })

    // Verify track row right-click menu: compact width, icons on every item
    await page.locator('tbody [data-slot="table-row"]').first().click({ button: 'right' })
    const trackMenu = page.locator('[data-slot="context-menu-popup"]')
    await trackMenu.waitFor({ state: 'visible' })
    const trackBox = await trackMenu.boundingBox()
    const trackMenuItems = trackMenu.locator('[data-slot="context-menu-item"]')
    const trackItemCount = await trackMenuItems.count()
    const trackIconCount = await trackMenuItems.locator('svg').count()
    if (!trackBox || trackBox.width > 210 || trackItemCount < 5 || trackIconCount < trackItemCount) {
      throw new Error(`Unexpected track context menu geometry/icons: width=${trackBox?.width}, items=${trackItemCount}, icons=${trackIconCount}`)
    }
    await maybeScreenshot(page, '06-track-context-menu')
    await page.keyboard.press('Escape')
    await trackMenu.waitFor({ state: 'hidden' })

    // Verify album card right-click menu on /albums
    await page.locator('a[href="/albums"]').first().click()
    await page.waitForURL('**/albums*')
    const albumCard = page.locator('[data-album-id]').first()
    await albumCard.waitFor({ state: 'visible' })
    await albumCard.click({ button: 'right' })
    const albumMenu = page.locator('[data-slot="context-menu-popup"]')
    await albumMenu.waitFor({ state: 'visible' })
    const albumItems = albumMenu.locator('[data-slot="context-menu-item"]')
    if ((await albumItems.count()) < 3 || (await albumItems.locator('svg').count()) < (await albumItems.count())) {
      throw new Error('Expected album context menu items with icons')
    }
    await maybeScreenshot(page, '07-album-context-menu')
    await page.keyboard.press('Escape')
    await albumMenu.waitFor({ state: 'hidden' })

    await page.locator('a[href="/tracks"]').first().click()
    await page.waitForURL('**/tracks*')
    await page.getByText('Desktop Smoke Song').first().waitFor({ state: 'visible' })
    await page.locator('[data-slot="table-row-action"]').first().click()
    const drawer = page.locator('[data-slot="drawer-popup"]')
    await drawer.getByRole('button', { name: '编辑标签', exact: true }).click()
    const dialog = page.locator('[data-slot="dialog-popup"]')
    const titleInput = dialog.getByLabel('曲名', { exact: true })
    await titleInput.waitFor({ state: 'visible' })
    const unlock = dialog.locator('button[aria-label="解锁曲名"]')
    if ((await unlock.count()) > 0) await unlock.click()
    await titleInput.fill(editedTitle)
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByText('标签已保存到曲库').waitFor({ state: 'visible' })
    await dialog.waitFor({ state: 'hidden' })
    console.log('[desktop-smoke] metadata edit verified')

    // 6. Real audio playback, M-key mute shortcut, fullscreen lyrics chrome, NATIVE play source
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
    console.log('[desktop-smoke] real audio playback verified')

    // On Linux with D-Bus session bus, verify MPRIS Identity, album metadata, and cover art push
    if (process.platform === 'linux' && process.env.DBUS_SESSION_BUS_ADDRESS) {
      const pid = app.process().pid
      if (pid) {
        const service = `org.mpris.MediaPlayer2.chromium.instance${pid}`
        const deadline = Date.now() + 10_000
        let mprisOk = false
        let lastMetadata = ''
        while (Date.now() < deadline) {
          try {
            const identity = execFileSync(
              'busctl',
              ['--user', 'get-property', service, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2', 'Identity'],
              { encoding: 'utf8' },
            ).trim()
            const metadata = execFileSync(
              'busctl',
              ['--user', 'get-property', service, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player', 'Metadata'],
              { encoding: 'utf8' },
            ).trim()
            lastMetadata = `${identity} | ${metadata}`
            if (
              identity.includes('"Miusk"') &&
              metadata.includes(`"${editedTitle}"`) &&
              metadata.includes('"Desktop Smoke Album"') &&
              metadata.includes('"mpris:artUrl"') &&
              metadata.includes('file://')
            ) {
              mprisOk = true
              break
            }
          } catch {
            // Wait for Chromium MPRIS service and artwork push to settle.
          }
          await Bun.sleep(150)
        }
        if (!mprisOk) {
          throw new Error(`MPRIS identity/album/artwork verification failed: ${lastMetadata}`)
        }
        console.log('[desktop-smoke] Linux MPRIS identity (Miusk), album metadata, and cover art push verified')
      }
    }

    await historyRecorded
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden', timeout: 10000 })

    // Test M shortcut for mute toggle outside inputs
    await page.locator('[data-slot="app-main"]').focus()
    await page.keyboard.press('m')
    await page.waitForFunction(() => document.querySelector('audio')?.muted === true, undefined, { timeout: 5000 })
    await page.keyboard.press('m')
    await page.waitForFunction(() => document.querySelector('audio')?.muted === false, undefined, { timeout: 5000 })
    console.log('[desktop-smoke] M mute shortcut verified')

    // Open lyrics drawer -> fullscreen lyrics and capture screenshot
    await page.getByRole('button', { name: '歌词' }).click()
    await page.getByRole('button', { name: '全屏歌词' }).click()
    const lyrics = page.locator('.lyrics-expanded')
    const checkLyrics = async (layout: 'split' | 'gallery') => {
      await lyrics.locator(layout === 'gallery' ? 'footer' : 'header').getByRole('button', { name: '布局选项' }).waitFor()
      if (await lyrics.getByRole('button', { name: /^(最小化|最大化|还原|关闭)$/, includeHidden: true }).count()) {
        throw new Error(`Unexpected window controls in ${layout} lyrics`)
      }
      await page.keyboard.press('Control+k')
      if (await page.locator('[data-slot="command-dialog-popup"]').isVisible() || !await lyrics.isVisible()) {
        throw new Error(`Ctrl+K interrupted ${layout} lyrics`)
      }
    }
    await checkLyrics('split')
    await maybeScreenshot(page, '03-lyrics-expanded')
    for (const [name, layout] of [['画册', 'gallery'], ['双栏', 'split']] as const) {
      await lyrics.getByRole('button', { name: '布局选项' }).click()
      await page.getByRole('menuitemradio', { name }).click()
      await checkLyrics(layout)
    }
    await lyrics.getByRole('button', { name: '退出全屏' }).click()
    await page.keyboard.press('Escape')
    console.log('[desktop-smoke] fullscreen lyrics desktop chrome verified')

    // 7. Verify NATIVE play source & Miusk 桌面端 device label in reports
    await page.locator('a[href="/reports"]').first().click()
    await page.waitForURL('**/reports*')
    await page.getByText(editedTitle).first().waitFor({ state: 'visible' })
    await page.getByText('原生客户端', { exact: true }).first().waitFor({ state: 'visible' })
    await page.getByText('Miusk 桌面端').first().waitFor({ state: 'visible' })
    console.log('[desktop-smoke] NATIVE play source and desktop device label verified in reports')

    // 8. Verify Desktop Settings section, theme toggle (dark mode), and sessions device label
    await page.locator('a[href="/settings"]').first().click()
    await page.waitForURL('**/settings*')
    await page.getByText('桌面应用', { exact: true }).waitFor({ state: 'visible' })
    await page.getByText('关闭窗口时最小化到托盘', { exact: true }).waitFor({ state: 'visible' })
    await page.getByText('播放时防止系统休眠', { exact: true }).waitFor({ state: 'visible' })
    const traySwitch = page.getByRole('switch', { name: '关闭窗口时最小化到托盘' })
    await traySwitch.waitFor({ state: 'visible' })
    const beforeTray = await traySwitch.getAttribute('aria-checked')
    await traySwitch.click()
    const expectedTray = beforeTray === 'true' ? 'false' : 'true'
    await page.locator(`[role="switch"][aria-checked="${expectedTray}"]`).filter({ hasText: /^$/ }).or(traySwitch).first().waitFor()
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      if ((await traySwitch.getAttribute('aria-checked')) === expectedTray) break
      await Bun.sleep(50)
    }
    if ((await traySwitch.getAttribute('aria-checked')) !== expectedTray) {
      throw new Error(`Expected tray switch aria-checked to become ${expectedTray}`)
    }
    // Toggle dark theme for visual check
    await page.getByRole('radio', { name: '深色' }).click()
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
    await maybeScreenshot(page, '04-settings-desktop-dark')

    // Account tab -> Sessions list must label current desktop session cleanly
    await page.getByRole('radio', { name: '账户', exact: true }).click()
    await page.getByText('Miusk 桌面端').first().waitFor({ state: 'visible' })
    console.log('[desktop-smoke] desktop settings, dark theme sync, and session label verified')

    // 9. Logout clears encrypted session and survives full restart
    await page.locator('[data-sidebar="footer"] [aria-haspopup="menu"]').click()
    await page.getByRole('menuitem', { name: '退出登录', exact: true }).click()
    await page.waitForURL('**/login*')
    await app.close()

    instance = await launchDesktop()
    ;({ app, page, stderrLines } = instance)
    await page.waitForURL('**/login*')
    await page.locator('#login-username').waitFor({ state: 'visible' })
    if (stderrLines.join('').includes('DeprecationWarning')) {
      throw new Error(`Electron emitted DeprecationWarning on restart:\n${stderrLines.join('')}`)
    }
    if (await file.exists()) throw new Error('Logout left credentials on disk')
    console.log('[desktop-smoke] logout cleared desktop session across full restart')

    // Route loading reads the session before the login page mounts.
    await writeFile(join(userDataDir, 'session.json'), '{broken', { flag: 'wx' })
    await page.reload()
    await page.getByText('无法读取本机登录凭据，请重新登录').first().waitFor({ state: 'visible' })
    await page.locator('#login-username').waitFor({ state: 'visible' })
    console.log('[desktop-smoke] unreadable session warned without blocking login')
  } finally {
    await app.close().catch(() => {})
  }
}

await main()
console.log('[desktop-smoke] PASS')
