import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import {
  HeadContent,
  Outlet,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'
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
  component: RootComponent,
  notFoundComponent: NotFoundPage,
  errorComponent: FullPageError,
})

function RootComponent() {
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
              <Outlet />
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
