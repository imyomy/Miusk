import { createFileRoute, redirect } from '@tanstack/react-router'
import { getAuthStatus, getCurrentUser } from '@/api/auth'

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const user = await getCurrentUser().catch(() => null)
    if (user) {
      throw redirect({ to: '/dashboard' })
    }

    const authStatus = await getAuthStatus()
    if (!authStatus.backendUnavailable && !authStatus.status.initialized) {
      throw redirect({ to: '/register' })
    }

    throw redirect({ to: '/login' })
  },
})
