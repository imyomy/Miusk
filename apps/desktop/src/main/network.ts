import type { HeadersReceivedResponse, OnBeforeSendHeadersListenerDetails, Session } from 'electron'

import { probeServer, type ProbeFetch } from '@miusk/api-client'

interface NetworkOptions {
  fetch: ProbeFetch
  getRendererOrigin: () => string
  getMainWebContentsId: () => number | null
  userAgent: string
}

interface PendingRequest {
  origin: string
  method: string
  reqHeaders?: string
  reqMethod?: string
}

type RequestDetails = Pick<OnBeforeSendHeadersListenerDetails, 'url' | 'webContentsId' | 'method' | 'requestHeaders'>

export function prepareRequest(details: RequestDetails, origin: string, mainId: number | null) {
  if (mainId === null || details.webContentsId !== mainId || !origin || origin === 'null') return
  const url = new URL(details.url)
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin === origin) return

  const requestHeaders: Record<string, string> = {}
  const pending: PendingRequest = { origin, method: details.method }
  let matched = false
  for (const [key, value] of Object.entries(details.requestHeaders)) {
    const name = key.toLowerCase()
    if (name === 'origin') {
      if (value !== origin) return
      matched = true
      continue
    }
    if (name === 'referer') continue
    if (name === 'access-control-request-headers') pending.reqHeaders = value
    if (name === 'access-control-request-method') pending.reqMethod = value
    requestHeaders[key] = value
  }
  if (matched) return { requestHeaders, pending }
}

const exposed = 'Content-Length, Content-Range, Accept-Ranges, ETag, Cache-Control, X-Request-Id, X-Miusk-Delivery, X-Miusk-Output-Rate, X-Miusk-Source-Hash'

export function prepareResponse(
  pending: PendingRequest,
  status: number,
  headers: Record<string, string[]> = {},
): HeadersReceivedResponse {
  if (status >= 300 && status < 400) return {}

  const responseHeaders = Object.fromEntries(
    Object.entries(headers).filter(([key]) => !key.toLowerCase().startsWith('access-control-')),
  )
  responseHeaders['Access-Control-Allow-Origin'] = [pending.origin]
  if (pending.method === 'OPTIONS' && pending.reqMethod) {
    responseHeaders['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS']
    responseHeaders['Access-Control-Allow-Headers'] = [
      pending.reqHeaders || 'Authorization, Content-Type, Accept, Range, If-None-Match, If-Modified-Since',
    ]
    responseHeaders['Access-Control-Max-Age'] = ['600']
    if (status === 401 || status === 403 || status === 404 || status === 405) {
      for (const key of Object.keys(responseHeaders)) {
        if (/^(content-length|transfer-encoding)$/i.test(key)) delete responseHeaders[key]
      }
      return { responseHeaders, statusLine: 'HTTP/1.1 204 No Content' }
    }
  } else {
    responseHeaders['Access-Control-Expose-Headers'] = [exposed]
  }
  return { responseHeaders }
}

const maxPending = 1024

export function setupDesktopNetwork(session: Session, options: NetworkOptions) {
  session.setUserAgent(options.userAgent)
  const pending = new Map<number, PendingRequest>()
  let apiPrefix: string | null = null
  let generation = 0
  function reset() {
    generation++
    apiPrefix = null
    pending.clear()
  }
  async function probe(input: string) {
    reset()
    const attempt = generation
    const result = await probeServer(input, { fetch: options.fetch })
    if (generation === attempt && result.status === 'compatible') {
      apiPrefix = result.baseUrl + '/api/v' + result.apiMajorVersion + '/'
    }
    return result
  }

  const filter = { urls: ['http://*/*', 'https://*/*'] }
  const { webRequest } = session
  webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    pending.delete(details.id)
    // Electron supplies canonical URLs. Include the trailing slash to isolate proxy subpaths.
    if (!apiPrefix || !details.url.startsWith(apiPrefix)) return callback({})
    const prepared = prepareRequest(details, options.getRendererOrigin(), options.getMainWebContentsId())
    if (!prepared) return callback({})
    if (pending.size >= maxPending) pending.delete(pending.keys().next().value!)
    pending.set(details.id, prepared.pending)
    callback({ requestHeaders: prepared.requestHeaders })
  })
  webRequest.onHeadersReceived(filter, (details, callback) => {
    const request = pending.get(details.id)
    pending.delete(details.id)
    callback(request ? prepareResponse(request, details.statusCode, details.responseHeaders) : {})
  })
  webRequest.onCompleted(filter, ({ id }) => pending.delete(id))
  webRequest.onErrorOccurred(filter, ({ id }) => pending.delete(id))
  return { probe, reset }
}
