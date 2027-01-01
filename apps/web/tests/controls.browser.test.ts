import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFixturePage } from './browser'

test('playback shortcuts, slider, queue follow and lyrics browsing stay scoped in Chromium', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-controls-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'controls.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-controls',
        setup(build) {
          build.onResolve({
            filter: /(~icons\/.*|@\/components\/ui\/toast$|@\/api\/client$|@\/api\/use-connection$|\/artwork$)/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `export default () => null
              export const toastManager = { add() {} }
              export const ArtworkImage = () => null
              const ticketClient = {
                collection: { submitPlayBatch: async () => ({ accepted: 0, skipped: 0 }) },
                catalog: {
                  getTrackLyrics: async (id) => {
                    if (!window.getLyricsHandler) return { lyrics: [] }
                    const res = await window.getLyricsHandler({ id })
                    if (res && typeof res === 'object' && 'ok' in res) {
                      if (!res.ok) throw new Error(res.error?.message || 'error')
                      return res.data
                    }
                    return res
                  },
                },
                media: { createPlaybackTicket: async (trackId) => ({ trackId, url: 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==', expiresAt: Date.now() + 120000 }), requestArtwork: async () => new Response(null, { status: 404 }), requestAvatar: async () => new Response(null, { status: 404 }), requestMatchCover: async () => new Response(null, { status: 404 }) },
              }
              export const getApiClient = async () => ticketClient
              export const formatApiError = (error) => error instanceof Error && error.message ? error.message : '操作失败'
              export const callApi = async (fn) => fn(ticketClient)
              export const useApiClient = () => ticketClient
              export const useConnectionSnapshot = () => ({ status: 'ready', connection: { client: ticketClient, serverUrl: 'https://music.example' }, targetUrl: 'https://music.example', error: null })`,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    const css = await Bun.file(join(import.meta.dir, '../../../packages/lyrics/src/style.css')).text()
    await Bun.write(html, `<!doctype html><meta charset="utf-8"><style>${css}
[data-slot="drawer-popup"]{height:500px;max-height:500px;display:flex;flex-direction:column}
[data-slot="drawer-panel"]{min-height:0;display:flex;flex:1;flex-direction:column;overflow:hidden}
[data-slot="drawer-popup"] .miusk-lc{height:260px}
[data-slot="scroll-area-viewport"]{max-height:300px;overflow-y:auto}
[data-slot="segmented-list-item"]>div{display:flex;align-items:center;min-height:44px;gap:8px}
[data-slot="segmented-list-item"]>div>div:last-child{white-space:nowrap}
[data-slot="segmented-list-item"] button{display:block;min-width:80px}
[data-slot="popover-popup"]{display:flex;flex-direction:column;width:56px}
[data-slot="popover-viewport"]>div{display:flex;flex-direction:column;align-items:center;gap:10px;padding:12px 6px}
[data-slot="slider"][data-orientation="vertical"]{display:flex;flex-direction:column;align-items:center;height:112px}
[data-slot="slider-control"][data-orientation="vertical"]{display:flex;flex-direction:column;align-items:center;height:100%;width:24px}
[data-slot="slider-track"][data-orientation="vertical"]{position:relative;flex:1;height:100%;width:6px}
</style><body><script src="controls.fixture.js"></script></body>`)
    expect(await runFixturePage(html, { reducedMotion: 'reduce', timeoutMs: 25000 })).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 25000)
