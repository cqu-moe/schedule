import { useReducer, useRef, type RefObject } from 'react'
import { toast } from '@cqu-moe/ui'
import api from '@/api'
import type { PersonalSetupSummary, Subscription, SubscriptionList } from '@/types/api'
import { ACTIVE_SYNC_RUN_WINDOW_MS } from '../../../shared/sync'

const POLL_INTERVAL = 3000
const RATE_LIMIT_POLL_INTERVAL = 5000
const RATE_LIMIT_BACKOFF_WINDOW = 60_000
const POLL_TIMEOUT = 30_000
const POLL_ACTIVE_TIMEOUT = 15 * 60_000

function isRateLimitError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    (error as { response?: { status?: number } }).response?.status === 429
  )
}

/**
 * Tracks the exact backend run returned by POST /syncs. Keeping the run id
 * prevents an older queue delivery from being mistaken for this refresh.
 */
interface PendingRefresh {
  runId: string | null
  oldSyncedAt: string | null
  startedAt: number
  unconfirmedSince: number | null
  runningSince: number | null
  failureSince: number | null
}

export interface SubscriptionsData {
  subscriptions: Subscription[]
  personalSetup: PersonalSetupSummary | null
  manualRemaining?: number | null
}

// Key by backend run, not by message. A failed view takes precedence within its run.
function announceOutcomes(outcomes: ReadonlyMap<string, string | null>) {
  if (!outcomes.size) return
  const failed = [...outcomes.values()].filter(message => message !== null)
  const succeeded = outcomes.size - failed.length
  if (!failed.length) toast.success(succeeded === 1 ? '同步完成' : `${succeeded} 项同步成功`)
  else if (succeeded) toast.error(`${succeeded} 项同步成功，${failed.length} 项失败`)
  else toast.error(failed.length === 1 ? failed[0] : `${failed.length} 项同步失败`)
}

