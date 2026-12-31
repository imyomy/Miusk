import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('selection ranges, keyboard navigation and scoped context actions work in Chromium', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-interaction-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'interaction.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-interaction',
        setup(build) {
          build.onResolve({
            filter: /(~icons\/.*|@tanstack\/react-router$|@\/features\/player\/player-context$|@\/components\/ui\/toast$|@\/components\/icons$|@\/api\/client$|\/artwork$|\/favorite-button$|\/track-tag-dialog$|\/match-dialog$|\/batch-match-dialog$)/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `export default () => null; export const TrackIcon = () => null; export const BatchMatchDialog = () => null
              export const useRouter = () => ({ invalidate() {} })
              export const useRouteContext = () => ({ user: { id: 'u1', role: 'ADMIN', permissions: window.permissions || ['LIBRARY_READ', 'METADATA_EDIT'] } })
              const emptyPlayer = () => ({
                currentIndex: -1, queue: [], currentTrack: null, isPlaying: false,
                playTrack() {}, togglePlay() {}, enqueueNext() {}, appendToQueue() {},
              })
              export const usePlayer = () => window.player || emptyPlayer()
              export const toastManager = { add() { window.toast = true } }
              export const ArtworkImage = () => null
              export const FavoriteButton = () => null
              export const MatchDialog = () => null
              export function TrackTagDialog(props) { return window.TrackTagDialog(props) }
              const mockClient = {
                metadata: {
                  createTrackSelection: async () => ({ selectionId: 's', total: 2 }),
                  loadTrackSelectionPage: async () => ({ items: [], total: 0, offset: 0, nextOffset: null }),
                },
              }
              export const getApiClient = async () => mockClient
              export const formatApiError = (error) => error instanceof Error ? error.message : 'error'`,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<!doctype html><meta charset="utf-8"><body><script src="interaction.fixture.js"></script></body>')
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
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
