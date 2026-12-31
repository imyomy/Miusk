import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('artwork images use lazy viewport loading while priority stays eager', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-artwork-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'artwork.fixture.jsx')],
      outdir: dir,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-artwork',
        setup(build) {
          build.onResolve({
            filter: /^(@\/components\/icons|@\/api\/media|@\/api\/use-connection)$/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export const AlbumIcon = () => null
              export const ArtistIcon = () => null
              export const TrackIcon = () => null
              export const PlaylistIcon = () => null
              export const useApiClient = () => ({ media: window.__client })
              export const getImageUrlStore = () => ({
                artwork: (id, size) => {
                  window.__requests.push({ id, size: size ?? null })
                  return {
                    url: Promise.resolve('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='),
                    release() { window.__released.push(id) },
                  }
                },
              })
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<!doctype html><meta charset="utf-8"><body><script src="artwork.fixture.js"></script></body>')
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=10000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 15000 })
    const dom = result.stdout.toString()
    expect(dom.match(/data-result="([^"]+)"/)?.[1]).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15000)
