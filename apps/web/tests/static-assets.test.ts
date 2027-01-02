import { expect, test } from 'bun:test'
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { precompressDirectory } from '../scripts/precompress.mjs'
import { launchChromium } from './browser'

const caddyfilePath = fileURLToPath(new URL('../Caddyfile', import.meta.url))

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

function rawRequest(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      response.on('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks),
        })
      })
    })
    request.on('error', reject)
    request.end()
  })
}

test('precompress writes br and gzip sidecars only for compressible files above the threshold', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-precompress-'))
  try {
    const html = `<!doctype html>${'<p>miusk</p>'.repeat(200)}`
    const script = `console.log(${JSON.stringify('asset '.repeat(300))})`
    const png = Buffer.alloc(4096, 7)
    await writeFile(join(dir, 'index.html'), html)
    await mkdir(join(dir, 'assets'))
    await writeFile(join(dir, 'assets', 'app.js'), script)
    await writeFile(join(dir, 'small.txt'), 'tiny')
    await writeFile(join(dir, 'cover.png'), png)

    expect(await precompressDirectory(dir)).toBe(2)
    for (const [file, content] of [
      ['index.html', html],
      ['assets/app.js', script],
    ] as const) {
      const original = await readFile(join(dir, file))
      const brotli = await readFile(join(dir, `${file}.br`))
      const gzip = await readFile(join(dir, `${file}.gz`))
      expect(brotliDecompressSync(brotli).toString()).toBe(content)
      expect(gunzipSync(gzip).toString()).toBe(content)
      expect(original.toString()).toBe(content)
    }
    expect(await exists(join(dir, 'small.txt.br'))).toBe(false)
    expect(await exists(join(dir, 'cover.png.br'))).toBe(false)
    expect(await precompressDirectory(dir)).toBe(0)

    // Updating a source file regenerates stale sidecars instead of serving outdated bytes.
    const updatedHtml = `<!doctype html>${'<p>miusk-v2</p>'.repeat(200)}`
    await Bun.sleep(20)
    await writeFile(join(dir, 'index.html'), updatedHtml)
    expect(await precompressDirectory(dir)).toBe(1)
    expect(brotliDecompressSync(await readFile(join(dir, 'index.html.br'))).toString()).toBe(updatedHtml)
    expect(gunzipSync(await readFile(join(dir, 'index.html.gz'))).toString()).toBe(updatedHtml)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Caddyfile proxies only /api, serves health, precompressed assets and SPA deep links without access logs', async () => {
  const caddyfile = await readFile(caddyfilePath, 'utf8')
  expect(caddyfile).toContain('handle /healthz')
  expect(caddyfile).toContain('handle /api/*')
  expect(caddyfile).toContain('reverse_proxy {$MIUSK_API_UPSTREAM:miusk:8080}')
  expect(caddyfile).toContain('header_up X-Forwarded-For {client_ip}')
  expect(caddyfile).not.toContain('flush_interval')
  expect(caddyfile).toContain('trusted_proxies static {$MIUSK_WEB_TRUSTED_PROXIES}')
  expect(caddyfile).toContain('trusted_proxies_strict')
  expect(caddyfile).toContain('precompressed br gzip')
  expect(caddyfile).toContain('try_files {path} /index.html')
  expect(caddyfile).toContain('log default')
  expect(caddyfile).toContain('request>uri regexp')
})

test('Workers Static Assets config stays assets-only with SPA fallback and ignored sidecars/secrets', async () => {
  const raw = await readFile(new URL('../../../wrangler.jsonc', import.meta.url), 'utf8')
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '')) as {
    name?: string
    main?: string
    assets?: { directory?: string; not_found_handling?: string }
  }
  expect(config.name).toBe('miusk')
  expect(config.main).toBeUndefined()
  expect(config.assets?.directory).toBe('./apps/web/dist')
  expect(config.assets?.not_found_handling).toBe('single-page-application')

  const ignore = await readFile(new URL('../public/.assetsignore', import.meta.url), 'utf8')
  for (const pattern of ['*.br', '*.gz', '*.map', '.env', '.env.*', '*.pem', '*.key', '*.db']) {
    expect(ignore.split(/\r?\n/)).toContain(pattern)
  }
})

