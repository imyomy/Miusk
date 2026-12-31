import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const browser = process.env.CHROME_BIN ??
  ['chromium-browser', 'chromium', 'google-chrome'].map((name) => Bun.which(name)).find(Boolean)

const packageDir = join(import.meta.dir, '..')
const webDir = join(packageDir, '../../apps/web')

function resolveDependency(specifier: string) {
  for (const from of [packageDir, webDir]) {
    try {
      return Bun.resolveSync(specifier, from)
    } catch {}
  }
  throw new Error(`cannot resolve ${specifier} from @miusk/lyrics or @miusk/web`)
}

function decodeAttribute(value: string) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

test('word reveal applies the gradient and matches overrun to fade in both directions', async () => {
  if (!browser) {
    throw new Error(
      'word-reveal browser test requires Chromium (chromium-browser/chromium/google-chrome) or CHROME_BIN',
    )
  }

  const dir = await mkdtemp(join(tmpdir(), 'miusk-lyrics-word-reveal-'))
  try {
    const result = await Bun.build({
      entrypoints: [join(import.meta.dir, 'word-reveal.fixture.jsx')],
      outdir: dir,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{
        name: 'resolve-react-dom',
        setup(build) {
          build.onResolve({ filter: /^react-dom(?:\/.*)?$/ }, ({ path }) => ({
            path: resolveDependency(path),
          }))
        },
      }],
    })
    if (!result.success) {
      throw new Error(result.logs.map((log) => log.message).join('\n'))
    }

    const css = await Bun.file(join(import.meta.dir, '../src/style.css')).text()
    const html = join(dir, 'index.html')
    await Bun.write(
      html,
      `<!doctype html><meta charset="utf-8"><style>${css}\nhtml,body{margin:0}.miusk-lc{height:240px}</style><body><script src="word-reveal.fixture.js"></script></body>`,
    )
    const run = Bun.spawnSync(
      [
        browser,
        '--headless',
        '--disable-background-networking',
        `--user-data-dir=${dir}/profile`,
        '--virtual-time-budget=3000',
        '--dump-dom',
        pathToFileURL(html).href,
      ],
      { timeout: 15000 },
    )
    const dom = run.stdout.toString()
    const match = dom.match(/data-result="([^"]*)"/)
    const outcome = match ? decodeAttribute(match[1]) : 'no result reported'
    expect(outcome).toBe('passed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 20000)
