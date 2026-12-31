import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import {
  NotFoundPage,
  PageError,
  PagePending,
} from './components/layout/route-fallbacks'
import { getContext } from './integrations/tanstack-query/root-provider'

export function getRouter() {
  const context = getContext()

  return createRouter({
    routeTree,
    context,
    scrollRestoration: true,
    getScrollRestorationKey: location =>
      location.state.task?.base ?? location.state.__TSR_key ?? location.href,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: PageError,
    defaultNotFoundComponent: NotFoundPage,
    defaultPendingComponent: PagePending,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
