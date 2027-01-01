import { Link } from '@tanstack/react-router'
import { Suspense, lazy } from 'react'
import type { ReactNode } from 'react'
import { ThemeToggleIcon } from '@/components/icons'
import { DesktopWindowControls } from './desktop-window-controls'
import { isDesktopApp } from '@/lib/desktop'
import { Logo } from '@/components/layout/logo'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

// 图形依赖完整的动画引擎，单独拆包，避免登录后的页面也加载。
const AuthShapes = lazy(() => import('@/components/layout/auth-shapes'))

interface AuthStageProps {
  title: string
  titleAction?: ReactNode
  description?: ReactNode
  children: ReactNode
  maxWidth?: 'sm' | 'md'
}

/** 认证与阻断页左右分屏：左侧无框表单，右侧是以品牌猫脸为主体、随主题色变化、可点击弹动的图形。 */
export function AuthStage({
  title,
  titleAction,
  description,
  children,
  maxWidth = 'sm',
}: AuthStageProps) {
  const { resolvedTheme, setTheme } = useTheme()
  const themeLabel =
    resolvedTheme === 'dark' ? '切换为浅色外观' : '切换为深色外观'

  return (
    <main className="relative grid min-h-dvh grid-cols-1 bg-background lg:grid-cols-2">
      <div className="flex min-h-dvh min-w-0 flex-col [--auth-px:1.5rem] sm:[--auth-px:2.5rem] ps-[calc(env(safe-area-inset-left,0px)+var(--auth-px))] pe-[calc(env(safe-area-inset-right,0px)+var(--auth-px))] pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)]">
        <header className="desktop-drag flex items-center justify-between max-lg:pe-[max(0px,calc(var(--desktop-titlebar-right,0px)-var(--auth-px)))] pt-[var(--desktop-titlebar-top,0px)]">
          <Link
            className="flex items-center gap-2 rounded-lg font-heading font-semibold text-base tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
            to="/"
          >
            <Logo className="size-6" />
            <span>Miusk</span>
          </Link>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={themeLabel}
                  onClick={() =>
                    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
                  }
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                />
              }
            >
              <ThemeToggleIcon
                className="size-5"
                mode={resolvedTheme === 'dark' ? 'light' : 'dark'}
              />
            </TooltipTrigger>
            <TooltipPopup>{themeLabel}</TooltipPopup>
          </Tooltip>
        </header>

        <div
          className={cn(
            'mx-auto my-auto flex w-full flex-col gap-7 py-10',
            maxWidth === 'sm' ? 'max-w-sm' : 'max-w-md',
          )}
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-4">
              <h1 className="min-w-0 font-heading font-semibold text-3xl tracking-tight">
                {title}
              </h1>
              {titleAction && <div className="shrink-0">{titleAction}</div>}
            </div>
            {description && (
              <p className="text-muted-foreground text-sm leading-relaxed">
                {description}
              </p>
            )}
          </div>

          {children}
        </div>

        <div aria-hidden="true" className="h-8" />
      </div>

      <DesktopWindowControls className="absolute top-6 right-6 z-20 lg:fixed" />
      <div aria-hidden="true" className="hidden p-4 lg:flex">
        {isDesktopApp() && <div className="desktop-drag fixed top-0 right-0 z-10 h-12 w-1/2" />}
        <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-[28px] bg-card p-8">
          <Suspense>
            <AuthShapes />
          </Suspense>
        </div>
      </div>
    </main>
  )
}
