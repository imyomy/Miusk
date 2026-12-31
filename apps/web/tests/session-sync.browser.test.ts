import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFixturePage } from './browser'

test('session loss clears caches and redirects once without invalidation loops', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-session-sync-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'session-sync.fixture.jsx')],
      outdir: dir,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-session-sync',
        setup(build) {
          build.onResolve({
            filter: /^(@tanstack\/react-router|@\/api\/runtime|@\/api\/media)$/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export const useRouter = () => window.__router
              export const getConnectionRuntime = () => window.__runtime
              export const clearImageUrlStore = (client) => window.__cleared.push(client)
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<!doctype html><meta charset="utf-8"><body><script src="session-sync.fixture.js"></script></body>')
    expect(await runFixturePage(html, { timeoutMs: 15000 })).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15000)
