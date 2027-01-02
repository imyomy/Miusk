import type {
  AdminCreateUserRequest,
  AdminResetPasswordRequest,
  AdminUpdateUserRequest,
  ApiKeyInfoResponse,
  ApiKeyListResponse,
  AuditLogResponse,
  AuditLogListResponse,
  AuthResponse,
  AuthStatusResponse,
  ChangePasswordRequest,
  CreateApiKeyRequest,
  CreatedApiKeyResponse,
  LoginRequest,
  MessageResponse,
  RegisterRequest,
  RevokeSessionsResponse,
  SessionInfoResponse,
  SessionListResponse,
  SetSubsonicPasswordRequest,
  SubsonicCredentialStatusResponse,
  SubsonicPasswordResponse,
  UpdateProfileRequest,
  UserListResponse,
  UserProfileResponse,
} from '@miusk/shared'
import { buildQuery } from './query'
import {
  getJson,
  sendJson,
  type MiuskTransport,
  type RequestOptions,
} from './transport'

export interface ListAuditLogsParams {
  limit?: number
  includeTokenRefresh?: boolean
}

function isListAuditLogsParams(
  value: ListAuditLogsParams | RequestOptions | undefined,
): value is ListAuditLogsParams {
  return (
    typeof value === 'object' &&
    value !== null &&
    ('limit' in value || 'includeTokenRefresh' in value)
  )
}

export const AUTH_PATHS = Object.freeze({
  status: '/api/v1/auth/status',
  login: '/api/v1/auth/login',
  register: '/api/v1/auth/register',
  refresh: '/api/v1/auth/refresh',
  me: '/api/v1/auth/me',
  changePassword: '/api/v1/auth/change-password',
  logout: '/api/v1/auth/logout',
  sessions: '/api/v1/auth/sessions',
  revokeOtherSessions: '/api/v1/auth/sessions/revoke-others',
  subsonicStatus: '/api/v1/auth/subsonic/status',
  subsonicPassword: '/api/v1/auth/subsonic/password',
  apiKeys: '/api/v1/auth/api-keys',
  adminUsers: '/api/v1/admin/users',
  auditLogs: '/api/v1/admin/audit-logs?limit=100&includeTokenRefresh=false',
} as const)

