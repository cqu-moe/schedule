import { useCallback, useRef, useState } from 'react'
import api from '@/api'
import type {
  CalendarLink,
  PersonalSetupSummary,
  Subscription,
  SubscriptionList,
} from '@/types/api'
import { useSession } from '@/providers/app'

interface ListState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  data: SubscriptionList | null
}

export interface SubscriptionsState extends SubscriptionQuotaUsage {
  status: ListState['status']
  loaded: boolean
  subscriptions: Subscription[]
  personalSetup: PersonalSetupSummary | null
  count: number
  /** Remaining shared external manual quota; null is explicit unlimited. */
  manualRemaining?: number | null
  load: (noCache?: boolean, initial?: SubscriptionList | null) => Promise<void>
  reset: () => void
}

interface SubscriptionQuotaUsage {
  /** True when the user reached their subscription cap; null sub_limit = unlimited. */
  atLimit: boolean
  /** True when the user reached their share link cap; null share_limit = unlimited. */
  atShareLimit: boolean
  /** Number of subscriptions that count toward the creation quota. */
  creationCount: number
  /** Total non-default (share) links across ALL subscriptions. */
  shareLinkCount: number
}

/**
 * Single owner of subscription-quota derivation. Add and Dashboard render the
 * same limits, so they must not keep separate copies of this rule.
 */
export function deriveSubscriptionQuota(
  subscriptions: Subscription[],
  quota: (key: 'sub_limit' | 'share_limit') => number | null,
): SubscriptionQuotaUsage {
  const creationCount = subscriptions.filter(sub => sub.source_version === 1).length
  const subLimit = quota('sub_limit')
  const shareLimit = quota('share_limit')
  const shareLinkCount = subscriptions.reduce(
    (sum, sub) => sum + sub.links.filter((l) => !l.is_default).length,
    0,
  )

  return {
    creationCount,
    shareLinkCount,
    atLimit: subLimit !== null && creationCount >= subLimit,
    atShareLimit: shareLimit !== null && shareLinkCount >= shareLimit,
  }
}

/** Default CalendarLink for a subscription, or undefined if none exists. */
export function defaultLink(sub: Subscription): CalendarLink | undefined {
  return sub.links.find((l) => l.is_default)
}

export function useSubscriptions(): SubscriptionsState {
  const { quota } = useSession()
  const latest = useRef(0)
  const [{ status, data }, setList] = useState<ListState>({ status: 'idle', data: null })

  const load = useCallback(async (noCache = false, initial?: SubscriptionList | null) => {
    const request = ++latest.current
    if (initial === null) {
      setList({ status: 'error', data: null })
      return
    }
    setList(previous => ({ ...previous, status: 'loading' }))
    try {
      const result = initial ?? await api.getSubscriptions(noCache)
      if (request === latest.current) setList({ status: 'ready', data: result })
    } catch {
      // Retain a confirmed list during refresh failures, but block writes until retry.
      if (request === latest.current) setList(previous => ({ ...previous, status: 'error' }))
    }
  }, [])

  const reset = useCallback(() => {
    latest.current++
    setList({ status: 'idle', data: null })
  }, [])

  const subscriptions = data?.subscriptions ?? []
  return {
    status,
    loaded: data !== null,
    subscriptions,
    personalSetup: data?.personal_setup ?? null,
    manualRemaining: data?.manual_remaining,
    count: subscriptions.length,
    ...deriveSubscriptionQuota(subscriptions, quota),
    load,
    reset,
  }
}
