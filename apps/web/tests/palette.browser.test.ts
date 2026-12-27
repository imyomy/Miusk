import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium', 'google-chrome', 'helium'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('command palette field completion and lyric playback', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-palette-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'palette.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-palette',
        setup(build) {
          build.onResolve({ filter: /^(~icons\/|@tanstack\/react-(start|router)$|@\/features\/(player\/player-context|music\/artwork)$|@\/lib\/theme$|@\/components\/icons$|@\/server\/catalog.functions$)/ },
            ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export default () => null
              export const useRouter = () => ({ invalidate() {} })
              export const useServerFn = fn => fn
              export const useTheme = () => ({})
              export const usePlayer = () => ({ playTrack: (...args) => window.starts.push(args[3]) })
              export const searchCatalogFn = async ({ data }) => ({ ok: true, data: {
                query: data.q, albums: [], artists: [],
                tracks: [{ id: 't', title: 'Song', codec: 'FLAC', displayArtist: 'Artist', durationMs: 99000 }],
                trackMetadata: { t: { albumTitle: 'Album', lyricsMatch: {
                  snippet: 'Hello world', startTimeMs: 9200, highlights: [{ start: 0, end: 5 }],
                } } },
              } })
              const icon = () => null
              export { icon as ArtworkImage, icon as AlbumIcon, icon as ArtistIcon, icon as AuditLogIcon,
                icon as DashboardIcon, icon as MusicLibraryIcon, icon as PaletteIcon, icon as PlaylistIcon,
                icon as ThemeToggleIcon, icon as TrackIcon, icon as UsersIcon }
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<body><script src="palette.fixture.js"></script></body>')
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
