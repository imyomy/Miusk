import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFixturePage } from './browser'

test('layered history supports back, manual close, forward, replace and session reset', async () => {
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
    expect(await runFixturePage(html, { timeoutMs: 12000 })).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 20000)
