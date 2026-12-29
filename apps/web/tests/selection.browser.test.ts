import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium', 'google-chrome', 'helium'].map(name => Bun.which(name)).find(Boolean)

test.skipIf(!chrome)('selection editing and paged batch matching recover safely from stale and stopped requests', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-selection-'))
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'selection.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'offline-selection',
        setup(build) {
          build.onResolve({
            filter: /(~icons\/.*|@tanstack\/react-(start|router)$|@\/features\/player\/player-context$|@\/components\/ui\/toast$|@\/components\/icons$|@\/server\/catalog\.functions$|@\/server\/scrape\.functions$|\/artwork$|\/favorite-button$|\/track-tag-dialog$|\/match-dialog$)/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export default () => null
              export const TrackIcon = () => null
              export const AlbumIcon = () => null
              export const ArtistIcon = () => null
              export const PlaylistIcon = () => null
              export const useServerFn = fn => fn
              export const useRouter = () => ({ invalidate() {} })
              export const useRouteContext = () => ({ user: { permissions: ['LIBRARY_READ', 'METADATA_EDIT'] } })
              export const usePlayer = () => ({
                currentIndex: -1, queue: [], currentTrack: null, isPlaying: false,
                playTrack() {}, togglePlay() {}, enqueueNext() {}, appendToQueue() {},
              })
              export const toastManager = { add(toast) { window.toast = toast } }
              export const ArtworkImage = () => null
              export const FavoriteButton = () => null
              export const MatchDialog = () => null
              export function TrackTagDialog(props) {
                return window.TrackTagDialog(props)
              }
              export const listProvidersFn = async () => ({ ok: true, data: {
                sources: [{ id: 'p', name: 'Provider', version: '1', capabilities: ['track', 'lyrics', 'cover'] }],
                settings: { enabledIds: ['p'], defaultId: 'p' },
              } })
              export const createTrackSelectionFn = async ({ data }) => {
                window.created.push(data)
                if (window.createGate) await window.createGate
                return window.createHandler
                  ? await window.createHandler(data)
                  : { ok: true, data: { selectionId: 's' + window.created.length, total: 100 } }
              }
              export const loadTrackSelectionPageFn = async ({ data }) => {
                window.pages.push(data)
                if (window.pageGate) await window.pageGate
                return window.pageHandler
                  ? await window.pageHandler(data)
                  : { ok: true, data: { items: [], total: 0, offset: data.offset, nextOffset: null } }
              }
              export const batchPreviewFn = async ({ data }) => {
                window.previews.push(data.id)
                if (window.previewHandler) return await window.previewHandler(data)
                return { ok: true, data: {
                  status: 'SKIPPED', revision: 1, previewId: null, candidate: null,
                  before: {}, changes: {}, lyrics: null,
                } }
              }
              export const applyMatchFn = async ({ data }) => {
                window.applies.push(data)
                return window.applyHandler ? await window.applyHandler(data) : { ok: true, data: {} }
              }
            `,
            loader: 'js',
          }))
        },
      }],
    })
    const html = join(dir, 'index.html')
    await Bun.write(html, '<!doctype html><meta charset="utf-8"><body><script src="selection.fixture.js"></script></body>')
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=20000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 15000 })
    expect(result.stdout.toString().match(/data-result="([^"]+)"/)?.[1]).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 20000)