test('vercel.json hosts the static SPA without API proxying and with cache headers', async () => {
  const config = JSON.parse(await readFile(new URL('../../../vercel.json', import.meta.url), 'utf8')) as {
    framework?: string | null
    installCommand?: string
    buildCommand?: string
    outputDirectory?: string
    rewrites?: { source?: string; destination?: string }[]
    headers?: { source: string; headers: { key: string; value: string }[] }[]
  }
  expect(config.framework).toBeNull()
  expect(config.installCommand).toBe('bun install --frozen-lockfile --filter @miusk/web')
  expect(config.buildCommand).toBe('bun --filter @miusk/web build:vite && rm -f apps/web/dist/.assetsignore')
  expect(config.outputDirectory).toBe('apps/web/dist')

  // The only rewrite is the SPA fallback: it never captures backend paths or root-level static files.
  const [rewrite] = config.rewrites ?? []
  expect(rewrite?.destination).toBe('/index.html')
  const spaRoute = new RegExp(`^${rewrite?.source}$`)
  for (const path of ['/', '/tracks', '/albums/abc-123', '/albums/track.v1']) {
    expect(spaRoute.test(path)).toBe(true)
  }
  for (const path of [
    '/api', '/api/info', '/rest/ping', '/health', '/openapi', '/swagger',
    '/assets/missing.js', '/missing.css', '/_vercel/insights/script.js',
  ]) {
    expect(spaRoute.test(path)).toBe(false)
  }

  const cacheControl = (source: string) =>
    config.headers?.find((rule) => rule.source === source)?.headers.find((h) => h.key === 'Cache-Control')?.value
  expect(cacheControl('/assets/(.*)')).toBe('public, max-age=31536000, immutable')
  expect(cacheControl('/(favicon\\.ico|favicon\\.svg|apple-touch-icon\\.png|icon-.*\\.png)')).toBe('public, max-age=3600')
  expect(cacheControl('/(index\\.html|sw\\.js|offline\\.html|manifest\\.webmanifest)')).toBe('no-cache')
})

const caddy = Bun.which('caddy')

