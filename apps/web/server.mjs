import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import { isIP } from 'node:net'
import path from 'node:path'
import { Readable, pipeline } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { constants as zlibConstants, createBrotliCompress, createGzip } from 'node:zlib'
import {
  appendVary,
  isCompressibleContentType,
  isCompressibleResponse,
  isCompressibleStaticResponse,
  negotiateEncoding,
  negotiateEncodings,
} from './server-compression.mjs'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const clientDir = path.resolve(rootDir, 'dist/client')
const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '0.0.0.0'
const version = process.env.MIUSK_VERSION || '0.1.0-alpha.1'

const trustedProxies = new Set(
  (process.env.MIUSK_WEB_TRUSTED_PROXIES || '').split(',').map(ip => ip.trim()).filter(Boolean),
)
for (const ip of trustedProxies) {
  if (!isIP(ip)) throw new Error('MIUSK_WEB_TRUSTED_PROXIES requires literal IP addresses')
}

const { default: startServer } = await import('./dist/server/server.js')

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
}

function cacheControlFor(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  if (
    pathname === '/sw.js' ||
    pathname === '/offline.html' ||
    pathname === '/manifest.webmanifest'
  ) {
    return 'no-cache'
  }
  return 'public, max-age=3600'
}

async function resolveStaticFile(pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null

  const absolute = path.resolve(clientDir, `.${decoded}`)
  if (absolute !== clientDir && !absolute.startsWith(`${clientDir}${path.sep}`)) {
    return null
  }

  try {
    const info = await stat(absolute)
    if (!info.isFile()) return null
    return { absolute, info }
  } catch {
    return null
  }
}

async function serveStatic(req, res, pathname, file) {
  const ext = path.extname(file.absolute).toLowerCase()
  const type = CONTENT_TYPES[ext] || 'application/octet-stream'
  const compressible = isCompressibleContentType(type)
  const allowPrecompressed = isCompressibleStaticResponse({
    rangeHeader: req.headers.range,
    contentType: type,
  })
  res.statusCode = 200
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', cacheControlFor(pathname))
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (compressible) res.setHeader('Vary', appendVary(undefined, 'Accept-Encoding'))

  let servedFile = file.absolute
  let servedSize = file.info.size
  if (allowPrecompressed) {
    for (const encoding of negotiateEncodings(req.headers['accept-encoding'])) {
      const suffix = encoding === 'br' ? '.br' : '.gz'
      const candidate = `${file.absolute}${suffix}`
      try {
        const compressed = await stat(candidate)
        if (compressed.isFile()) {
          servedFile = candidate
          servedSize = compressed.size
          res.setHeader('Content-Encoding', encoding)
          break
        }
      } catch {
        // Build-time precompressed sibling is absent; try the next encoding.
      }
    }
  }

  res.setHeader('Content-Length', servedSize)
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(servedFile).on('error', () => res.destroy()).pipe(res)
}

function buildRequestUrl(req, headers) {
  const forwardedProto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const proto = forwardedProto || 'http'
  const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const hostHeader = forwardedHost || req.headers.host || `localhost:${port}`
  return `${proto}://${hostHeader}${req.url || '/'}`
}

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

  if (url.pathname === '/healthz') {
    const body = JSON.stringify({ status: 'UP', service: 'miusk-web', version })
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
    return
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    const file = await resolveStaticFile(url.pathname)
    if (file) {
      await serveStatic(req, res, url.pathname, file)
      return
    }
  }

  const controller = new AbortController()
  const abort = () => controller.abort()
  req.once('aborted', abort)
  res.once('close', () => {
    if (!res.writableEnded) abort()
  })

  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item)
    } else {
      headers.append(name, value)
    }
  }

  // Trust one ingress hop. Discard any client-supplied prefix before the BFF
  // constructs a fresh X-Forwarded-For header for Ktor.
  const peer = req.socket.remoteAddress
  const trusted = trustedProxies.has(peer)
  const forwarded = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  headers.delete('x-forwarded-for')
  if (!trusted) {
    headers.delete('x-forwarded-host')
    headers.delete('x-forwarded-proto')
  }

  const init = {
    method: req.method,
    headers,
    signal: controller.signal,
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = Readable.toWeb(req)
    init.duplex = 'half'
  }

  const request = new Request(buildRequestUrl(req, headers), init)
  // TanStack Start reads request.ip for getRequestIP({ xForwardedFor: false }).
  request.ip = trusted && isIP(forwarded) ? forwarded : peer
  const response = await startServer.fetch(request)

  const compressible = isCompressibleResponse({
    method: req.method,
    requestHeaders: headers,
    status: response.status,
    responseHeaders: response.headers,
  })
  const compression = compressible ? negotiateEncoding(req.headers['accept-encoding']) : null

  res.statusCode = response.status
  for (const [name, value] of response.headers) {
    if (name.toLowerCase() === 'set-cookie') continue
    if (compression && (name.toLowerCase() === 'content-length' || name.toLowerCase() === 'vary')) continue
    res.setHeader(name, value)
  }
  if (compressible) {
    const vary = response.headers.get('vary')
    res.setHeader('Vary', appendVary(vary, 'Accept-Encoding'))
  }
  if (compression) {
    res.removeHeader('Content-Length')
    res.setHeader('Content-Encoding', compression)
  }
  const cookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : []
  if (cookies.length > 0) res.setHeader('set-cookie', cookies)

  if (req.method === 'HEAD' || !response.body) {
    await response.body?.cancel()
    res.end()
    return
  }

  const body = Readable.fromWeb(response.body)
  res.on('close', () => {
    if (!res.writableEnded && !body.destroyed) body.destroy()
  })
  if (compression) {
    const compressor = compression === 'br'
      ? createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
      : createGzip()
    pipeline(body, compressor, res, (error) => {
      if (error && !res.writableEnded) res.destroy()
    })
    return
  }
  body.on('error', () => {
    if (!res.writableEnded) res.destroy()
  })
  body.pipe(res)
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    if (controllerAborted(error)) {
      if (!res.writableEnded) res.destroy()
      return
    }
    console.error('[miusk-web] Request failed:', req.method, req.url, error)
    if (res.headersSent) {
      res.destroy()
      return
    }
    res.writeHead(500, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify({ code: 'INTERNAL_SERVER_ERROR', message: 'Web server error' }))
  })
})

function controllerAborted(error) {
  return error?.name === 'AbortError'
}

server.listen(port, host, () => {
  console.log(`[miusk-web] listening on http://${host}:${port} (version ${version})`)
})

function shutdown() {
  server.close(() => process.exit(0))
  server.closeIdleConnections?.()
  setTimeout(() => process.exit(0), 10_000).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
