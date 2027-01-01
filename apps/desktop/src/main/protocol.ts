import { lstatSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

export const APP_SCHEME = 'miusk'
export const APP_HOST = 'app'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

type Asset = { kind: 'file'; filePath: string; contentType: string } | { kind: 'not-found' }
const missing = { kind: 'not-found' } as const

export function resolveStaticAsset(distDir: string, pathname: string): Asset {
  try {
    const decoded = decodeURIComponent(pathname)
    const parts = decoded.split('/').filter(Boolean)
    if (/[\0\\:]/.test(decoded) || parts.includes('..')) return missing

    // Never follow links, including links in parent directories.
    if (!parts.length) parts.push('index.html')
    let filePath = distDir
    let stat
    for (const part of parts) {
      filePath = join(filePath, part)
      stat = lstatSync(filePath, { throwIfNoEntry: false })
      if (!stat) {
        if (extname(decoded)) return missing
        return resolveStaticAsset(distDir, '/index.html')
      }
      if (stat.isSymbolicLink()) return missing
    }
    if (!stat?.isFile()) return missing
    return {
      kind: 'file',
      filePath,
      contentType: contentTypes[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
    }
  } catch {
    return missing
  }
}

export async function serveAppRequest(distDir: string, request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.protocol !== APP_SCHEME + ':' || url.host !== APP_HOST || url.username || url.password) {
    return new Response(null, { status: 404 })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const asset = resolveStaticAsset(distDir, url.pathname)
  if (asset.kind === 'not-found') return new Response(null, { status: 404 })
  const body = request.method === 'HEAD' ? null : await readFile(asset.filePath)
  return new Response(body, { headers: { 'Content-Type': asset.contentType } })
}

export function registerAppProtocol(distDir: string) {
  const { protocol } = require('electron') as typeof import('electron')
  protocol.handle(APP_SCHEME, request => serveAppRequest(distDir, request))
}
