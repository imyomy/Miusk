import { expect, test } from 'bun:test'
import { formatLibraryError } from '@miusk/shared'
import { mediaSample, errors } from './media.samples'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

test('shared writeback responses keep conflicts and recovery instructions distinct', () => {
  expect(formatLibraryError(errors.conflict)).toContain('重新加载')
  expect(formatLibraryError(errors.recovery)).toContain('.miusk-123.bak')
  expect(formatLibraryError(errors.failure)).toContain('写回失败')
  expect(formatLibraryError(errors.readonly)).toContain('可写')
  expect(formatLibraryError(errors.datePrecision)).toContain('完整日期或年份')
  expect(formatLibraryError(errors.commentAmbiguous)).toContain('多个无法区分')
  expect(formatLibraryError(errors.commentProtected)).toContain('已保护')
})

test.skipIf(!chrome)('entity profiles, album covers, lyric restore, offset preview and media writeback', async () => {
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
          build.onResolve({ filter: /^(~icons\/|@tanstack\/react-router$|@\/components\/ui\/toast$|@\/api\/client$|@\/api\/use-connection$|@\/api\/media$)/ },
            ({ path }) => ({ path, namespace: 'stub' }))
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              import { formatLibraryError } from '@miusk/shared'
              import { MiuskApiError } from '@miusk/api-client'
              export default () => null
              export const useRouter = () => ({ invalidate() {} })
              export const useApiClient = () => null
              export const getImageUrlStore = () => ({ artwork: () => ({ url: Promise.resolve(''), release() {} }), avatar: async () => ({ url: '', release() {} }), matchCover: async () => ({ url: '', release() {} }), releaseAll() {} })
              export const clearImageUrlStore = () => {}
              export const toastManager = { add(toast) { window.toast = toast } }
              window.errors = ${JSON.stringify(errors)}
              const save = async (data) => {
                window.saved = data
                if (window.failure) throw new MiuskApiError({ status: 400, code: window.failure.code, message: window.failure.message })
                return data.fields ? { backup: '.miusk-1.bak' } : {}
              }
              const mockClient = {
                metadata: {
                  loadMedia: async () => ({ ...${JSON.stringify(mediaSample)}, ...window.media }),
                  loadProfile: async (kind) => ({
                    revision: 2, preview: 'a'.repeat(64), trackCount: 1,
                    tracks: [{ id: '1', title: 'Song', artist: 'Singer', disc: 2 }],
                    ...(kind === 'albums' ? {
                      values: { title: 'Edition', sortTitle: 'Edition', releaseDate: '2023' },
                      originals: { title: 'Original' }, lockedFields: ['title'],
                    } : {
                      values: { name: 'Singer', aliases: '', biography: '' }, originals: {}, lockedFields: [],
                    }),
                  }),
                  saveProfile: async (kind, id, body) => save({ kind, id, ...body }),
                  saveCover: async (id, body) => save({ id, ...body }),
                  saveLyrics: async (id, body) => save({ id, ...body }),
                  writeTags: async (id, body) => save({ id, ...body }),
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
    await Bun.write(html, '<body><script src="media.fixture.js"></script></body>')
    const result = Bun.spawnSync([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=10000',
      '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 10000 })
    expect(result.stdout.toString().match(/data-result="([^"]+)"/)?.[1]).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15000)
