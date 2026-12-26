import api from '@/api'
import type { MeResponse, SubscriptionList } from '@/types/api'
import { apiErrorCode } from '@/utils/error'

export interface InitialPage {
  me: MeResponse
  setup?: boolean
  /** null means the list failed after authentication. Keep the page's normal retry UI. */
  list?: SubscriptionList | null
  notificationEnabled?: boolean
}

export async function readInitialPage(location: Pick<Location, 'pathname' | 'search'>): Promise<InitialPage> {
  const page = location.pathname.toLowerCase().replace(/\/+$/, '').slice(1)
  if (page === 'dashboard' || page === 'add') {
    if (new URLSearchParams(location.search).get('setup') === '1') {
      return { me: await api.getMe(), setup: true }
    }
    try {
      const { session, notification_enabled, ...list } = await api.getInitialSubscriptions(page)
      if (session) return { me: session, list, notificationEnabled: notification_enabled }
    } catch (error) {
      // A provisioning failure must not look like a signed-out account.
      // Never retry a rejected session or a rate-limited request here.
      if (apiErrorCode(error) !== 'DEFAULT_SUBSCRIPTIONS_FAILED') throw error
      return { me: await api.getMe(), list: null }
    }
    // During a rolling deploy the old Worker returns an ordinary list. Discard
    // it, since it cannot be tied to a separately verified session.
  }
  return { me: await api.getMe() }
}
