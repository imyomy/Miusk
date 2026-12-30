const SUPPORTED_ENCODINGS = ['br', 'gzip']

const COMPRESSIBLE_CONTENT_TYPE =
  /^(?:text\/(?!event-stream)|application\/(?:json|javascript|ecmascript|xml|manifest\+json)|image\/svg\+xml)/i

export function parseAcceptEncoding(headerValue) {
  const qualities = new Map()
  if (!headerValue) return qualities
  for (const part of headerValue.split(',')) {
    const [rawToken, ...params] = part.trim().split(';')
    const token = rawToken.trim().toLowerCase()
    if (!token) continue
    let quality = 1
    for (const param of params) {
      const [key, value] = param.trim().split('=')
      if (key?.trim().toLowerCase() === 'q') {
        const parsed = Number(value)
        quality = Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, 1) : 0
      }
    }
    qualities.set(token, quality)
  }
  return qualities
}

function qualityFor(qualities, name) {
  if (qualities.has(name)) return qualities.get(name)
  return qualities.get('*') ?? 0
}

export function negotiateEncodings(headerValue) {
  const qualities = parseAcceptEncoding(headerValue)
  const ranked = SUPPORTED_ENCODINGS
    .map((name, order) => ({ name, order, quality: qualityFor(qualities, name) }))
    .filter(entry => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.order - b.order)
  if (ranked.length === 0) return []
  // An explicit identity preference/tie must win over compression.
  if (qualities.has('identity') && qualities.get('identity') >= ranked[0].quality) return []
  return ranked.map(entry => entry.name)
}

export function negotiateEncoding(headerValue) {
  return negotiateEncodings(headerValue)[0] ?? null
}

export function isCompressibleContentType(value) {
  if (!value) return false
  return COMPRESSIBLE_CONTENT_TYPE.test(value.trim())
}

export function appendVary(headerValue, token) {
  const items = (headerValue ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (items.some(item => item.toLowerCase() === token.toLowerCase())) return headerValue ?? token
  return [...items, token].join(', ')
}

export function isCompressibleStaticResponse({ rangeHeader, contentType }) {
  if (rangeHeader) return false
  return isCompressibleContentType(contentType)
}

export function isCompressibleResponse({ method, requestHeaders, status, responseHeaders }) {
  if (method === 'HEAD') return false
  if (!status || status < 200 || status === 204 || status === 304 || status === 206) return false
  if (requestHeaders?.get?.('range')) return false
  if (responseHeaders.has('content-encoding')) return false
  if (responseHeaders.has('content-range')) return false
  if (responseHeaders.get('content-length') === '0') return false
  const cacheControl = responseHeaders.get('cache-control')
  if (cacheControl && cacheControl.toLowerCase().includes('no-transform')) return false
  return isCompressibleContentType(responseHeaders.get('content-type'))
}
