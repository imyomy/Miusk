import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFixturePage } from './browser'

test('playback tickets handle races, expiry renewal and bounded error retry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-tickets-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'tickets.fixture.jsx')],
      outdir: dir,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-tickets',
        setup(build) {
          build.onResolve({
            filter: /^(@\/components\/ui\/toast|@\/api\/client|@\/api\/use-connection|@\/api\/media)$/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export const toastManager = { add(toast) { window.__toasts.push(toast) } }
              export const getApiClient = async () => ({ collection: { submitPlayBatch: async () => ({ items: [] }) } })
              export const formatApiError = (error) => error instanceof Error && error.message ? error.message : '操作失败'
              export const useApiClient = () => window.__ticketClient
              export const useConnectionSnapshot = () => ({
                status: 'ready',
                connection: { client: window.__ticketClient, serverUrl: 'https://music.example' },
                targetUrl: 'https://music.example',
                error: null,
              })
              export const getImageUrlStore = () => ({
                artwork: () => ({ url: Promise.resolve(''), release() {} }),
                avatar: async () => ({ url: '', release() {} }),
                matchCover: async () => ({ url: '', release() {} }),
                releaseAll() {},
              })
              export const clearImageUrlStore = () => {}
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<!doctype html><meta charset="utf-8"><body><script src="tickets.fixture.js"></script></body>')
    expect(await runFixturePage(html, { timeoutMs: 15000 })).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15000)
