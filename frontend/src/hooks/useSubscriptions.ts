import { useCallback, useState } from 'react'
import api from '@/api'
import type {
  CalendarLink,
  PersonalSetupSummary,
  Subscription,
} from '@/types/api'
import { useSession } from '@/providers/app'

export interface SubscriptionsState extends SubscriptionQuotaUsage {
  subscriptions: Subscription[]
  personalSetup: PersonalSetupSummary | null
  count: number
  /** Remaining shared external manual quota; null is explicit unlimited. */
  manualRemaining?: number | null
  load: (noCache?: boolean) => Promise<void>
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
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [personalSetup, setPersonalSetup] = useState<PersonalSetupSummary | null>(null)
  const [manualRemaining, setManualRemaining] = useState<number | null | undefined>(undefined)

  const load = useCallback(async (noCache = false) => {
    const data = await api.getSubscriptions(noCache)
    setSubscriptions(data.subscriptions)
    setPersonalSetup(data.personal_setup ?? null)
    setManualRemaining(data.manual_remaining)
  }, [])

  const reset = useCallback(() => {
    setSubscriptions([])
    setPersonalSetup(null)
    setManualRemaining(undefined)
  }, [])

  const count = subscriptions.length
  const quotaUsage = deriveSubscriptionQuota(subscriptions, quota)

  return {
    subscriptions,
    personalSetup,
    manualRemaining,
    count,
    ...quotaUsage,
    load,
    reset,
  }
}

