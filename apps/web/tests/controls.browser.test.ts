import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium', 'google-chrome', 'helium'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('playback shortcuts, slider, queue follow and lyrics browsing stay scoped in Chromium', async () => {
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
            filter: /(~icons\/.*|@tanstack\/react-start$|@\/components\/ui\/toast$|@\/server\/collection\.functions$|@\/server\/catalog\.functions$|\/artwork$)/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `export default () => null
              export const useServerFn = fn => fn
              export const toastManager = { add() {} }
              export const scrobbleTrackFn = async () => {}
              export const getTrackLyricsFn = async (args) => window.getLyricsHandler ? window.getLyricsHandler(args) : { ok: true, data: { lyrics: [] } }
              export const ArtworkImage = () => null`,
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
</style><body><script src="controls.fixture.js"></script></body>`)
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking', '--force-prefers-reduced-motion',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=25000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 20000 })
    const dom = result.stdout.toString()
    const outcome = dom.match(/data-result="([^"]+)"/)?.[1]
    expect(outcome).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 25000)
