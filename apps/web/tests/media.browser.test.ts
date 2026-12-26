import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium', 'google-chrome', 'helium'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('album removal, LRC import and optional media writeback', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-media-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'media.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-media',
        setup(build) {
          build.onResolve({ filter: /^(~icons\/|@tanstack\/react-(start|router)$|@\/components\/ui\/toast$|@\/server\/catalog.functions$)/ },
            ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export default () => null
              export const useRouter = () => ({ invalidate() {} })
              export const useServerFn = fn => fn
              export const toastManager = { add() {} }
              export const loadMediaFn = async () => ({ ok: true, data: {
                revision: 1, lyrics: '', artworkId: 'cover', albumRevisions: { a: 1, b: 2 },
                pendingTags: ['title', 'artworkId', 'lyrics'],
              } })
              const save = async ({ data }) => {
                window.saved = data
                return { ok: true, data: {} }
              }
              export { save as saveCoverFn, save as saveLyricsFn, save as writeTagsFn }
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<body><script src="media.fixture.js"></script></body>')
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=5000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 10000 })
    expect(result.stdout.toString().match(/data-result="([^"]+)"/)?.[1]).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15000)
