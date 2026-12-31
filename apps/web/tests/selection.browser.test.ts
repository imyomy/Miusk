import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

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
            filter: /(~icons\/.*|@tanstack\/react-router$|@\/features\/player\/player-context$|@\/components\/ui\/toast$|@\/components\/icons$|@\/api\/client$|@\/api\/use-connection$|@\/api\/media$|\/artwork$|\/favorite-button$|\/track-tag-dialog$|\/match-dialog$)/,
          }, ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              import { formatLibraryError } from '@miusk/shared'
              import { MiuskApiError } from '@miusk/api-client'
              export default () => null
              export const TrackIcon = () => null
              export const AlbumIcon = () => null
              export const ArtistIcon = () => null
              export const PlaylistIcon = () => null
              export const useApiClient = () => null
              export const getImageUrlStore = () => ({ artwork: () => ({ url: Promise.resolve(''), release() {} }), avatar: async () => ({ url: '', release() {} }), matchCover: async () => ({ url: '', release() {} }), releaseAll() {} })
              export const clearImageUrlStore = () => {}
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
              const unwrapFixture = (res) => {
                if (res && typeof res === 'object' && 'ok' in res) {
                  if (!res.ok) throw new MiuskApiError({ status: 400, code: res.error.code, message: res.error.message })
                  return res.data
                }
                return res
              }
              const mockClient = {
                scrape: {
                  listProviders: async () => ({
                    sources: [{ id: 'p', name: 'Provider', version: '1', capabilities: ['track', 'lyrics', 'cover'] }],
                    settings: { enabledIds: ['p'], defaultId: 'p' },
                  }),
                  batchPreview: async (id, body) => {
                    const data = { id, ...body }
                    window.previews.push(id)
                    if (window.previewHandler) return unwrapFixture(await window.previewHandler(data))
                    return {
                      status: 'SKIPPED', revision: 1, previewId: null, candidate: null,
                      before: {}, changes: {}, lyrics: null,
                    }
                  },
                  applyMatch: async (id, body) => {
                    const data = { id, ...body }
                    window.applies.push(data)
                    return window.applyHandler ? unwrapFixture(await window.applyHandler(data)) : {}
                  },
                },
                metadata: {
                  createTrackSelection: async (data) => {
                    window.created.push(data)
                    if (window.createGate) await window.createGate
                    return window.createHandler
                      ? unwrapFixture(await window.createHandler(data))
                      : { selectionId: 's' + window.created.length, total: 100 }
                  },
                  loadTrackSelectionPage: async (data) => {
                    window.pages.push(data)
                    if (window.pageGate) await window.pageGate
                    return window.pageHandler
                      ? unwrapFixture(await window.pageHandler(data))
                      : { items: [], total: 0, offset: data.offset, nextOffset: null }
                  },
                },
              }
              export const normalizeApiError = (error) => {
                if (error instanceof MiuskApiError) return { status: error.status, error: { code: error.code, message: error.message, requestId: error.requestId } }
                return { status: 500, error: { code: 'INTERNAL_SERVER_ERROR', message: error instanceof Error ? error.message : 'error', requestId: null } }
              }
              export const toApiError = (error) => normalizeApiError(error).error
              export const formatApiError = (error) => formatLibraryError(toApiError(error))
              export const getApiClient = async () => mockClient
              export const callApi = async (fn) => {
                try { return await fn(mockClient) } catch (e) { throw new Error(formatApiError(e)) }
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