export function createAuthApi(
  transport: MiuskTransport,
  publicTransport: MiuskTransport,
) {
  const sessionPath = (id: string) =>
    `${AUTH_PATHS.sessions}/${encodeURIComponent(id)}`
  const apiKeyPath = (id: string) =>
    `${AUTH_PATHS.apiKeys}/${encodeURIComponent(id)}`
  const adminUserPath = (id: string) =>
    `${AUTH_PATHS.adminUsers}/${encodeURIComponent(id)}`

  return {
    getStatus(options?: RequestOptions): Promise<AuthStatusResponse> {
      return getJson<AuthStatusResponse>(publicTransport, AUTH_PATHS.status, options)
    },

    login(request: LoginRequest, options?: RequestOptions): Promise<AuthResponse> {
      return sendJson<AuthResponse>(
        publicTransport,
        'POST',
        AUTH_PATHS.login,
        request,
        options,
      )
    },

    register(request: RegisterRequest, options?: RequestOptions): Promise<AuthResponse> {
      return sendJson<AuthResponse>(
        publicTransport,
        'POST',
        AUTH_PATHS.register,
        request,
        options,
      )
    },

    getCurrentUser(options?: RequestOptions): Promise<UserProfileResponse> {
      return getJson<UserProfileResponse>(transport, AUTH_PATHS.me, options)
    },

    updateProfile(
      request: UpdateProfileRequest,
      options?: RequestOptions,
    ): Promise<UserProfileResponse> {
      return sendJson<UserProfileResponse>(
        transport,
        'PATCH',
        AUTH_PATHS.me,
        request,
        options,
      )
    },

    changePassword(
      request: ChangePasswordRequest,
      options?: RequestOptions,
    ): Promise<AuthResponse> {
      return sendJson<AuthResponse>(
        transport,
        'POST',
        AUTH_PATHS.changePassword,
        request,
        options,
      )
    },

    logout(options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'POST',
        AUTH_PATHS.logout,
        undefined,
        options,
      )
    },

    async listSessions(options?: RequestOptions): Promise<SessionInfoResponse[]> {
      const response = await getJson<SessionListResponse>(
        transport,
        AUTH_PATHS.sessions,
        options,
      )
      return response.sessions
    },

    revokeSession(id: string, options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'DELETE',
        sessionPath(id),
        undefined,
        options,
      )
    },

    revokeOtherSessions(options?: RequestOptions): Promise<RevokeSessionsResponse> {
      return sendJson<RevokeSessionsResponse>(
        transport,
        'POST',
        AUTH_PATHS.revokeOtherSessions,
        undefined,
        options,
      )
    },

    getSubsonicStatus(
      options?: RequestOptions,
    ): Promise<SubsonicCredentialStatusResponse> {
      return getJson<SubsonicCredentialStatusResponse>(
        transport,
        AUTH_PATHS.subsonicStatus,
        options,
      )
    },

    setSubsonicPassword(
      request: SetSubsonicPasswordRequest,
      options?: RequestOptions,
    ): Promise<SubsonicPasswordResponse> {
      return sendJson<SubsonicPasswordResponse>(
        transport,
        'POST',
        AUTH_PATHS.subsonicPassword,
        request,
        options,
      )
    },

    clearSubsonicPassword(options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'DELETE',
        AUTH_PATHS.subsonicPassword,
        undefined,
        options,
      )
    },

    async listApiKeys(options?: RequestOptions): Promise<ApiKeyInfoResponse[]> {
      const response = await getJson<ApiKeyListResponse>(
        transport,
        AUTH_PATHS.apiKeys,
        options,
      )
      return response.apiKeys
    },

    createApiKey(
      request: CreateApiKeyRequest,
      options?: RequestOptions,
    ): Promise<CreatedApiKeyResponse> {
      return sendJson<CreatedApiKeyResponse>(
        transport,
        'POST',
        AUTH_PATHS.apiKeys,
        request,
        options,
      )
    },

    revokeApiKey(id: string, options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'DELETE',
        apiKeyPath(id),
        undefined,
        options,
      )
    },

    async listAdminUsers(options?: RequestOptions): Promise<UserProfileResponse[]> {
      const response = await getJson<UserListResponse>(
        transport,
        AUTH_PATHS.adminUsers,
        options,
      )
      return response.users
    },

    adminCreateUser(
      request: AdminCreateUserRequest,
      options?: RequestOptions,
    ): Promise<UserProfileResponse> {
      return sendJson<UserProfileResponse>(
        transport,
        'POST',
        AUTH_PATHS.adminUsers,
        request,
        options,
      )
    },

    adminUpdateUser(
      userId: string,
      request: AdminUpdateUserRequest,
      options?: RequestOptions,
    ): Promise<UserProfileResponse> {
      return sendJson<UserProfileResponse>(
        transport,
        'PATCH',
        adminUserPath(userId),
        request,
        options,
      )
    },

    adminResetPassword(
      userId: string,
      request: AdminResetPasswordRequest,
      options?: RequestOptions,
    ): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'POST',
        `${adminUserPath(userId)}/reset-password`,
        request,
        options,
      )
    },

    adminDeleteUser(userId: string, options?: RequestOptions): Promise<MessageResponse> {
      return sendJson<MessageResponse>(
        transport,
        'DELETE',
        adminUserPath(userId),
        undefined,
        options,
      )
    },

    async listAuditLogs(
      paramsOrOptions?: ListAuditLogsParams | RequestOptions,
      maybeOptions?: RequestOptions,
    ): Promise<AuditLogResponse[]> {
      let params: ListAuditLogsParams
      let options: RequestOptions | undefined
      if (maybeOptions !== undefined) {
        params = (paramsOrOptions as ListAuditLogsParams | undefined) ?? {}
        options = maybeOptions
      } else if (isListAuditLogsParams(paramsOrOptions)) {
        params = paramsOrOptions
        options = undefined
      } else {
        params = {}
        options = paramsOrOptions
      }
      const query = buildQuery({
        limit: params.limit ?? 100,
        includeTokenRefresh: params.includeTokenRefresh ?? false,
      })
      const response = await getJson<AuditLogListResponse>(
        transport,
        `/api/v1/admin/audit-logs${query}`,
        options,
      )
      return response.logs
    },
  }
}

export type AuthApi = ReturnType<typeof createAuthApi>

export function createAccountAuthApi(auth: AuthApi) {
  return {
    getStatus: auth.getStatus,
    listSessions: auth.listSessions,
    revokeSession: auth.revokeSession,
    revokeOtherSessions: auth.revokeOtherSessions,
    getSubsonicStatus: auth.getSubsonicStatus,
    setSubsonicPassword: auth.setSubsonicPassword,
    clearSubsonicPassword: auth.clearSubsonicPassword,
    listApiKeys: auth.listApiKeys,
    createApiKey: auth.createApiKey,
    revokeApiKey: auth.revokeApiKey,
    listAdminUsers: auth.listAdminUsers,
    adminCreateUser: auth.adminCreateUser,
    adminUpdateUser: auth.adminUpdateUser,
    adminResetPassword: auth.adminResetPassword,
    adminDeleteUser: auth.adminDeleteUser,
    listAuditLogs: auth.listAuditLogs,
  }
}

export type AccountAuthApi = ReturnType<typeof createAccountAuthApi>
