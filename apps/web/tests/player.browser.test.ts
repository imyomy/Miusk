import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('player transitions and delayed lyrics binding in Chromium', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-player-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'player.fixture.jsx')],
      outdir: dir,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-player',
        setup(build) {
          build.onResolve({ filter: /^(@\/components\/ui\/toast|@\/api\/client|@\/api\/use-connection)$/ },
            ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              window.playEvents = []
              export const toastManager = { add() {} }
              const ticketClient = {
                collection: { submitPlayBatch: async (payload) => { for (const event of payload.events) window.playEvents.push({ expectedUserId: payload.expectedUserId, ...event }); return { accepted: payload.events.length, skipped: 0 } } },
                media: { createPlaybackTicket: async (trackId) => ({ trackId, url: 'data:audio/wav;base64,UklGRg==', expiresAt: Date.now() + 120000 }), requestArtwork: async () => new Response(null, { status: 404 }), requestAvatar: async () => new Response(null, { status: 404 }), requestMatchCover: async () => new Response(null, { status: 404 }) },
              }
              export const getApiClient = async () => ticketClient
              export const formatApiError = (error) => error instanceof Error && error.message ? error.message : '操作失败'
              export const useApiClient = () => ticketClient
              export const useConnectionSnapshot = () => ({ status: 'ready', connection: { client: ticketClient, serverUrl: 'https://music.example' }, targetUrl: 'https://music.example', error: null })
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    const css = await Bun.file(join(import.meta.dir, '../../../packages/lyrics/src/style.css')).text()
    await Bun.write(html, `<!doctype html><meta charset="utf-8"><style>${css} .miusk-lc { height: 160px; }</style><body><script src="player.fixture.js"></script></body>`)
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=3000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 10000 })
    expect(result.stdout.toString()).toContain('data-result="passed"')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15000)
