import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import {
  HeadContent,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'
import type { ReactNode } from 'react'
import { FullPageError, NotFoundPage } from '@/components/layout/route-fallbacks'
import { PwaRegistration } from '@/components/layout/pwa-registration'
import { SessionSync } from '@/components/layout/session-sync'
import { ToastProvider } from '@/components/ui/toast'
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
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MotionProvider>
          <TooltipProvider>
            <ToastProvider position="bottom-right">
              <PwaRegistration />
              <SessionSync />
              <HeadContent />
              {children}
            </ToastProvider>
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
