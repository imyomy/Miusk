import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APP_HOST, APP_ORIGIN, APP_SCHEME, resolveStaticAsset, serveAppRequest } from './protocol'

const root = mkdtempSync(join(tmpdir(), 'miusk-protocol-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const dist = join(root, 'dist')
mkdirSync(join(dist, 'assets'), { recursive: true })
writeFileSync(join(dist, 'index.html'), 'app shell')
writeFileSync(join(dist, 'assets', '曲 目.JS'), 'script')
writeFileSync(join(root, 'secret'), 'outside')
const resolve = (path: string) => resolveStaticAsset(dist, path)

test('root and missing extensionless routes serve the SPA', () => {
  for (const path of ['', '/', '/albums/42', '/artist.v2/tracks/']) {
    expect(resolve(path)).toEqual({
      kind: 'file', filePath: join(dist, 'index.html'), contentType: 'text/html; charset=utf-8',
    })
  }
  expect(resolveStaticAsset(join(dist, 'assets'), '/route')).toEqual({ kind: 'not-found' })
})

test('regular files take precedence, including extensionless and unknown types', () => {
  for (const name of ['LICENSE', 'data.bin']) {
    const filePath = join(dist, name)
    writeFileSync(filePath, 'data')
    expect(resolve('/' + name)).toEqual({ kind: 'file', filePath, contentType: 'application/octet-stream' })
  }
  expect(resolve('/assets/' + encodeURIComponent('曲 目.JS'))).toEqual({
    kind: 'file', filePath: join(dist, 'assets', '曲 目.JS'), contentType: 'text/javascript; charset=utf-8',
  })
})

test('asset MIME types', () => {
  const types = {
    html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
    json: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json; charset=utf-8',
    svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', webp: 'image/webp',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  }
  for (const [ext, contentType] of Object.entries(types)) {
    const filePath = join(dist, 'file.' + ext)
    writeFileSync(filePath, '')
    expect(resolve('/file.' + ext)).toEqual({ kind: 'file', filePath, contentType })
  }
})

test('rejects missing files, directories, malformed URIs, NULs and traversal', () => {
  for (const path of [
    '/assets', '/missing.js', '/deep/missing%2Ecss', '/%', '/%FF', '/bad\0path', '/%00',
    '/../secret', '/assets/../../secret', '/%2e%2E/secret', '/..%2fsecret',
    '/missing%2F..%2Fsecret', '/..\\secret', '/%2e.%5csecret', '/C:/secret',
  ]) expect(resolve(path)).toEqual({ kind: 'not-found' })
})

test('rejects symlink escapes through files and directories', () => {
  symlinkSync(join(root, 'secret'), join(dist, 'link'))
  symlinkSync(root, join(dist, 'outside'), 'junction')
  expect(resolve('/link')).toEqual({ kind: 'not-found' })
  expect(resolve('/outside/secret')).toEqual({ kind: 'not-found' })
})

test('only GET and HEAD on the app host serve content', async () => {
  expect([APP_SCHEME, APP_HOST, APP_ORIGIN]).toEqual(['miusk', 'app', 'miusk://app'])
  const serve = (url: string, method = 'GET') => serveAppRequest(dist, new Request(url, { method }))
  const get = await serve('miusk://app/tracks?query=test.js')
  expect(get.status).toBe(200)
  expect(await get.text()).toBe('app shell')
  const head = await serve('miusk://app/', 'HEAD')
  expect(head.status).toBe(200)
  expect(head.headers.get('content-type')).toBe('text/html; charset=utf-8')
  expect(head.body).toBeNull()
  expect((await serve('miusk://app/', 'POST')).status).toBe(405)
  for (const url of ['miusk://app.evil/', 'miusk://app:80/', 'https://app/', 'miusk://app/no.js']) {
    expect((await serve(url)).status).toBe(404)
  }
})
