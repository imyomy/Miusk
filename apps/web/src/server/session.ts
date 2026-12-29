import {
  deleteCookie,
  getCookie,
  getRequestHeader,
  getRequestProtocol,
  setCookie,
} from '@tanstack/react-start/server'

export const AUTH_COOKIE_NAME = 'miusk_token'
export const REFRESH_COOKIE_NAME = 'miusk_refresh_token'
const DEVICE_COOKIE_NAME = 'miusk_device_id'

// Keep the browser installation across logouts; it never grants access.
export function getOrCreateDeviceId(): string {
  const saved = getCookie(DEVICE_COOKIE_NAME)
  if (saved && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(saved)) {
    return saved
  }
  const id = crypto.randomUUID()
  setCookie(DEVICE_COOKIE_NAME, id, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: shouldUseSecureCookie(),
    maxAge: 365 * 24 * 60 * 60,
  })
  return id
}

export function shouldUseSecureCookie(): boolean {
  const override = process.env.MIUSK_COOKIE_SECURE?.trim().toLowerCase()
  if (override === 'true' || override === '1') return true
  if (override === 'false' || override === '0') return false

  try {
    const forwardedProto = getRequestHeader('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase()
    if (forwardedProto) {
      return forwardedProto === 'https'
    }
    return getRequestProtocol() === 'https'
  } catch {
    return false
  }
}

export function getAuthToken(): string | undefined {
  return getCookie(AUTH_COOKIE_NAME)
}

export function getRefreshToken(): string | undefined {
  return getCookie(REFRESH_COOKIE_NAME)
}

export function setAuthCookies(
  accessToken: string,
  accessMaxAgeSeconds: number,
  refreshToken: string,
  refreshMaxAgeSeconds: number,
): void {
  const secure = shouldUseSecureCookie()
  setCookie(AUTH_COOKIE_NAME, accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure,
    maxAge: accessMaxAgeSeconds,
  })
  setCookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure,
    maxAge: refreshMaxAgeSeconds,
  })
}

export function clearAuthCookies(): void {
  const secure = shouldUseSecureCookie()
  const options = {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure,
  }
  deleteCookie(AUTH_COOKIE_NAME, options)
  deleteCookie(REFRESH_COOKIE_NAME, options)
}
