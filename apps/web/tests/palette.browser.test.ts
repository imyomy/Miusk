import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map(name => Bun.which(name)).find(Boolean)

async function dumpDom(args: string[], timeoutMs: number) {
  const child = Bun.spawn(args, { stdout: 'pipe', stderr: 'pipe' })
  let stdout = ''
  let stderr = ''
  let timedOut = false
  let stoppedAfterResult = false
  let done = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let finish!: (exitCode: number | null, signalCode: string | null) => void
  const output = new Promise<{
    stdout: string
    stderr: string
    timedOut: boolean
    stoppedAfterResult: boolean
    exitCode: number | null
    signalCode: string | null
  }>((resolve) => {
    finish = (exitCode, signalCode) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve({ stdout, stderr, timedOut, stoppedAfterResult, exitCode, signalCode })
    }
  })
  const read = async (stream: ReadableStream<Uint8Array> | undefined, append: (chunk: string) => void) => {
    if (!stream) return
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    try {
      while (true) {
        const { done: streamDone, value } = await reader.read()
        if (streamDone) break
        append(decoder.decode(value, { stream: true }))
      }
    } catch {
      // Process termination closes the pipes.
    }
  }
  void read(child.stdout, (chunk) => {
    stdout += chunk
    // Some Chrome headless builds write --dump-dom output and then hang on exit.
    // Stop the browser as soon as the result attribute is complete.
    if (/data-result="[^"]*"/.test(stdout)) {
      stoppedAfterResult = true
      finish(null, null)
    }
  })
  void read(child.stderr, (chunk) => {
    stderr += chunk
  })
  void child.exited.then((code) => finish(code, child.signalCode ?? null))
  timer = setTimeout(() => {
    timedOut = true
    finish(null, null)
  }, timeoutMs)
  const result = await output
  if (child.exitCode === null) {
    child.kill('SIGKILL')
    await Promise.race([child.exited, Bun.sleep(1000)])
  }
  return result
}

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
    const result = await dumpDom([
      chrome!, '--headless', '--disable-background-networking',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=5000',
      '--dump-dom', pathToFileURL(html).href,
    ], 15000)
    const diagnostics = [
      `exit=${result.exitCode} signal=${result.signalCode} timedOut=${result.timedOut} stoppedAfterResult=${result.stoppedAfterResult}`,
      `stderr=${result.stderr.trim().slice(-2000) || '<empty>'}`,
      `stdout=${result.stdout.slice(-2000) || '<empty>'}`,
    ].join('\n')
    expect(result.stdout.match(/data-result="([^"]+)"/)?.[1], diagnostics).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
