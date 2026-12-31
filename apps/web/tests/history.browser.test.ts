import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('layered history supports back, manual close, forward, replace and session reset', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-history-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'history.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<body><script src="history.fixture.js"></script></body>')
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=6000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 12000 })
    expect(result.stdout.toString().match(/data-result="([^"]+)"/)?.[1]).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 20000)
