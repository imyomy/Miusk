import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFixturePage } from './browser'

test('command palette field completion and lyric playback', async () => {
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
          build.onResolve({ filter: /^(~icons\/|@tanstack\/react-router$|@\/features\/(player\/player-context|music\/artwork)$|@\/lib\/theme$|@\/components\/icons$|@\/api\/client$)/ },
            ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export default () => null
              export const useRouter = () => ({ invalidate() {} })
              export const useTheme = () => ({})
              export const usePlayer = () => ({ playTrack: (...args) => window.starts.push(args[3]) })
              const mockClient = {
                catalog: {
                  searchCatalog: async (data) => {
                    window.queries.push(data.q)
                    if (data.q === '周') await new Promise(resolve => { window.releaseOldSearch = resolve })
                    return {
                      query: data.q, albums: [], artists: [],
                      tracks: [{ id: 't', title: 'Song', codec: 'FLAC', displayArtist: 'Artist', durationMs: 99000 }],
                      trackMetadata: { t: { albumTitle: 'Album', lyricsMatch: {
                        snippet: data.q === '周' ? '旧结果' : 'Hello world', startTimeMs: 9200, highlights: [{ start: 0, end: 5 }],
                      } } },
                    }
                  },
                },
              }
              export const getApiClient = async () => mockClient
              export const formatApiError = (error) => error instanceof Error ? error.message : 'error'
              const icon = () => null
              export { icon as ArtworkImage, icon as AlbumIcon, icon as ArtistIcon, icon as AuditLogIcon,
                icon as DashboardIcon, icon as ReportsIcon, icon as MusicLibraryIcon, icon as PaletteIcon, icon as PlaylistIcon,
                icon as ThemeToggleIcon, icon as TrackIcon, icon as UsersIcon }
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<body><script src="palette.fixture.js"></script></body>')
    expect(await runFixturePage(html, { timeoutMs: 15000 })).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
