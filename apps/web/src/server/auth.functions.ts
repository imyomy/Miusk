import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type {
  AdminCreateUserRequest,
  AdminUpdateUserRequest,
  ApiErrorResponse,
  ApiKeyInfoResponse,
  AuditLogResponse,
  AuthStatusResponse,
  CreatedApiKeyResponse,
  MessageResponse,
  RevokeSessionsResponse,
  SessionInfoResponse,
  SubsonicCredentialStatusResponse,
  SubsonicPasswordResponse,
  UserProfileResponse,
} from '@miusk/shared'
import { createAuthApi } from '@miusk/api-client'
import {
  runAuthed,
  storeAuthSession,
  toApiError,
} from './authed-ktor'
import type { ApiResult } from './authed-ktor'
import { KtorApiError } from './ktor-client'
import { clearAuthCookies, getOrCreateDeviceId } from './session'
import { webApiTransport, webPublicApiTransport } from './api-transport'

export type { ApiResult }

const authApi = createAuthApi(webApiTransport, webPublicApiTransport)

const usernameRegex = /^[a-zA-Z0-9._-]+$/

const loginSchema = z.object({
  username: z.string().trim().min(1, '请输入用户名或邮箱'),
  password: z.string().min(1, '请输入密码'),
})

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, '用户名至少 3 个字符')
    .max(32, '用户名最多 32 个字符')
    .regex(usernameRegex, '用户名仅支持字母、数字、点、下划线和连字符'),
  password: z.string().min(8, '密码至少 8 个字符').max(72, '密码最多 72 个字符'),
  displayName: z.string().trim().max(64, '显示名称最多 64 个字符').optional(),
  email: z.string().trim().email('邮箱格式不正确').max(255).optional().or(z.literal('')),
})

const updateProfileSchema = z.object({
  avatarBase64: z.string().max(262144).optional(),
  displayName: z.string().trim().min(1, '显示名称不能为空').max(64, '显示名称最多 64 个字符').optional(),
  email: z.string().trim().email('邮箱格式不正确').max(255).optional().or(z.literal('')),
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: z.string().min(8, '新密码至少 8 个字符').max(72, '新密码最多 72 个字符'),
})

const adminCreateUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, '用户名至少 3 个字符')
    .max(32, '用户名最多 32 个字符')
    .regex(usernameRegex, '用户名仅支持字母、数字、点、下划线和连字符'),
  password: z.string().min(8, '密码至少 8 个字符').max(72, '密码最多 72 个字符'),
  displayName: z.string().trim().max(64, '显示名称最多 64 个字符').optional(),
  email: z.string().trim().email('邮箱格式不正确').max(255).optional().or(z.literal('')),
  role: z.enum(['ADMIN', 'USER']),
  isActive: z.boolean(),
})

const adminUpdateUserSchema = z.object({
  userId: z.string().min(1),
  displayName: z.string().trim().min(1, '显示名称不能为空').max(64, '显示名称最多 64 个字符').optional(),
  email: z.string().trim().email('邮箱格式不正确').max(255).optional().or(z.literal('')),
  role: z.enum(['ADMIN', 'USER']).optional(),
  isActive: z.boolean().optional(),
})

const adminResetPasswordSchema = z.object({
  userId: z.string().min(1),
  newPassword: z.string().min(8, '新密码至少 8 个字符').max(72, '新密码最多 72 个字符'),
})

const idSchema = z.object({
  id: z.string().min(1),
})

const setSubsonicPasswordSchema = z.object({
  password: z.string().min(8, 'Subsonic 密码至少 8 个字符').max(64, 'Subsonic 密码最多 64 个字符').optional().or(z.literal('')),
})

const createApiKeySchema = z.object({
  name: z.string().trim().min(1, '请输入密钥名称').max(64, '密钥名称最多 64 个字符'),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
})

export type AuthStatusResult =
  | {
      status: AuthStatusResponse
      backendUnavailable: false
      error?: undefined
    }
  | {
      status: null
      backendUnavailable: true
      error: string
    }

export type AuthMutationResult =
  | { ok: true; user: UserProfileResponse }
  | { ok: false; error: ApiErrorResponse }

export const getAuthStatusFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AuthStatusResult> => {
    try {
      const status = await authApi.getStatus()
      return { status, backendUnavailable: false }
    } catch (error) {
      return {
        status: null,
        backendUnavailable: true,
        error: toApiError(error).message,
      }
    }
  },
)

