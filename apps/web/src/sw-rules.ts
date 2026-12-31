export interface SwRequestInfo {
  method: string
  mode?: string
  headers?: { has(name: string): boolean }
}

export function isProtectedPath(pathname: string): boolean {
  return pathname
    .split('/')
    .some((segment) => segment === 'api' || segment === 'playback')
}

export function isNetworkOnlyRequest(request: SwRequestInfo, url: URL): boolean {
  return (
    request.mode === 'navigate' ||
    isProtectedPath(url.pathname) ||
    Boolean(request.headers?.has('authorization')) ||
    Boolean(request.headers?.has('range'))
  )
}

export function isCacheableStaticAsset(
  request: SwRequestInfo,
  url: URL,
  origin: string,
): boolean {
  if (request.method !== 'GET') return false
  if (url.origin !== origin) return false
  if (isNetworkOnlyRequest(request, url)) return false
  return url.pathname.split('/').includes('assets')
}
