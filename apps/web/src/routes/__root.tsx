import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import {
  HeadContent,
  useRouter,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import type { DesktopWindowState } from '@miusk/shared'
import { getDesktopBridge } from '@/lib/desktop'
import { DesktopWindowContext } from '@/components/layout/desktop-window-controls'
import { FullPageError, NotFoundPage } from '@/components/layout/route-fallbacks'
import { PwaRegistration } from '@/components/layout/pwa-registration'
import { DesktopEditContextMenu } from '@/components/layout/desktop-edit-context-menu'
import { SessionSync } from '@/components/layout/session-sync'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ThemeProvider } from '@/lib/theme'
import { MotionProvider } from '../integrations/motion/provider'
import TanStackQueryDevtools from '../integrations/tanstack-query/devtools'

interface MyRouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
  head: () => ({
    meta: [{ title: 'Miusk' }],
  }),
  shellComponent: RootShell,
  notFoundComponent: NotFoundPage,
  errorComponent: FullPageError,
})

function RootShell({ children }: { children: ReactNode }) {
  const { queryClient } = Route.useRouteContext()
  const router = useRouter()
  const [windowState, setWindowState] = useState<DesktopWindowState | null>(null)

  useLayoutEffect(() => {
    const desktop = getDesktopBridge()
    if (!desktop) return
    const { dataset } = document.documentElement
    dataset.desktopPlatform = desktop.platform
    let awaitingInitialState = true
    const applyState = (state: DesktopWindowState) => {
      setWindowState(state)
      dataset.desktopFullscreen = String(state.isFullScreen)
    }
    const unsubscribeState = desktop.window.onStateChange((state) => {
      awaitingInitialState = false
      applyState(state)
    })
    void desktop.window.getState().then((state) => {
      if (awaitingInitialState) applyState(state)
    }).catch(() => {})
    const unsubscribeNavigation = desktop.window.onNavigate((path) => {
      if (!path.startsWith('/') || path.startsWith('//')) return
      const current = router.state.location.pathname
      if (current !== path && ['/login', '/register', '/forbidden'].includes(current)) return
      void router.navigate({ to: path as never })
    })
    return () => {
      awaitingInitialState = false
      unsubscribeState()
      unsubscribeNavigation()
      delete dataset.desktopPlatform
      delete dataset.desktopFullscreen
    }
  }, [router])

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MotionProvider>
          <TooltipProvider>
            <PwaRegistration />
            <SessionSync />
            <DesktopEditContextMenu />
            <HeadContent />
            <DesktopWindowContext value={windowState}>{children}</DesktopWindowContext>
          </TooltipProvider>
        </MotionProvider>
      </ThemeProvider>
      {import.meta.env.DEV && (
        <TanStackDevtools
          config={{
            position: 'bottom-right',
            hideUntilHover: true,
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
            TanStackQueryDevtools,
          ]}
        />
      )}
    </QueryClientProvider>
  )
}