export const getCurrentUserFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<UserProfileResponse | null> => {
    try {
      return await authApi.getCurrentUser()
    } catch (error) {
      if (error instanceof KtorApiError && [401, 403].includes(error.status)) {
        return null
      }
      throw error
    }
  },
)

export const loginFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => loginSchema.parse(input))
  .handler(async ({ data }): Promise<AuthMutationResult> => {
    try {
      const response = await authApi.login({
        ...data,
        deviceId: getOrCreateDeviceId(),
      })
      storeAuthSession(response)
      return { ok: true, user: response.user }
    } catch (error) {
      return { ok: false, error: toApiError(error) }
    }
  })

export const registerFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => registerSchema.parse(input))
  .handler(async ({ data }): Promise<AuthMutationResult> => {
    try {
      const response = await authApi.register({
        deviceId: getOrCreateDeviceId(),
        username: data.username,
        password: data.password,
        displayName: data.displayName || null,
        email: data.email || null,
      })
      storeAuthSession(response)
      return { ok: true, user: response.user }
    } catch (error) {
      return { ok: false, error: toApiError(error) }
    }
  })

export const logoutFn = createServerFn({ method: 'POST' }).handler(async () => {
  try {
    await authApi.logout()
  } catch {
    // Always clear cookies even if backend token is already expired or unavailable
  } finally {
    clearAuthCookies()
  }
  return { ok: true }
})

export const updateProfileFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => updateProfileSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<UserProfileResponse>> =>
    runAuthed(() => authApi.updateProfile(data)),
  )

export const changePasswordFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => changePasswordSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<UserProfileResponse>> =>
    runAuthed(async () => {
      const response = await authApi.changePassword(data)
      storeAuthSession(response)
      return response.user
    }),
  )

export const listSessionsFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<SessionInfoResponse[]>> =>
    runAuthed(() => authApi.listSessions()),
)

export const revokeSessionFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => authApi.revokeSession(data.id)),
  )

export const revokeOtherSessionsFn = createServerFn({ method: 'POST' }).handler(
  async (): Promise<ApiResult<RevokeSessionsResponse>> =>
    runAuthed(() => authApi.revokeOtherSessions()),
)

export const getSubsonicStatusFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<SubsonicCredentialStatusResponse>> =>
    runAuthed(() => authApi.getSubsonicStatus()),
)

export const setSubsonicPasswordFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => setSubsonicPasswordSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<SubsonicPasswordResponse>> =>
    runAuthed(() => authApi.setSubsonicPassword({ password: data.password || null })),
  )

export const clearSubsonicPasswordFn = createServerFn({ method: 'POST' }).handler(
  async (): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => authApi.clearSubsonicPassword()),
)

export const listApiKeysFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<ApiKeyInfoResponse[]>> =>
    runAuthed(() => authApi.listApiKeys()),
)

export const createApiKeyFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => createApiKeySchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<CreatedApiKeyResponse>> =>
    runAuthed(() =>
      authApi.createApiKey({
        name: data.name,
        expiresInDays: data.expiresInDays ?? null,
      }),
    ),
  )

export const revokeApiKeyFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => authApi.revokeApiKey(data.id)),
  )

export const listAdminUsersFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<UserProfileResponse[]>> =>
    runAuthed(() => authApi.listAdminUsers()),
)

export const adminCreateUserFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => adminCreateUserSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<UserProfileResponse>> =>
    runAuthed(() => {
      const payload: AdminCreateUserRequest = {
        username: data.username,
        password: data.password,
        displayName: data.displayName || null,
        email: data.email || null,
        role: data.role,
        isActive: data.isActive,
      }
      return authApi.adminCreateUser(payload)
    }),
  )

export const adminUpdateUserFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => adminUpdateUserSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<UserProfileResponse>> =>
    runAuthed(() => {
      const payload: AdminUpdateUserRequest = {
        displayName: data.displayName,
        email: data.email,
        role: data.role,
        isActive: data.isActive,
      }
      return authApi.adminUpdateUser(data.userId, payload)
    }),
  )

export const adminResetPasswordFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => adminResetPasswordSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() =>
      authApi.adminResetPassword(data.userId, { newPassword: data.newPassword }),
    ),
  )

export const adminDeleteUserFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => idSchema.parse(input))
  .handler(async ({ data }): Promise<ApiResult<MessageResponse>> =>
    runAuthed(() => authApi.adminDeleteUser(data.id)),
  )

export const listAuditLogsFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ApiResult<AuditLogResponse[]>> =>
    runAuthed(() => authApi.listAuditLogs()),
)
