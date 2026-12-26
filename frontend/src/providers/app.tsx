import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { InitialPage } from '@/api/initial'
import api from '@/api'
import { EXTERNAL_SOURCE_TYPE_LIST } from '../../../shared/subscription'
import type {
  CalendarCaps,
  ExternalAvailability,
  CquBindStatus,
  MeResponse,
  SessionUser,
} from '@/types/api'
import { captureScheduleEvent, syncPostHogIdentity } from '@/lib/posthog'
import { apiErrorCode } from '@/utils/error'

function normalizeExternalAvailability(external?: ExternalAvailability): ExternalAvailability {
  const search_types = EXTERNAL_SOURCE_TYPE_LIST.filter(type => external?.search_types?.includes(type))
  const create_types = search_types.filter(type => external?.create_types?.includes(type))
  return { search_types, create_types }
}

interface SessionState {
  externalAvailability: ExternalAvailability
  user: SessionUser | null
  caps: CalendarCaps | null
  /** undefined = 旧版 auth 未下发（未知）；只有明确的非 active 值才能触发绑定引导。 */
  cquBindStatus: CquBindStatus | undefined
  takeInitialPage?: (key: string) => InitialPage | undefined
}

export interface AppContextValue extends SessionState {
  sessionPending: boolean
  /** Absent after a successful read; transient failures do not invalidate a confirmed session. */
  sessionError?: 'unauthenticated' | 'unavailable'
  publicUrl: string
  isAuthenticated: boolean
  /** True 仅在明确知道用户已绑定时；未知（undefined）按未绑定处理会误伤旧 auth。 */
  isCquBound: boolean
  /** True 仅在明确知道用户未绑定时（pending/revoked/unbound）；未知不算。 */
  isCquUnbound: boolean
  can: (flag: 'sync' | 'external' | 'share' | 'change_notification') => boolean
  quota: (
    key: 'sub_limit' | 'share_limit' | 'sync_interval' | 'manual_refresh',
  ) => number | null
  /** Reloads /me and resolves with the fresh response (context also updates). */
  reloadSession: () => Promise<MeResponse>
}

export const AppContext = createContext<AppContextValue | null>(null)

const EMPTY_SESSION: SessionState = {
  externalAvailability: { search_types: [], create_types: [] },
  user: null,
  caps: null,
  cquBindStatus: undefined,
}

/**
 * Startup probes suppress the interceptor redirect. Layout decides whether
 * to keep a public route, offer retry, or preserve a protected return URL.
 * Only the matching first navigation may claim the optional list or setup.
 */
export function AppProvider({ children, initial }: {
  children: ReactNode
  initial?: { key: string; take: () => Promise<InitialPage> | undefined }
}) {
  const [publicUrl, setPublicUrl] = useState(window.location.origin)
  const [session, setSession] = useState<SessionState>(EMPTY_SESSION)
  const [sessionPending, setSessionPending] = useState(true)
  const [sessionError, setSessionError] = useState<AppContextValue['sessionError']>()
  const hasSession = useRef(false)
  const loadPromise = useRef<Promise<MeResponse> | null>(null)
  const sessionReadyReported = useRef(false)
  const firstRead = useRef(initial)
  const firstPage = useRef<{ key: string; data: InitialPage } | undefined>(undefined)
  const takeInitialPage = useCallback((key: string) => {
    const page = firstPage.current
    firstPage.current = undefined
    return page?.key === key ? page.data : undefined
  }, [])

  useEffect(() => {
    let cancelled = false
    api
      .getConfig()
      .then((data) => {
        if (!cancelled) setPublicUrl(data.public_url)
      })
      .catch(() => {
        // Fallback to origin; config is non-critical.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const reloadSession = useCallback((): Promise<MeResponse> => {
    if (loadPromise.current) return loadPromise.current
    if (!hasSession.current) setSessionPending(true)
    setSessionError(undefined)
    const request = (async (): Promise<MeResponse> => {
      try {
        const start = firstRead.current
        firstRead.current = undefined
        firstPage.current = undefined
        const page: InitialPage = await (start?.take() ?? api.getMe().then(me => ({ me })))
        const data = page.me
        if (start && (page.setup || page.list !== undefined)) {
          firstPage.current = { key: start.key, data: page }
        }
        hasSession.current = true
        syncPostHogIdentity(data.user.id)
        setSession({
          externalAvailability: normalizeExternalAvailability(data.external),
          user: data.user,
          caps: data.caps.calendar,
          cquBindStatus: data.cquBindStatus,
          takeInitialPage,
        })
        if (!sessionReadyReported.current) {
          sessionReadyReported.current = true
          captureScheduleEvent('app_session_ready', {
            actor_type: 'user',
            trigger: 'automatic',
            operation: 'session_ready',
            outcome: 'success',
          })
        }
        return data
      } catch (error) {
        const unauthorized = (error as { response?: { status?: number } })?.response?.status === 401
          && apiErrorCode(error) !== 'TOKEN_EXPIRED'
        setSessionError(unauthorized ? 'unauthenticated' : 'unavailable')
        if (unauthorized || !hasSession.current) {
          hasSession.current = false
          syncPostHogIdentity(null)
          setSession(EMPTY_SESSION)
        }
        throw error
      } finally {
        setSessionPending(false)
        loadPromise.current = null
      }
    })()
    loadPromise.current = request
    return request
  }, [takeInitialPage])

  useEffect(() => {
    // On 401, the axios interceptor redirect is suppressed for getMe; the
    // rejection is swallowed here — unauthenticated visitors stay on public pages.
    void reloadSession().catch(() => {})
  }, [reloadSession])

  const value = useMemo<AppContextValue>(
    () => ({
      ...session,
      sessionPending,
      sessionError,
      publicUrl,
      isAuthenticated: session.user !== null,
      isCquBound: session.cquBindStatus === 'active',
      isCquUnbound:
        session.cquBindStatus !== undefined && session.cquBindStatus !== 'active',
      can: (flag) => Boolean(session.caps?.[flag]),
      quota: (key) => session.caps?.[key] ?? null,
      reloadSession,
    }),
    [session, sessionPending, sessionError, publicUrl, reloadSession],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useSession(): AppContextValue {
  const context = useContext(AppContext)
  if (!context) throw new Error('useSession must be used within AppProvider')
  return context
}
