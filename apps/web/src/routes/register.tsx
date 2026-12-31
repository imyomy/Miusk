import { useEffect, useState } from 'react'
import {
  Link,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import AlertCircleIcon from '~icons/material-symbols/error-outline-rounded'
import ShieldAlertIcon from '~icons/material-symbols/gpp-maybe-outline-rounded'
import type { FormEvent } from 'react'
import { AuthServerField, useAuthServerSelection } from '@/components/layout/auth-server'
import { AuthStage } from '@/components/layout/auth-stage'
import { PasswordInput } from '@/components/layout/password-input'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Form } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { formatApiError, getApiClient } from '@/api/client'
import { getAuthStatus, getCurrentUser } from '@/api/auth'
import { getConnectionRuntime } from '@/api/runtime'

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/

export const Route = createFileRoute('/register')({
  beforeLoad: async () => {
    const user = await getCurrentUser().catch(() => null)
    if (user) {
      throw redirect({ to: '/dashboard' })
    }
    const authStatus = await getAuthStatus()
    return { authStatus }
  },
  head: ({ match }) => {
    const isFirstRun = Boolean(
      match.context.authStatus?.status &&
        !match.context.authStatus.status.initialized,
    )
    return {
      meta: [
        { title: isFirstRun ? '初始化管理员 · Miusk' : '注册 · Miusk' },
      ],
    }
  },
  component: RegisterPage,
})

function RegisterPage() {
  const { authStatus: initialAuthStatus } = Route.useRouteContext()
  const router = useRouter()
  const [authStatus, setAuthStatus] = useState(initialAuthStatus)
  const selection = useAuthServerSelection(async (authenticated) => {
    if (authenticated) {
      await router.navigate({ to: '/dashboard', replace: true })
      return
    }
    setAuthStatus(await getAuthStatus())
  })

  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPending, setIsPending] = useState(false)

  useEffect(() => {
    setPassword('')
    setConfirmPassword('')
    setConfirmError(null)
    setErrorMessage(null)
  }, [selection.connectedUrl])

  const isFirstRun = Boolean(
    selection.connectedUrl && authStatus.status && !authStatus.status.initialized,
  )
  const isClosed = Boolean(
    selection.connectedUrl &&
      authStatus.status &&
      authStatus.status.initialized &&
      !authStatus.status.registrationEnabled,
  )

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage(null)
    setConfirmError(null)
    if (!selection.canSubmit) {
      setErrorMessage(
        selection.error ??
          (selection.connectedUrl && selection.needsConfirmation
            ? '请先点击「切换」确认新服务器地址'
            : '请先连接并确认服务器地址'),
      )
      return
    }
    const trimmedUsername = username.trim()
    if (!USERNAME_PATTERN.test(trimmedUsername)) {
      setErrorMessage('用户名仅支持字母、数字、点、下划线和连字符')
      return
    }
    if (password !== confirmPassword) {
      setConfirmError('两次输入的密码不一致')
      return
    }
    setIsPending(true)
    try {
      const client = await getApiClient()
      await client.register({
        deviceId: getConnectionRuntime().getDeviceId(),
        username: trimmedUsername,
        password,
        displayName: displayName.trim() || null,
        email: email.trim() || null,
      })
      await router.navigate({ to: '/dashboard', replace: true })
    } catch (error) {
      setErrorMessage(formatApiError(error, 'auth'))
    } finally {
      setIsPending(false)
    }
  }

  return (
    <AuthStage
      description={
        isFirstRun
          ? '首位创建的账户将拥有系统管理权限，完成后可在后台管理成员或关闭注册。'
          : undefined
      }
      maxWidth="sm"
      title={isFirstRun ? '初始化管理员' : '注册 Miusk'}
      titleAction={
        !isFirstRun && (
          <Button render={<Link to="/login" />} size="sm" variant="secondary">
            返回登录
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <AuthServerField selection={selection} disabled={isPending} />

        {selection.connectedUrl && authStatus.backendUnavailable && (
          <Alert variant="warning">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>无法读取服务状态</AlertTitle>
            <AlertDescription>{authStatus.error}</AlertDescription>
          </Alert>
        )}

        {isClosed ? (
          <Alert variant="warning">
            <ShieldAlertIcon aria-hidden="true" />
            <AlertTitle>已关闭公开注册</AlertTitle>
            <AlertDescription>
              当前实例暂不开放自助注册，请联系管理员创建账户。
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {errorMessage && (
              <Alert variant="error">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            )}

            <Form className="flex flex-col gap-4" onSubmit={handleSubmit}>
              <Field>
                <FieldLabel htmlFor="register-username">用户名</FieldLabel>
                <Input
                  autoComplete="username"
                  id="register-username"
                  maxLength={32}
                  minLength={3}
                  name="username"
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  type="text"
                  value={username}
                />
                <FieldDescription>
                  3–32 位，仅支持字母、数字、点、下划线和连字符。
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="register-display-name">
                  显示名称（选填）
                </FieldLabel>
                <Input
                  autoComplete="name"
                  id="register-display-name"
                  maxLength={64}
                  name="displayName"
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="默认与用户名一致"
                  type="text"
                  value={displayName}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="register-email">邮箱（选填）</FieldLabel>
                <Input
                  autoComplete="email"
                  id="register-email"
                  maxLength={255}
                  name="email"
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="name@example.com"
                  type="email"
                  value={email}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="register-password">密码</FieldLabel>
                <PasswordInput
                  autoComplete="new-password"
                  id="register-password"
                  maxLength={72}
                  minLength={8}
                  name="password"
                  onChange={(event) => {
                    setPassword(event.target.value)
                    if (confirmError) setConfirmError(null)
                  }}
                  required
                  value={password}
                />
                <FieldDescription>8–72 位字符。</FieldDescription>
              </Field>

              <Field invalid={Boolean(confirmError)}>
                <FieldLabel htmlFor="register-confirm-password">
                  确认密码
                </FieldLabel>
                <PasswordInput
                  aria-invalid={confirmError ? 'true' : undefined}
                  autoComplete="new-password"
                  id="register-confirm-password"
                  maxLength={72}
                  minLength={8}
                  name="confirmPassword"
                  onChange={(event) => {
                    setConfirmPassword(event.target.value)
                    if (confirmError) setConfirmError(null)
                  }}
                  required
                  value={confirmPassword}
                />
                {confirmError && (
                  <FieldError match={true}>{confirmError}</FieldError>
                )}
              </Field>

              <Button
                className="mt-2 w-full"
                disabled={!selection.canSubmit}
                loading={isPending}
                type="submit"
              >
                {isFirstRun ? '创建管理员账户' : '注册并登录'}
              </Button>
            </Form>
          </>
        )}
      </div>
    </AuthStage>
  )
}
