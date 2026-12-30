import { useLayoutEffect, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import {
  AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogPopup, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

export function useEditorGuard(close: () => void, pending: boolean, dirty: boolean) {
  const router = useRouter()
  const history = router?.history
  const [confirming, setConfirming] = useState(false)
  const decision = useRef<((discard: boolean) => void) | null>(null)
  const leaving = useRef(false)

  function confirm() {
    if (decision.current) return Promise.resolve(false)
    setConfirming(true)
    return new Promise<boolean>(resolve => { decision.current = resolve })
  }
  function decide(discard: boolean) {
    decision.current?.(discard)
    decision.current = null
    setConfirming(false)
  }
  useLayoutEffect(() => {
    if (!dirty && !pending) {
      leaving.current = false
      return
    }
    if (!history) {
      if (typeof window === 'undefined') return
      const handleBeforeUnload = (event: BeforeUnloadEvent) => {
        if (leaving.current) return
        event.preventDefault()
        event.returnValue = ''
      }
      window.addEventListener('beforeunload', handleBeforeUnload)
      return () => window.removeEventListener('beforeunload', handleBeforeUnload)
    }
    const unblock = history.block({
      enableBeforeUnload: () => !leaving.current,
      blockerFn: async () => !leaving.current && (pending || !(await confirm())),
    })
    return () => {
      unblock()
      decision.current?.(false)
      decision.current = null
      setConfirming(false)
    }
  }, [history, dirty, pending])

  function finish() {
    leaving.current = true
    close()
  }
  async function cancel() {
    if (!pending && (!dirty || await confirm())) finish()
  }
  const prompt = (
    <AlertDialog open={confirming} onOpenChange={open => { if (!open) decide(false) }}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
          <AlertDialogDescription>
            放弃后无法恢复本次修改。刷新或关闭页面不会保存草稿，浏览器可能只提示离开。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button type="button" variant="ghost" onClick={() => decide(false)}>继续编辑</Button>
          <Button type="button" variant="destructive" onClick={() => decide(true)}>放弃修改</Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
  return { cancel, finish, prompt }
}