export function useSyncPolling(
  dataRef: RefObject<SubscriptionsData>,
  loadSubscriptions: (noCache?: boolean) => Promise<SubscriptionList>,
) {
  // Mutable sync-tracking records; forceRender re-renders after mutations.
  const pendingRefreshRef = useRef<Record<string, PendingRefresh>>({})
  const localSyncErrorsRef = useRef<Record<string, string>>({})
  const [, forceRender] = useReducer((x: number) => x + 1, 0)

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollingActiveRef = useRef(false)
  const rateLimitedUntilRef = useRef(0)
  const setupDispatchPromiseRef = useRef<Promise<void> | null>(null)
  // ── Polling ─────────────────────────────────────────────────────────────────

  function stopPolling() {
    pollingActiveRef.current = false
    rateLimitedUntilRef.current = 0
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }

  function scheduleNextPoll(delay?: number) {
    if (!pollingActiveRef.current || pollTimerRef.current) return
    const nextDelay =
      delay ?? (Date.now() < rateLimitedUntilRef.current ? RATE_LIMIT_POLL_INTERVAL : POLL_INTERVAL)
    pollTimerRef.current = setTimeout(runSyncPoll, nextDelay)
  }

  function recoverPendingSetupDispatch(): Promise<void> {
    const setup = dataRef.current.personalSetup
    if (
      setup?.status !== 'created' ||
      (setup.dispatch_status !== 'pending' && setup.dispatch_status !== 'sending')
    ) {
      return Promise.resolve()
    }
    if (setupDispatchPromiseRef.current) return setupDispatchPromiseRef.current

    const request = (async () => {
      try {
        await api.ensureDefaultSubscriptions()
      } catch (error) {
        if (isRateLimitError(error)) {
          rateLimitedUntilRef.current = Math.max(
            rateLimitedUntilRef.current,
            Date.now() + RATE_LIMIT_BACKOFF_WINDOW,
          )
        }
      }
    })()
    setupDispatchPromiseRef.current = request
    const clear = () => {
      if (setupDispatchPromiseRef.current === request) setupDispatchPromiseRef.current = null
    }
    void request.then(clear, clear)
    return request
  }

  function markTimedOut(ids: string[], outcomes: Map<string, string | null>) {
    for (const id of ids) {
      const message = '同步超时，请稍后重试'
      localSyncErrorsRef.current[id] = message
      outcomes.set(pendingRefreshRef.current[id].runId ?? id, message)
      delete pendingRefreshRef.current[id]
    }
  }

  async function runSyncPoll() {
    pollTimerRef.current = null
    try {
      await recoverPendingSetupDispatch()
      await loadSubscriptions(true)
    } catch (error) {
      if (pollingActiveRef.current) {
        const rateLimited = isRateLimitError(error)
        if (rateLimited) {
          rateLimitedUntilRef.current = Math.max(
            rateLimitedUntilRef.current,
            Date.now() + RATE_LIMIT_BACKOFF_WINDOW,
          )
        }
        const now = Date.now()
        const timedOutIds: string[] = []
        for (const [id, pending] of Object.entries(pendingRefreshRef.current)) {
          pending.failureSince ??= now
          if (
            now - pending.failureSince >= POLL_ACTIVE_TIMEOUT ||
            (pending.unconfirmedSince !== null && now - pending.unconfirmedSince >= POLL_TIMEOUT)
          ) {
            timedOutIds.push(id)
          }
        }
        if (timedOutIds.length) {
          const outcomes = new Map<string, string | null>()
          markTimedOut(timedOutIds, outcomes)
          announceOutcomes(outcomes)
          forceRender()
        }
        if (Object.keys(pendingRefreshRef.current).length === 0) stopPolling()
        else scheduleNextPoll(rateLimited ? undefined : RATE_LIMIT_POLL_INTERVAL)
      }
      return
    }

    if (!pollingActiveRef.current) return
    reconcilePendingRefreshes()
  }

  function reconcilePendingRefreshes() {
    const now = Date.now()
    const timedOutIds: string[] = []
    // One personal sync updates multiple views in the same response.
    const outcomes = new Map<string, string | null>()

    for (const [id, pending] of Object.entries(pendingRefreshRef.current)) {
      pending.failureSince = null
      const sub = dataRef.current.subscriptions.find((s) => s.id === id)
      if (!sub) {
        delete pendingRefreshRef.current[id]
        continue
      }
      const key = pending.runId ?? id
      const isSameRun = !pending.runId || sub.sync_run_id === pending.runId
      if (isSameRun && sub.sync_status === 'error') {
        const message = sub.sync_error_message || '同步失败，请稍后重试'
        localSyncErrorsRef.current[id] = message
        outcomes.set(key, message)
        delete pendingRefreshRef.current[id]
        continue
      }
      const legacyTimestampChanged = !pending.runId && sub.last_synced_at !== pending.oldSyncedAt
      if ((isSameRun && sub.sync_status === 'success') || legacyTimestampChanged) {
        delete localSyncErrorsRef.current[id]
        if (!outcomes.has(key)) outcomes.set(key, null)
        delete pendingRefreshRef.current[id]
        continue
      }

      if (isSameRun && sub.sync_status === 'queued') {
        pending.unconfirmedSince = null
        pending.runningSince = null
        const requestedAt = Date.parse(sub.sync_requested_at ?? '')
        const queuedSince =
          Number.isFinite(requestedAt) && requestedAt <= now ? requestedAt : pending.startedAt
        if (now - queuedSince >= ACTIVE_SYNC_RUN_WINDOW_MS) timedOutIds.push(id)
        continue
      }
      if (isSameRun && sub.sync_status === 'running') {
        pending.unconfirmedSince = null
        const startedAt = Date.parse(sub.sync_started_at ?? '')
        if (Number.isFinite(startedAt) && startedAt <= now) pending.runningSince = startedAt
        else pending.runningSince ??= now
        if (now - pending.runningSince >= POLL_ACTIVE_TIMEOUT) timedOutIds.push(id)
        continue
      }

      pending.unconfirmedSince ??= now
      if (now - pending.unconfirmedSince >= POLL_TIMEOUT) timedOutIds.push(id)
    }

    markTimedOut(timedOutIds, outcomes)
    announceOutcomes(outcomes)

    if (Object.keys(pendingRefreshRef.current).length === 0) stopPolling()
    else scheduleNextPoll()
    forceRender()
  }

  function startSyncPolling() {
    if (pollingActiveRef.current) return
    pollingActiveRef.current = true
    rateLimitedUntilRef.current = 0
    scheduleNextPoll()
  }

  /** Track sub ids as pending-refresh, capturing current last_synced_at values. */
  function trackRefresh(runs: Array<{ id: string; runId: string | null }>) {
    const startedAt = Date.now()
    for (const { id, runId } of runs) {
      const sub = dataRef.current.subscriptions.find((s) => s.id === id)
      delete localSyncErrorsRef.current[id]
      pendingRefreshRef.current[id] = {
        runId,
        oldSyncedAt: sub?.last_synced_at ?? null,
        startedAt,
        unconfirmedSince: null,
        runningSince: null,
        failureSince: null,
      }
    }
    forceRender()
    startSyncPolling()
  }

  function trackCurrentActiveRuns() {
    const activeRuns = dataRef.current.subscriptions
      .filter(
        (sub) =>
          (sub.sync_status === 'queued' || sub.sync_status === 'running') &&
          !(sub.id in pendingRefreshRef.current),
      )
      .map((sub) => ({ id: sub.id, runId: sub.sync_run_id }))
    if (activeRuns.length > 0) trackRefresh(activeRuns)
  }

  function resumePolling() {
    for (const sub of dataRef.current.subscriptions) {
      if (
        !(sub.id in pendingRefreshRef.current) &&
        (sub.sync_status === 'success' || sub.sync_status === 'error')
      ) {
        delete localSyncErrorsRef.current[sub.id]
      }
    }
    trackCurrentActiveRuns()
    reconcilePendingRefreshes()
  }

  return {
    pending: pendingRefreshRef.current,
    errors: localSyncErrorsRef.current,
    trackRefresh,
    trackCurrentActiveRuns,
    stopPolling,
    resumePolling,
  }
}
