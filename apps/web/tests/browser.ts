import { chromium, type Browser, type LaunchOptions } from 'playwright'
import { pathToFileURL } from 'node:url'

export function launchChromium(options?: {
  extraArgs?: string[]
}): Promise<Browser> {
  const executablePath = process.env.CHROME_BIN || undefined
  const launchOptions: LaunchOptions = {
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--disable-background-networking', ...(options?.extraArgs ?? [])],
  }
  return chromium.launch(launchOptions)
}

export async function runFixturePage(
  htmlPath: string,
  options?: {
    reducedMotion?: 'reduce' | 'no-preference'
    timeoutMs?: number
  },
): Promise<string> {
  const browser = await launchChromium()
  const pageErrors: string[] = []
  try {
    const context = await browser.newContext({
      reducedMotion: options?.reducedMotion ?? 'no-preference',
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => {
      pageErrors.push(error.message)
    })
    let result: string
    try {
      await page.goto(pathToFileURL(htmlPath).href)
      const handle = await page.waitForFunction(
        () => document.body?.dataset?.result,
        undefined,
        { timeout: options?.timeoutMs ?? 15000 },
      )
      result = String(await handle.jsonValue())
    } catch (error) {
      if (pageErrors.length > 0 && error instanceof Error) {
        throw new Error(`${error.message}\npageerrors:\n${pageErrors.join('\n')}`, { cause: error })
      }
      throw error
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught pageerror(s) (result=${result}):\n${pageErrors.join('\n')}`)
    }
    return result
  } finally {
    await browser.close()
  }
}
