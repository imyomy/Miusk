import type { ApiRequest, MiuskTransport } from '@miusk/api-client'
import { authenticatedKtorFetch } from './authed-ktor'
import { ktorFetch } from './ktor-client'

// 无状态适配：每次请求都通过 authenticatedKtorFetch 读取当前请求的 Cookie 并续期，
// 不保存用户、令牌或会话状态，也不改变 runAuthed / ApiResult / Zod 的既有边界。
export const webApiTransport: MiuskTransport = {
  request<T>(request: ApiRequest): Promise<T> {
    return authenticatedKtorFetch<T>(request.path, {
      method: request.method,
      body: request.body,
      signal: request.signal,
      timeoutMs: request.timeoutMs,
    })
  },
}

// 公开认证端点不携带 Cookie 中的访问令牌，也不触发续期。
export const webPublicApiTransport: MiuskTransport = {
  request<T>(request: ApiRequest): Promise<T> {
    return ktorFetch<T>(request.path, {
      method: request.method,
      body: request.body,
      signal: request.signal,
      timeoutMs: request.timeoutMs,
    })
  },
}
