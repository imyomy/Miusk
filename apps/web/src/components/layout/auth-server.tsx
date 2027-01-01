import { isDesktopApp } from '@/lib/desktop'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { formatApiError } from '@/api/client'
import { getConnectionRuntime } from '@/api/runtime'
import { useConnectionSnapshot } from '@/api/use-connection'

function initialServerInput(targetUrl: string | null | undefined): string {
  if (targetUrl) return targetUrl
  if (typeof window === 'undefined' || isDesktopApp()) return ''
  return /^https?:$/.test(window.location.protocol) ? window.location.origin : ''
}

export function useAuthServerSelection(onConnected?: (authenticated: boolean) => void | Promise<void>) {
  const snapshot = useConnectionSnapshot()
  const runtime = getConnectionRuntime()
  const connectedUrl =
    snapshot.status === 'ready' ? snapshot.connection.serverUrl : null
  const [input, setInput] = useState(() =>
    initialServerInput(connectedUrl ?? snapshot.targetUrl),
  )
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (connectedUrl) setInput(connectedUrl)
  }, [connectedUrl])

  useEffect(() => {
    if (snapshot.status === 'error' && snapshot.targetUrl) {
      setInput((previous) => (previous.trim() ? previous : snapshot.targetUrl ?? ''))
    }
  }, [snapshot.status, snapshot.targetUrl])

  const trimmed = input.trim()
  const needsConfirmation = !connectedUrl || trimmed !== connectedUrl
  const connecting = busy || snapshot.status === 'connecting'
  const snapshotError =
    snapshot.status === 'error' && snapshot.targetUrl === trimmed
      ? snapshot.error.message
      : null
  const error = localError ?? snapshotError

  const updateInput = (value: string) => {
    setInput(value)
    if (localError) setLocalError(null)
  }

  const cancelEdit = () => {
    if (!connectedUrl) return
    setInput(connectedUrl)
    setLocalError(null)
    setExpanded(false)
  }

  const connect = async () => {
    if (!trimmed || connecting || !needsConfirmation) return
    setBusy(true)
    setLocalError(null)
    try {
      const retry = snapshot.status === 'error' && snapshot.targetUrl === trimmed
      const next = retry ? await runtime.retry() : await runtime.selectServer(trimmed)
      if (next.status === 'ready') {
        setInput(next.connection.serverUrl)
        setExpanded(false)
      }
      await onConnected?.(next.status === 'ready' && next.userId !== null)
    } catch (cause) {
      setLocalError(formatApiError(cause))
    } finally {
      setBusy(false)
    }
  }

  return {
    snapshot,
    input,
    setInput: updateInput,
    connectedUrl,
    connecting,
    busy,
    error,
    needsConfirmation,
    expanded,
    setExpanded,
    cancelEdit,
    canSubmit:
      Boolean(connectedUrl) &&
      !needsConfirmation &&
      !connecting &&
      snapshot.status === 'ready',
    connect,
  }
}

export function AuthServerField({
  selection,
  disabled,
}: {
  selection: ReturnType<typeof useAuthServerSelection>
  disabled?: boolean
}) {
  const {
    snapshot,
    input,
    setInput,
    connect,
    connecting,
    busy,
    connectedUrl,
    error,
    expanded,
    setExpanded,
    cancelEdit,
    needsConfirmation,
  } = selection
  const inputRef = useRef<HTMLInputElement>(null)
  const shouldFocusRef = useRef(false)
  const showEditor =
    expanded ||
    busy ||
    Boolean(error) ||
    (!connectedUrl && snapshot.status !== 'connecting') ||
    (connectedUrl !== null && needsConfirmation)

  useEffect(() => {
    if (showEditor && shouldFocusRef.current) {
      shouldFocusRef.current = false
      inputRef.current?.focus()
    }
  }, [showEditor])

  if (!showEditor) {
    return (
      <div className="flex min-h-8 items-center justify-between gap-2 text-muted-foreground text-xs">
        {connectedUrl ? (
          <>
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0">服务器</span>
              <span
                className="truncate text-foreground/80"
                data-server-url={connectedUrl}
                title={connectedUrl}
              >
                {connectedUrl}
              </span>
            </div>
            <Button
              disabled={disabled}
              onClick={() => {
                shouldFocusRef.current = true
                setExpanded(true)
              }}
              size="xs"
              type="button"
              variant="ghost"
            >
              更换
            </Button>
          </>
        ) : (
          <span aria-live="polite">正在连接服务器…</span>
        )}
      </div>
    )
  }

  const confirmDisabled = Boolean(
    disabled || connecting || !input.trim() || !needsConfirmation,
  )

  return (
    <Field invalid={Boolean(error)}>
      <div className="flex w-full items-center justify-between gap-2">
        <FieldLabel htmlFor="auth-server-url">服务器地址</FieldLabel>
        {connectedUrl && (
          <Button
            disabled={disabled || connecting}
            onClick={cancelEdit}
            size="xs"
            type="button"
            variant="ghost"
          >
            取消
          </Button>
        )}
      </div>
      <div className="flex w-full gap-2">
        <Input
          aria-invalid={error ? 'true' : undefined}
          autoComplete="url"
          className="min-w-0 flex-1"
          disabled={disabled || connecting}
          id="auth-server-url"
          inputMode="url"
          name="serverUrl"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (!confirmDisabled) void connect()
            }
          }}
          placeholder="https://music.example.com"
          ref={inputRef}
          spellCheck={false}
          value={input}
        />
        <Button
          disabled={confirmDisabled}
          loading={connecting}
          onClick={() => void connect()}
          type="button"
          variant="secondary"
        >
          {connectedUrl ? '切换' : '连接'}
        </Button>
      </div>
      {error ? (
        <FieldError aria-live="polite" match={true}>
          {error}
        </FieldError>
      ) : needsConfirmation && connectedUrl ? (
        <FieldDescription aria-live="polite">
          地址已修改，点击「切换」后生效。
        </FieldDescription>
      ) : !connectedUrl && connecting ? (
        <FieldDescription aria-live="polite">正在连接…</FieldDescription>
      ) : null}
    </Field>
  )
}