test.skipIf(!caddy)('Caddy serves precompressed static assets, health, SPA fallback, uncached failures and redacted error logs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-caddy-'))
  const root = join(dir, 'srv')
  await mkdir(join(root, 'assets'), { recursive: true })
  await mkdir(join(dir, 'config'))
  await mkdir(join(dir, 'data'))
  const html = `<!doctype html>${'<p>miusk</p>'.repeat(200)}`
  const script = `console.log(${JSON.stringify('asset '.repeat(300))})`
  await writeFile(join(root, 'index.html'), html)
  await writeFile(join(root, 'assets', 'app.js'), script)
  await writeFile(join(root, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  await writeFile(`${join(root, 'index.html')}.br`, brotliCompressSync(Buffer.from(html)))
  await writeFile(`${join(root, 'index.html')}.gz`, gzipSync(Buffer.from(html)))
  await writeFile(`${join(root, 'assets', 'app.js')}.br`, brotliCompressSync(Buffer.from(script)))
  await writeFile(`${join(root, 'assets', 'app.js')}.gz`, gzipSync(Buffer.from(script)))

  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port
  const base = `http://127.0.0.1:${port}`
  const upstream = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      return new Response('upstream', {
        status: request.url.endsWith('/failure') ? 502 : 200,
        headers: { 'Cache-Control': 'private, max-age=3600' },
      })
    },
  })
  probe.stop(true)
  const caddyProcess = Bun.spawn(
    [caddy!, 'run', '--config', caddyfilePath, '--adapter', 'caddyfile'],
    {
      env: {
        ...process.env,
        XDG_CONFIG_HOME: join(dir, 'config'),
        XDG_DATA_HOME: join(dir, 'data'),
        HOME: join(dir, 'data'),
        MIUSK_WEB_PORT: String(port),
        MIUSK_WEB_ROOT: root,
        MIUSK_WEB_TRUSTED_PROXIES: '',
        MIUSK_API_UPSTREAM: `127.0.0.1:${upstream.port}`,
        MIUSK_VERSION: 'test-version',
      },
      stdout: 'ignore',
      stderr: 'pipe',
    },
  )
  let logText = ''
  const decoder = new TextDecoder()
  const stderr = caddyProcess.stderr
  const logReader = typeof stderr === 'object' && stderr !== null && 'getReader' in stderr
    ? stderr.getReader()
    : null
  const readingLogs = logReader
    ? (async () => {
        try {
          while (true) {
            const { done, value } = await logReader.read()
            if (done) break
            logText += decoder.decode(value, { stream: true })
          }
        } catch {
          // Process exit closes the pipe.
        }
      })()
    : Promise.resolve()
  try {
    let ready = false
    for (let i = 0; i < 100; i++) {
      try {
        const response = await fetch(`${base}/healthz`)
        if (response.ok) {
          ready = true
          break
        }
      } catch {
        // Caddy is still starting.
      }
      await Bun.sleep(50)
    }
    if (!ready) {
      throw new Error(`Caddy did not start: ${logText}`)
    }

    const health = await fetch(`${base}/healthz`)
    expect(health.headers.get('cache-control')).toBe('no-store')
    expect(health.headers.get('content-type')).toContain('application/json')
    expect(await health.json()).toEqual({
      status: 'UP',
      service: 'miusk-web',
      version: 'test-version',
    })

    const deep = await rawRequest(`${base}/tracks/deep-link`)
    expect(deep.status).toBe(200)
    expect(deep.body.toString()).toBe(html)
    expect(String(deep.headers['cache-control'])).toBe('no-cache')

    const identity = await rawRequest(`${base}/`, { 'Accept-Encoding': 'identity' })
    expect(identity.status).toBe(200)
    expect(identity.headers['content-encoding']).toBeUndefined()
    expect(identity.body.toString()).toBe(html)

    const brotli = await rawRequest(`${base}/`, { 'Accept-Encoding': 'br' })
    expect(brotli.headers['content-encoding']).toBe('br')
    expect(brotliDecompressSync(brotli.body).toString()).toBe(html)
    expect(String(brotli.headers.vary)).toContain('Accept-Encoding')

    const asset = await rawRequest(`${base}/assets/app.js`, { 'Accept-Encoding': 'gzip' })
    expect(asset.status).toBe(200)
    expect(asset.headers['content-encoding']).toBe('gzip')
    expect(gunzipSync(asset.body).toString()).toBe(script)
    expect(String(asset.headers['cache-control'])).toBe(
      'public, max-age=31536000, immutable',
    )

    const ranged = await rawRequest(`${base}/`, {
      'Accept-Encoding': 'identity',
      Range: 'bytes=0-9',
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers['content-encoding']).toBeUndefined()
    expect(String(ranged.headers['content-range'])).toMatch(/^bytes 0-9\//)
    expect(ranged.body.toString()).toBe('<!doctype ')

    const icon = await rawRequest(`${base}/favicon.svg`)
    expect(icon.status).toBe(200)
    expect(String(icon.headers['cache-control'])).toBe('public, max-age=3600')

    // Missing static resources and reserved backend paths return 404, never index.html.
    for (const missingPath of [
      '/missing.css', '/assets/', '/assets/missing.js', '/icon-missing.png',
      '/api', '/rest/ping', '/health', '/openapi',
    ]) {
      const res = await rawRequest(`${base}${missingPath}`)
      expect(res.status).toBe(404)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body.toString()).not.toContain('miusk')
    }

    const success = await rawRequest(`${base}/api/success`)
    expect(success.status).toBe(200)
    expect(success.headers['cache-control']).toBe('private, max-age=3600')
    const failure = await rawRequest(`${base}/api/failure`)
    expect(failure.status).toBe(502)
    expect(failure.headers['cache-control']).toBe('no-store')
    await upstream.stop(true)

    // Connection failures log an error, but filter ticket paths, query values and credentials.
    const failedTicket = await fetch(
      `${base}/api/v1/playback/miusk-dummy-should-not-appear?token=secret-value`,
      {
        headers: {
          Authorization: 'Bearer secret-token',
          Cookie: 'session=secret-cookie',
        },
      },
    )
    expect(failedTicket.status).toBe(502)
    expect(failedTicket.headers.get('cache-control')).toBe('no-store')
    const failedQuery = await fetch(`${base}/api/v1/tracks?secret-param=hidden-value`)
    expect(failedQuery.status).toBe(502)
    expect(failedQuery.headers.get('cache-control')).toBe('no-store')
    for (let i = 0; i < 100; i++) {
      if (
        logText.includes('/api/v1/playback/<redacted>') &&
        logText.includes('/api/v1/tracks?<redacted>')
      ) break
      await Bun.sleep(20)
    }
    expect(logText).toContain('http.log.error')
    expect(logText).toContain('/api/v1/playback/<redacted>')
    expect(logText).toContain('/api/v1/tracks?<redacted>')
    expect(logText).not.toContain('miusk-dummy-should-not-appear')
    expect(logText).not.toContain('secret-value')
    expect(logText).not.toContain('secret-token')
    expect(logText).not.toContain('secret-cookie')
    expect(logText).not.toContain('secret-param')
    expect(logText).not.toContain('hidden-value')
    expect(logText).not.toContain('http.log.access')
    expect(logText).toContain('serving initial configuration')

    await writeFile(join(root, 'lazy.html'), '<body><script src="/assets/lazy.js"></script>')
    const browser = await launchChromium()
    try {
      const context = await browser.newContext()
      async function loadLazyScript() {
        const page = await context.newPage()
        const [script] = await Promise.all([
          page.waitForResponse(`${base}/assets/lazy.js`),
          page.goto(`${base}/lazy.html`),
        ])
        return { status: script.status(), loaded: await page.evaluate(() => document.body.dataset.loaded) }
      }

      expect((await loadLazyScript()).status).toBe(404)
      await writeFile(join(root, 'assets/lazy.js'), 'document.body.dataset.loaded = "yes"')
      expect(await loadLazyScript()).toEqual({ status: 200, loaded: 'yes' })
    } finally {
      await browser.close()
    }
  } finally {
    await upstream.stop(true)
    try {
      caddyProcess.kill()
    } catch {
      // Already exited.
    }
    await readingLogs
    await rm(dir, { recursive: true, force: true })
  }
})
