import { createContext, useContext } from 'react'
import CloseIcon from '~icons/material-symbols/close-rounded'
import RestoreIcon from '~icons/material-symbols/filter-none-rounded'
import MinimizeIcon from '~icons/material-symbols/remove-rounded'
import MaximizeIcon from '~icons/material-symbols/square-outline-rounded'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import type { DesktopWindowState } from '@miusk/shared'
import { getDesktopBridge } from '@/lib/desktop'
import { cn } from '@/lib/utils'

export const DesktopWindowContext = createContext<DesktopWindowState | null>(null)

export function DesktopWindowControls({
  className,
  separator = false,
}: {
  className?: string
  separator?: boolean
}) {
  const state = useContext(DesktopWindowContext)
  const desktop = getDesktopBridge()
  if (desktop?.platform !== 'linux' || state?.isFullScreen) return null

  const Maximize = state?.isMaximized ? RestoreIcon : MaximizeIcon
  return (
    <div className={cn('desktop-no-drag flex shrink-0 items-center gap-0.5', className)}>
      {separator && <Separator className="me-2 h-4" orientation="vertical" />}
      <Button
        aria-label="最小化"
        onClick={() => desktop.window.minimize()}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <MinimizeIcon aria-hidden="true" />
      </Button>
      <Button
        aria-label={state?.isMaximized ? '还原' : '最大化'}
        onClick={() => desktop.window.toggleMaximize()}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <Maximize aria-hidden="true" />
      </Button>
      <Button
        aria-label="关闭"
        className="hover:bg-destructive hover:text-white dark:hover:text-background"
        onClick={() => desktop.window.close()}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <CloseIcon aria-hidden="true" />
      </Button>
    </div>
  )
}
