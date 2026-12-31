import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { getConnectionRuntime } from '@/api/runtime'

const AUTH_PATHS = new Set(['/login', '/register', '/forbidden'])

function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.has(pathname)
}

/** Clears per-session caches, old route data and shared image leases on account or server changes. */
export function SessionSync() {
  const queryClient = useQueryClient()
  const router = useRouter()

  useEffect(() => {
    const runtime = getConnectionRuntime()
    let previous = runtime.getSnapshot()
    return runtime.subscribe((snapshot) => {
      const clientChanged = snapshot.connection?.client !== previous.connection?.client
      const user = snapshot.status === 'ready' ? snapshot.userId : null
      const lastUser = previous.status === 'ready' ? previous.userId : null
      previous = snapshot
      if (!clientChanged && user === lastUser) return

      queryClient.clear()
      router.clearCache()
      const { pathname, searchStr } = router.state.location
      if (isAuthPath(pathname)) return
      if (snapshot.status === 'ready' && snapshot.loss) {
        // A terminal session loss cannot wait for a pending editor to finish.
        void router.navigate({
          to: '/login',
          search: snapshot.loss === 'logout' ? {} : { redirect: pathname + searchStr },
          replace: true,
          ignoreBlocker: true,
        })
      } else if (clientChanged || (user !== lastUser && user !== null)) {
        void router.invalidate()
      }
    })
  }, [queryClient, router])

  return null
}
