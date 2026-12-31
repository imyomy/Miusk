import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createServer } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { launchChromium } from './browser'
import type { Browser } from 'playwright'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port
      server.close(() => resolve(port))
    })
  })
}

test('safe-area insets pad edge controls without shrinking backgrounds or duplicating spacing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-safe-area-'))
  const webRoot = join(import.meta.dir, '..')
  let vite: Awaited<ReturnType<typeof createServer>> | null = null
  let browser: Browser | null = null
  try {
    const port = await freePort()
    vite = await createServer({
      root: webRoot,
      configFile: false,
      cacheDir: join(dir, 'vite-cache'),
      resolve: { tsconfigPaths: true },
      plugins: [
        {
          name: 'safe-area-icon-stub',
          resolveId(id) {
            if (id.startsWith('~icons/')) return '\0safe-area-icon-stub'
          },
          load(id) {
            if (id === '\0safe-area-icon-stub') {
              return 'export default function Icon() { return null }'
            }
          },
        },
        tailwindcss(),
        react(),
      ],
      server: { host: '127.0.0.1', port, strictPort: true },
      logLevel: 'error',
    })
    await vite.listen()

    browser = await launchChromium({ extraArgs: ['--no-sandbox'] })
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      deviceScaleFactor: 1,
    })
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => {
      pageErrors.push(error.message)
    })
    const cdp = await context.newCDPSession(page)

    const zero = { top: 0, bottom: 0, left: 0, right: 0 }
    const inset = { top: 32, bottom: 28, left: 12, right: 16 }

    try {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: zero })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const method = 'Emulation.setSafeAreaInsetsOverride'
      const reason = message.split(`Protocol error (${method}): `)[1]
      if (reason === `'${method}' wasn't found` || /^(method )?not (implemented|supported)\.?$/i.test(reason ?? '')) {
        console.warn(`[safe-area.browser.test] Skipping: Emulation.setSafeAreaInsetsOverride unavailable (${message})`)
        return
      }
      throw error
    }

    await page.goto(`http://127.0.0.1:${port}/tests/safe-area.fixture.html`)
    await page.waitForFunction(
      () => Boolean((window as { __ready?: unknown; show?: unknown }).__ready) &&
        Boolean((window as { __ready?: unknown; show?: unknown }).show),
      undefined,
      { timeout: 20000 },
    )

    const evaluate = async <T>(expression: string): Promise<T> =>
      await page.evaluate((code) => (0, eval)(code) as T, expression)

    const show = async (name: string) => {
      await page.evaluate((key) => {
        ;(window as unknown as { show: (value: string) => void }).show(key)
      }, name)
      await sleep(180)
    }
    const setInsets = async (insets: { top: number; bottom: number; left: number; right: number }) => {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
      await sleep(80)
    }
    const measure = async <T>(body: string): Promise<T> =>
      evaluate<T>(`(() => { ${body} })()`)

    await setInsets(inset)
    const envTop = await evaluate<number>(`(() => {
      const el = document.createElement('div')
      el.style.paddingTop = 'env(safe-area-inset-top,0px)'
      document.body.append(el)
      const value = parseFloat(getComputedStyle(el).paddingTop)
      el.remove()
      return value
    })()`)
    expect(envTop).toBe(32)

    // Mobile sidebar drawer: full-bleed background, inset brand/close/account.
    await setInsets(zero)
    await show('sidebar')
    const sidebarZero = await measure<{
      popupTop: number
      popupBottom: number
      closeTop: number
      brandTop: number
      brandLeft: number
      accountBottomGap: number
    }>(`
      const popup = document.querySelector('[data-mobile="true"]').getBoundingClientRect()
      const close = document.querySelector('[aria-label="关闭"]').getBoundingClientRect()
      const brand = document.querySelector('#brand').getBoundingClientRect()
      const account = document.querySelector('#account').getBoundingClientRect()
      return {
        popupTop: popup.top,
        popupBottom: popup.bottom,
        closeTop: close.top,
        brandTop: brand.top,
        brandLeft: brand.left,
        accountBottomGap: innerHeight - account.bottom,
      }
    `)
    expect(sidebarZero.popupTop).toBeCloseTo(0, 1)
    expect(sidebarZero.popupBottom).toBeCloseTo(844, 1)
    expect(sidebarZero.closeTop).toBeCloseTo(14, 1)
    expect(sidebarZero.accountBottomGap).toBeCloseTo(8, 1)

    await show('sidebar')
    await setInsets(inset)
    const sidebarInset = await measure<typeof sidebarZero>(`
      const popup = document.querySelector('[data-mobile="true"]').getBoundingClientRect()
      const close = document.querySelector('[aria-label="关闭"]').getBoundingClientRect()
      const brand = document.querySelector('#brand').getBoundingClientRect()
      const account = document.querySelector('#account').getBoundingClientRect()
      return {
        popupTop: popup.top,
        popupBottom: popup.bottom,
        closeTop: close.top,
        brandTop: brand.top,
        brandLeft: brand.left,
        accountBottomGap: innerHeight - account.bottom,
      }
    `)
    expect(sidebarInset.popupTop).toBeCloseTo(0, 1)
    expect(sidebarInset.popupBottom).toBeCloseTo(844, 1)
    expect(sidebarInset.closeTop - sidebarZero.closeTop).toBeCloseTo(32, 1)
    expect(sidebarInset.brandTop - sidebarZero.brandTop).toBeCloseTo(32, 1)
    expect(sidebarInset.brandLeft - sidebarZero.brandLeft).toBeCloseTo(12, 1)
    expect(sidebarInset.accountBottomGap - sidebarZero.accountBottomGap).toBeCloseTo(28, 1)

    // Right side drawer (lyrics pattern): close/fullscreen/footer avoid system areas once.
    await setInsets(zero)
    await show('rightDrawer')
    const rightZero = await measure<{
      popupTop: number
      popupBottom: number
      closeTop: number
      closeRightGap: number
      fullTop: number
      footBottomGap: number
    }>(`
      const popup = document.querySelector('[data-slot="drawer-popup"]').getBoundingClientRect()
      const close = document.querySelector('[aria-label="关闭"]').getBoundingClientRect()
      const full = document.querySelector('#fullscreen').getBoundingClientRect()
      const foot = document.querySelector('#footer-close').getBoundingClientRect()
      return {
        popupTop: popup.top,
        popupBottom: popup.bottom,
        closeTop: close.top,
        closeRightGap: innerWidth - close.right,
        fullTop: full.top,
        footBottomGap: innerHeight - foot.bottom,
      }
    `)
    expect(rightZero.popupTop).toBeCloseTo(0, 1)
    expect(rightZero.popupBottom).toBeCloseTo(844, 1)
    expect(rightZero.closeTop).toBeCloseTo(14, 1)
    expect(rightZero.closeRightGap).toBeCloseTo(14, 1)
    expect(rightZero.footBottomGap).toBeCloseTo(24, 1)

    await show('rightDrawer')
    await setInsets(inset)
    const rightInset = await measure<typeof rightZero>(`
      const popup = document.querySelector('[data-slot="drawer-popup"]').getBoundingClientRect()
      const close = document.querySelector('[aria-label="关闭"]').getBoundingClientRect()
      const full = document.querySelector('#fullscreen').getBoundingClientRect()
      const foot = document.querySelector('#footer-close').getBoundingClientRect()
      return {
        popupTop: popup.top,
        popupBottom: popup.bottom,
        closeTop: close.top,
        closeRightGap: innerWidth - close.right,
        fullTop: full.top,
        footBottomGap: innerHeight - foot.bottom,
      }
    `)
    expect(rightInset.popupTop).toBeCloseTo(0, 1)
    expect(rightInset.popupBottom).toBeCloseTo(844, 1)
    expect(rightInset.closeTop - rightZero.closeTop).toBeCloseTo(32, 1)
    expect(rightInset.closeRightGap - rightZero.closeRightGap).toBeCloseTo(16, 1)
    expect(rightInset.fullTop - rightZero.fullTop).toBeCloseTo(32, 1)
    expect(rightInset.footBottomGap - rightZero.footBottomGap).toBeCloseTo(28, 1)

    // Bottom drawer: footer safe spacing is owned by the popup once.
    await setInsets(zero)
    await show('bottomDrawer')
    const bottomZero = await measure<{ popupBottom: number; applyBottomGap: number }>(`
      const popup = document.querySelector('[data-slot="drawer-popup"]').getBoundingClientRect()
      const apply = document.querySelector('#bottom-apply').getBoundingClientRect()
      return { popupBottom: popup.bottom, applyBottomGap: innerHeight - apply.bottom }
    `)
    expect(bottomZero.popupBottom).toBeCloseTo(844, 1)
    expect(bottomZero.applyBottomGap).toBeCloseTo(24, 1)
    await show('bottomDrawer')
    await setInsets(inset)
    const bottomInset = await measure<typeof bottomZero>(`
      const popup = document.querySelector('[data-slot="drawer-popup"]').getBoundingClientRect()
      const apply = document.querySelector('#bottom-apply').getBoundingClientRect()
      return { popupBottom: popup.bottom, applyBottomGap: innerHeight - apply.bottom }
    `)
    expect(bottomInset.popupBottom).toBeCloseTo(844, 1)
    expect(bottomInset.applyBottomGap - bottomZero.applyBottomGap).toBeCloseTo(28, 1)

    // Fullscreen lyrics: styles.css owns top inset once.
    await setInsets(zero)
    await show('expanded')
    const expandedZero = await measure<{ padTop: number; buttonTop: number }>(`
      const popup = document.querySelector('.lyrics-expanded')
      const button = document.querySelector('#exit-fullscreen').getBoundingClientRect()
      return { padTop: parseFloat(getComputedStyle(popup).paddingTop), buttonTop: button.top }
    `)
    expect(expandedZero.padTop).toBeCloseTo(0, 1)
    await show('expanded')
    await setInsets(inset)
    const expandedInset = await measure<typeof expandedZero>(`
      const popup = document.querySelector('.lyrics-expanded')
      const button = document.querySelector('#exit-fullscreen').getBoundingClientRect()
      return { padTop: parseFloat(getComputedStyle(popup).paddingTop), buttonTop: button.top }
    `)
    expect(expandedInset.padTop).toBeCloseTo(32, 1)
    expect(expandedInset.buttonTop - expandedZero.buttonTop).toBeCloseTo(32, 1)

    // Mobile bottom-stick dialog keeps background to the edge and footer above gesture bar once.
    await setInsets(zero)
    await show('dialog')
    const dialogZero = await measure<{ popupBottom: number; okBottomGap: number }>(`
      const popup = document.querySelector('[data-slot="dialog-popup"]').getBoundingClientRect()
      const ok = document.querySelector('#dialog-ok').getBoundingClientRect()
      return { popupBottom: popup.bottom, okBottomGap: innerHeight - ok.bottom }
    `)
    expect(dialogZero.popupBottom).toBeCloseTo(844, 1)
    expect(dialogZero.okBottomGap).toBeCloseTo(24, 1)
    await show('dialog')
    await setInsets(inset)
    const dialogInset = await measure<typeof dialogZero>(`
      const popup = document.querySelector('[data-slot="dialog-popup"]').getBoundingClientRect()
      const ok = document.querySelector('#dialog-ok').getBoundingClientRect()
      return { popupBottom: popup.bottom, okBottomGap: innerHeight - ok.bottom }
    `)
    expect(dialogInset.popupBottom).toBeCloseTo(844, 1)
    expect(dialogInset.okBottomGap - dialogZero.okBottomGap).toBeCloseTo(28, 1)

    // Auth stage and main top bar keep design spacing plus safe area, without double inset.
    await setInsets(zero)
    await show('auth')
    const authZero = await measure<{ headerTop: number }>(`
      const header = document.querySelector('main > div > header').getBoundingClientRect()
      return { headerTop: header.top }
    `)
    expect(authZero.headerTop).toBeCloseTo(24, 1)
    await show('auth')
    await setInsets(inset)
    const authInset = await measure<{ headerTop: number; padTop: number; padBottom: number }>(`
      const panel = document.querySelector('main > div')
      const header = document.querySelector('main > div > header').getBoundingClientRect()
      return {
        headerTop: header.top,
        padTop: parseFloat(getComputedStyle(panel).paddingTop),
        padBottom: parseFloat(getComputedStyle(panel).paddingBottom),
      }
    `)
    expect(authInset.headerTop - authZero.headerTop).toBeCloseTo(32, 1)
    expect(authInset.padTop).toBeCloseTo(56, 1)
    expect(authInset.padBottom).toBeCloseTo(52, 1)

    await setInsets(zero)
    await show('topBar')
    const topBarZero = await measure<{ headerTop: number; headerBottom: number; contentTop: number }>(`
      const header = document.querySelector('header.sticky').getBoundingClientRect()
      const content = document.querySelector('header.sticky > div').getBoundingClientRect()
      return { headerTop: header.top, headerBottom: header.bottom, contentTop: content.top }
    `)
    expect(topBarZero.headerTop).toBeCloseTo(0, 1)
    expect(topBarZero.headerBottom).toBeCloseTo(65, 1)
    expect(topBarZero.contentTop).toBeCloseTo(0, 1)
    await show('topBar')
    await setInsets(inset)
    const topBarInset = await measure<typeof topBarZero>(`
      const header = document.querySelector('header.sticky').getBoundingClientRect()
      const content = document.querySelector('header.sticky > div').getBoundingClientRect()
      return { headerTop: header.top, headerBottom: header.bottom, contentTop: content.top }
    `)
    expect(topBarInset.headerTop).toBeCloseTo(0, 1)
    expect(topBarInset.headerBottom - topBarZero.headerBottom).toBeCloseTo(32, 1)
    expect(topBarInset.contentTop - topBarZero.contentTop).toBeCloseTo(32, 1)
    expect(pageErrors).toEqual([])
  } finally {
    await browser?.close()
    await vite?.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
