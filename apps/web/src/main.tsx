import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import { ToastProvider } from './components/ui/toast'
import { getRouter } from './router'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Root element not found')

// Session restoration can report errors before the first route is ready.
createRoot(root).render(
  <ToastProvider position="bottom-right">
    <RouterProvider router={getRouter()} />
  </ToastProvider>,
)
