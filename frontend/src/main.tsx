import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { ThemeProvider, Toaster } from '@cqu-moe/ui'
import '@cqu-moe/theme/styles.css'
import '@cqu-moe/ui/styles.css'
import './styles.css'
import { router } from '@/router'
import { AppProvider, useSession } from '@/providers/app'
import { captureScheduleException, initPostHog } from '@/lib/posthog'
import { takeInitialRequest } from '@/startup'

// Let the route and session read use the connection first. The SDK adapter
// buffers events and the latest identity while these chunks are pending.
function Telemetry() {
  const { sessionPending } = useSession()
  useEffect(() => {
    if (sessionPending) {
      const deadline = window.setTimeout(initPostHog, 1500)
      return () => window.clearTimeout(deadline)
    }
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(initPostHog, { timeout: 500 })
      return () => window.cancelIdleCallback(idle)
    }
    const timer = window.setTimeout(initPostHog, 0)
    return () => window.clearTimeout(timer)
  }, [sessionPending])
  return null
}

createRoot(document.getElementById('root')!, {
  onUncaughtError(error) {
    captureScheduleException(error, { source: 'react' })
  },
}).render(
  <StrictMode>
    <ThemeProvider>
      <AppProvider initial={{ key: router.state.location.key, take: takeInitialRequest }}>
        <RouterProvider router={router} />
        <Telemetry />
      </AppProvider>
      <Toaster />
    </ThemeProvider>
  </StrictMode>,
)

