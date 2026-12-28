import { MANUAL_REFRESH_COOLDOWN_MS } from '../../../shared/sync'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import {
  ActionButton,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Label,
  PageHeader,
  PageState,
  Switch,
  Skeleton,
  toast,
} from '@cqu-moe/ui'
import {
  CalendarDays,
  ChevronDown,
  Copy,
  BookOpen,
  Plus,
  Download,
  Ellipsis,
  ExternalLink,
  Loader2,
  QrCode,
  Share2,
  Trash2,
} from 'lucide-react'
import api from '@/api'
import { AUTH_BASE_URL, authCquBindUrl } from '@/config/auth'
import FirstSyncNotice from '@/components/FirstSyncNotice'
import SubscriptionActions from '@/components/SubscriptionActions'
import SyncActionButton from '@/components/SyncActionButton'
import QrcodeModal, { preloadSaveButton } from '@/components/QrcodeModal'
import ShareLinksDialog from '@/components/ShareLinksDialog'
import { DashboardMetaSkeleton, LoadingRegion, SubscriptionListSkeleton } from '@/components/LoadingSkeletons'
import { useCalendarLinkCopy } from '@/hooks/useCalendarLinkCopy'
import { useButtonFeedback } from '@/hooks/useButtonFeedback'
import { useSyncPolling, type SubscriptionsData } from '@/hooks/useSyncPolling'
import { bindingHint, emptySubscriptionMessage, subscriptionAccess } from '@/lib/subscription-access'
import { externalSyncBlock, syncAction, type SyncAction } from '@/lib/sync-action'
import { usePersonalSetup } from '@/hooks/usePersonalSetup'
import { defaultLink, deriveSubscriptionQuota } from '@/hooks/useSubscriptions'
import { deriveFirstSyncPhase } from '@/lib/first-sync-state'
import { captureScheduleEvent } from '@/lib/posthog'
import { SOURCE_TYPE_LABELS } from '@/lib/sourceLabels'
import { useSession } from '@/providers/app'
import type {
  CalendarLink,
  CalendarCaps,
  Subscription,
  SubscriptionList,
} from '@/types/api'
import { parseApiError } from '@/utils/error'
import { buildLinkUrl } from '@/utils/links'
import './dashboard.css'

// ── Constants & helpers ───────────────────────────────────────────────────────

const DOWNLOAD_LABELS = {
  ics: 'ICS 文件',
  data_json: '课表 JSON',
  origin_json: '原始 JSON',
  csv: 'CSV',
} as const

const syncDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Shanghai',
})

function formatDate(isoString: string): string {
  const date = new Date(isoString)
  return Number.isNaN(date.getTime()) ? date.toString() : syncDate.format(date)
}

function formatInterval(minutes: number) {
  return minutes % 60 === 0 ? `${minutes / 60} 小时` : `${minutes} 分钟`
}

function externalSyncIntervalLabel(caps: CalendarCaps): string {
  if (caps.external_sync_interval === undefined) return '未开通自动同步'
  if (caps.external_sync_interval === 0) return '自动同步已关闭'
  return `每 ${formatInterval(caps.external_sync_interval)}自动同步`
}

function externalManualRefreshLabel(
  caps: CalendarCaps,
  remaining: number | null | undefined,
): string {
  if (caps.external_manual_refresh === undefined) return '未开通手动同步'
  if (caps.external_manual_refresh === 0) return '手动同步已关闭'
  if (remaining === undefined) return '剩余次数未知'
  if (remaining === null) return '手动同步不限次数'
  return `今日还可同步 ${remaining} 次`
}

function captureAction(
  operation: string,
  outcome: 'success' | 'failure' | 'unverified',
  properties: Record<string, unknown> = {},
): void {
  captureScheduleEvent('schedule_action_finished', {
    actor_type: 'user',
    trigger: 'user',
    operation,
    outcome,
    ...properties,
  })
}

interface EnrichedSub {
  sub: Subscription
  defaultLink: CalendarLink | undefined
  action: SyncAction
}

export default function Dashboard() {
  const session = useSession()
  const location = useLocation()
  const {
    preparing,
    error: preparationError,
    startedThisVisit,
    begin: beginPersonalSetup,
  } = usePersonalSetup()

  // ── Data (owned here so post-load reads are never stale) ──────────────────

  const dataRef = useRef<SubscriptionsData>({ subscriptions: [], personalSetup: null })
  const [data, setData] = useState<SubscriptionsData>(dataRef.current)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const subscriptionLoadPromiseRef = useRef<Promise<SubscriptionList> | null>(null)

  const loadSubscriptions = (noCache = false, initial?: SubscriptionList): Promise<SubscriptionList> => {
    if (subscriptionLoadPromiseRef.current) return subscriptionLoadPromiseRef.current
    const request = (async () => {
      const result = initial ?? await api.getSubscriptions(noCache)
      const next: SubscriptionsData = {
        subscriptions: result.subscriptions,
        personalSetup: result.personal_setup ?? null,
        manualRemaining: result.manual_remaining,
      }
      dataRef.current = next
      setData(next)
      return result
    })()
    subscriptionLoadPromiseRef.current = request
    const clear = () => {
      if (subscriptionLoadPromiseRef.current === request) {
        subscriptionLoadPromiseRef.current = null
      }
    }
    void request.then(clear, clear)
    return request
  }

  // ── UI state ────────────────────────────────────────────────────────────────

  const initialNotification = useRef<boolean | undefined>(undefined)
  const [notificationEnabled, setNotificationEnabled] = useState<boolean | null>(null)
  const [notificationLoading, setNotificationLoading] = useState(false)
  const [notificationLoadError, setNotificationLoadError] = useState(false)
  const [notificationRetry, setNotificationRetry] = useState(0)
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [qrModal, setQrModal] = useState<{ open: boolean; url: string; token: string }>({
    open: false,
    url: '',
    token: '',
  })
  const deletingRef = useRef(false)
  const [deleting, setDeleting] = useState(false)
  const qrTriggerRef = useRef<HTMLElement | null>(null)
  const menuTriggersRef = useRef(new Map<string, HTMLButtonElement>())
  const dialogTriggerRef = useRef<HTMLElement | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareSubId, setShareSubId] = useState<string | null>(null)
  const [firstSyncDismissed, setFirstSyncDismissed] = useState(false)
  const [, refreshCooldown] = useState(0)

  const returnLoadPromiseRef = useRef<Promise<void> | null>(null)

  const { pending, errors, trackRefresh, trackCurrentActiveRuns, stopPolling, resumePolling } =
    useSyncPolling(dataRef, loadSubscriptions)
  const localCooldownUntilRef = useRef<Record<string, number>>({})
  const syncFeedback = useButtonFeedback()
  const copyFeedback = useCalendarLinkCopy(shareOpen ? null : 'dashboard')

  // ── First-sync notice ───────────────────────────────────────────────────────

  const firstSyncDismissKey = useMemo(() => {
    const userId = session.user?.id
    const runId = data.personalSetup?.run_id
    return userId && runId ? `first-sync-dismissed:${userId}:${runId}` : null
  }, [session.user?.id, data.personalSetup?.run_id])

  useEffect(() => {
    if (!firstSyncDismissKey) {
      setFirstSyncDismissed(false)
      return
    }
    try {
      setFirstSyncDismissed(sessionStorage.getItem(firstSyncDismissKey) === '1')
    } catch {
      setFirstSyncDismissed(false)
    }
  }, [firstSyncDismissKey])

  function dismissFirstSync() {
    setFirstSyncDismissed(true)
    if (!firstSyncDismissKey) return
    try {
      sessionStorage.setItem(firstSyncDismissKey, '1')
    } catch {
      // Dismissal remains page-local when storage is unavailable.
    }
  }

  // ── Derived state ───────────────────────────────────────────────────────────

  const subscriptions = data.subscriptions
  const count = subscriptions.length
  const { atLimit, atShareLimit, creationCount, shareLinkCount } =
    deriveSubscriptionQuota(subscriptions, session.quota)
  const externalLimitReached = atLimit && session.can('external') && session.isCquBound
  const externalLimitMessage = creationCount ? '已达外部订阅上限' : '当前账号没有外部订阅额度'
  const personalSubs = subscriptions.filter((s) => s.is_personal)
  const access = subscriptionAccess(session, personalSubs.length > 0, atLimit)
  const canPrepare = access.canPrepare && !preparing && !preparationError && !loadError
  const binding = bindingHint(session.cquBindStatus)
  const manualBlock = binding ?? (!session.can('sync') || session.quota('manual_refresh') === 0
    ? '手动同步未开通' : null)
  const personalInterval = session.caps?.sync_interval
  const externalManualRemaining = data.manualRemaining
  const canChangeNotification = session.can('change_notification')

  const firstSyncTargetIds =
    data.personalSetup?.status === 'created' ? data.personalSetup.subscription_ids : []
  const pendingIds = new Set(Object.keys(pending))
  const hasUnfinishedFirstSync =
    firstSyncTargetIds.length > 0 &&
    subscriptions.some((sub) => firstSyncTargetIds.includes(sub.id) && !sub.last_synced_at)
  const firstSyncContext = startedThisVisit || hasUnfinishedFirstSync
  const firstSyncPhase = deriveFirstSyncPhase({
    subscriptions,
    targetIds: firstSyncTargetIds,
    pendingIds,
    localErrors: errors,
    preparing,
    preparationError,
  })
  const showFirstSyncNotice = Boolean(preparationError) || (!firstSyncDismissed && firstSyncContext)

  function isFirstSyncCard(sub: Subscription): boolean {
    return (sub.source_version === 1 && !sub.last_synced_at) || (firstSyncContext && firstSyncTargetIds.includes(sub.id))
  }

  function firstSyncLinkUnavailable(sub: Subscription): boolean {
    return sub.is_active === false || (sub.source_version === 1 && sub.external_state !== undefined && sub.external_state !== 'active') || (isFirstSyncCard(sub) && !sub.last_synced_at)
  }

  // Buttons display whole minutes. Wake at the next label change (including
  // expiry), even when different subscriptions have staggered deadlines.
  const now = Date.now()
  const cooldowns = new Map<string, number>()
  let nextChange = Infinity
  for (const sub of subscriptions) {
    const persistedUntil = sub.manual_refresh_at
      ? Date.parse(sub.manual_refresh_at) + MANUAL_REFRESH_COOLDOWN_MS
      : 0
    const until = Math.max(persistedUntil, localCooldownUntilRef.current[sub.id] ?? 0)
    if (until > now) {
      const seconds = Math.ceil((until - now) / 1000)
      cooldowns.set(sub.id, seconds)
      nextChange = Math.min(nextChange, until - (Math.ceil(seconds / 60) - 1) * 60_000)
    }
  }

  const refreshCooldownSeconds = (sub: Subscription) => cooldowns.get(sub.id) ?? 0
  useEffect(() => {
    if (!Number.isFinite(nextChange)) return
    let timer: number | undefined
    const tick = () => refreshCooldown(value => value + 1)
    const updateVisibility = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === 'hidden') return
      const delay = nextChange - Date.now()
      if (delay <= 0) tick()
      else timer = window.setTimeout(updateVisibility, delay)
    }
    updateVisibility()
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [nextChange])

  function isSubSyncing(sub: Subscription): boolean {
    return (
      sub.id in pending ||
      (!errors[sub.id] &&
        (sub.sync_status === 'queued' || sub.sync_status === 'running'))
    )
  }

  function syncErrorMessage(sub: Subscription): string | null {
    if (sub.id in pending) return null
    return (
      errors[sub.id] ??
      (sub.sync_status === 'error' ? sub.sync_error_message : null)
    )
  }

  function syncProgressLabel(sub: Subscription): string {
    if (sub.external_state === 'reselecting') return '重新同步中…'
    if (isFirstSyncCard(sub)) return '首次同步中…'
    return sub.sync_status === 'queued' && Boolean(sub.sync_error_code)
      ? '同步遇到临时故障，正在自动重试…'
      : '同步中…'
  }

  // All three personal views target the same backend operation and cooldown.
  const personalAction = syncAction({
    blocked: manualBlock ?? (!personalSubs.length ? '个人课表暂未就绪' : null),
    cooldownSeconds: Math.max(0, ...personalSubs.map(refreshCooldownSeconds)),
    syncing: personalSubs.some(isSubSyncing),
    failed: personalSubs.some(sub => Boolean(syncErrorMessage(sub))),
    feedback: syncFeedback.stateOf(),
  })

  const enrichedSubs: EnrichedSub[] = subscriptions.map((sub) => ({
    sub,
    defaultLink: defaultLink(sub),
    action: sub.is_personal ? personalAction : syncAction({
      blocked: externalSyncBlock(session, sub, externalManualRemaining),
      cooldownSeconds: refreshCooldownSeconds(sub),
      syncing: isSubSyncing(sub),
      failed: Boolean(syncErrorMessage(sub)),
      feedback: syncFeedback.stateOf(sub.id),
    }),
  }))

  // Store-derived so the reference updates after load() replaces objects.
  const activeShareSub = shareSubId
    ? (subscriptions.find((s) => s.id === shareSubId) ?? null)
    : null

  const currentUrl = window.location.origin + location.pathname + location.search + location.hash
  const bindHref = useMemo(() => authCquBindUrl(currentUrl), [currentUrl])
  const repairBindHref = useMemo(() => authCquBindUrl(currentUrl, { repair: true }), [currentUrl])

  // ── Actions ─────────────────────────────────────────────────────────────────

  function openDeleteSubDialog(sub: Subscription) {
    if (sub.is_personal) return
    dialogTriggerRef.current = menuTriggersRef.current.get(sub.id) ?? null
    setDeleteTarget({ id: sub.id, name: sub.source_name })
  }

  function openShareLinks(sub: Subscription) {
    dialogTriggerRef.current = menuTriggersRef.current.get(sub.id) ?? null
    setShareSubId(sub.id)
    setShareOpen(true)
  }

  function restoreDialogFocus(event: Event) {
    event.preventDefault()
    const trigger = dialogTriggerRef.current
    if (trigger?.isConnected) trigger.focus()
    else document.getElementById('main-content')?.focus()
    dialogTriggerRef.current = null
  }

  function handleCopyIcs(trigger: HTMLButtonElement, item: EnrichedSub) {
    if (!item.defaultLink || firstSyncLinkUnavailable(item.sub)) return
    const url = buildLinkUrl(session.publicUrl, item.defaultLink.token, 'ics')
    void copyFeedback.copy(trigger, item.sub.id, url, 'ics')
  }

  function openQrModal(item: EnrichedSub) {
    if (!item.defaultLink || firstSyncLinkUnavailable(item.sub)) return
    qrTriggerRef.current = document.activeElement as HTMLElement
    setQrModal({
      open: true,
      url: buildLinkUrl(session.publicUrl, item.defaultLink.token, 'ics'),
      token: item.defaultLink.token,
    })
    captureAction('show_calendar_qr_code', 'success', { format: 'ics' })
  }

  async function handleSync(item?: EnrichedSub) {
    const action = item?.action ?? personalAction
    if (action.disabled) return
    const externalId = item && !item.sub.is_personal ? item.sub.id : undefined
    try {
      await syncFeedback.run(async () => {
        const result = externalId
          ? await api.refreshSubscription(externalId)
          : await api.refreshPersonalSubscription()
        if (externalId && result.manual_remaining !== undefined) {
          const next = { ...dataRef.current, manualRemaining: result.manual_remaining }
          dataRef.current = next
          setData(next)
        }
        const affectedIds = result.affected_subscription_ids?.length
          ? result.affected_subscription_ids
          : externalId ? [externalId] : personalSubs.map(sub => sub.id)
        const cooldownUntil =
          Date.parse(result.cooldown_until ?? '') || Date.now() + MANUAL_REFRESH_COOLDOWN_MS
        for (const id of affectedIds) localCooldownUntilRef.current[id] = cooldownUntil
        trackRefresh(affectedIds.map((id) => ({ id, runId: result.run_id })))
        if (!externalId) await loadSubscriptions(true).catch(() => {})
      }, externalId)
    } catch (error) {
      toast.error(parseApiError(error, '同步失败'))
      if (externalId) await loadSubscriptions(true).catch(() => {})
    }
  }

  async function handleDeleteSub(sid: string) {
    const sub = dataRef.current.subscriptions.find((item) => item.id === sid)
    if (!sub || sub.is_personal || deletingRef.current) return
    deletingRef.current = true
    setDeleting(true)
    try {
      await api.deleteSubscription(sid)
      dialogTriggerRef.current = null
      toast.success('订阅已删除')
      setDeleteTarget(null)
      await loadSubscriptions(true).catch(() => {})
    } catch (error) {
      toast.error(parseApiError(error, '删除订阅失败'))
    } finally {
      deletingRef.current = false
      setDeleting(false)
    }
  }

  async function retryFirstSync() {
    if (preparationError) {
      await beginPersonalSetup()
      await loadSubscriptions(true).catch(() => {})
      trackCurrentActiveRuns()
      return
    }
    await handleSync()
  }

  async function toggleNotification() {
    if (notificationLoading || notificationEnabled === null) return
    const next = !notificationEnabled
    setNotificationLoading(true)
    try {
      const settings = await api.updateNotificationSettings(next)
      setNotificationEnabled(settings.enabled)
      captureAction('change_notification', 'success')
    } catch {
      captureAction('change_notification', 'failure')
      toast.error('保存通知设置失败')
    } finally {
      setNotificationLoading(false)
    }
  }

  async function reloadAfterError() {
    setLoadError(false)
    setLoading(true)
    try {
      await loadSubscriptions(true)
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  function refreshFromReturn(): Promise<void> {
    if (returnLoadPromiseRef.current) return returnLoadPromiseRef.current
    const request = (async () => {
      await session.reloadSession()
      await loadSubscriptions(true)
      resumePolling()
    })()
    returnLoadPromiseRef.current = request
    const clear = () => {
      if (returnLoadPromiseRef.current === request) returnLoadPromiseRef.current = null
    }
    void request.then(clear, clear)
    return request
  }

  useEffect(() => {
    const handleWindowFocus = () => {
      void refreshFromReturn().catch(() => undefined)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') handleWindowFocus()
    }
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void refreshFromReturn().catch(() => undefined)
    }
    window.addEventListener('focus', handleWindowFocus)
    window.addEventListener('pageshow', handlePageShow)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    void (async () => {
      try {
        const setupRequested = new URLSearchParams(location.search).get('setup') === '1'
        if (setupRequested) {
          // usePersonalSetup only ensures defaults; the page loads its own list.
          await beginPersonalSetup()
        }
        const initial = session.takeInitialPage?.(location.key)
        initialNotification.current = initial?.notificationEnabled
        if (initial?.list === null) setLoadError(true)
        else await loadSubscriptions(false, initial?.list)
      } catch {
        setLoadError(true)
      } finally {
        setLoading(false)
        trackCurrentActiveRuns()
      }
    })()

    return () => {
      window.removeEventListener('focus', handleWindowFocus)
      window.removeEventListener('pageshow', handlePageShow)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      stopPolling()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!canChangeNotification) return
    if (initialNotification.current !== undefined) {
      setNotificationEnabled(initialNotification.current)
      initialNotification.current = undefined
      return
    }
    let active = true
    setNotificationEnabled(null)
    setNotificationLoadError(false)
    setNotificationLoading(true)
    api
      .getNotificationSettings()
      .then((settings) => {
        if (active) setNotificationEnabled(settings.enabled)
      })
      .catch(() => {
        if (active) setNotificationLoadError(true)
      })
      .finally(() => {
        if (active) setNotificationLoading(false)
      })
    return () => {
      active = false
    }
  }, [canChangeNotification, session.user?.id, notificationRetry])

  // ── Render ──────────────────────────────────────────────────────────────────
  const initialLoading = loading || session.sessionPending

  return (
    <>
      <PageHeader
        title="我的订阅"
        actions={
          <div className="dash-header-actions">
            {(initialLoading || personalSubs.length > 0) && <SyncActionButton
              state={personalAction.state}
              labels={{
                idle: initialLoading ? '同步个人课表' : personalAction.hint ?? '同步个人课表',
                loading: '同步中…',
                success: '已同步',
                error: '同步失败，重试',
              }}
              disabled={initialLoading || personalAction.disabled}
              onClick={() => void handleSync()}
            />}
            {initialLoading ? <Button disabled><Plus aria-hidden="true" />添加订阅</Button> : access.canSearch && (
              <Button asChild size="default">
                <Link to="/add" aria-describedby={externalLimitReached && !loadError ? 'external-limit' : undefined}>
                  {access.external === 'create' && <Plus aria-hidden="true" />}
                  {access.external === 'create' ? '添加订阅' : '搜索课表'}
                </Link>
              </Button>
            )}
            {canPrepare && count > 0 && <Button asChild variant="outline">
              <Link to="/add?setup=1">重新准备课表</Link>
            </Button>}
          </div>
        }
      />

      {initialLoading ? <DashboardMetaSkeleton /> : !loadError && (
        <div className="dash-meta">
          <details>
            <summary className="dash-summary">
              <span className="dash-count">{count} 个订阅</span>
              <span className="dash-summary-label">
                同步与额度 <ChevronDown size={16} aria-hidden="true" />
              </span>
              {!session.can('sync') && <span className="dash-limit-note">自动同步未开通</span>}
              {externalLimitReached && <span className="dash-limit-note" id="external-limit">{externalLimitMessage}</span>}
            </summary>
            <div className="dash-details">
              <div>
                <h2>个人课表</h2>
                <p>{session.can('sync') ? binding ?? '自动同步已开启' : '请联系管理员开通日历同步权限。'}</p>
                {!binding && session.can('sync') && personalInterval != null && personalInterval > 0 && (
                  <p>同步间隔约 {formatInterval(Math.max(15, personalInterval))}</p>
                )}
                {!manualBlock && personalSubs.length > 1 && <p>课程和考试一起同步，无需逐个操作。</p>}
              </div>
              <div>
                <h2>外部订阅</h2>
                {session.caps?.external ? (
                  <>
                    <p>外部订阅额度 {creationCount} / {session.quota('sub_limit') ?? '无限'}</p>
                    {binding ? <p>{binding}</p> : <>
                      <p>{externalSyncIntervalLabel(session.caps)}</p>
                      <p>{externalManualRefreshLabel(session.caps, externalManualRemaining)}</p>
                    </>}
                  </>
                ) : <p>外部订阅未开通</p>}
              </div>
            </div>
          </details>
          <Link className="dash-guide" to="/api-docs#subscribe">
            <BookOpen size={16} aria-hidden="true" />
            订阅指南
          </Link>
        </div>
      )}

      {initialLoading ? (
        <SubscriptionListSkeleton />
      ) : loadError ? (
        <PageState
          state="error"
          title="暂时无法加载订阅"
          description="请检查网络连接，再重新加载订阅列表。"
          action={
            <Button variant="outline" onClick={() => void reloadAfterError()}>
              重新加载
            </Button>
          }
        />
      ) : (
        <>
          {showFirstSyncNotice && firstSyncPhase && (
            <FirstSyncNotice
              phase={firstSyncPhase}
              preparationFailed={Boolean(preparationError)}
              errorMessage={preparationError ?? ''}
              retryDisabled={preparationError ? preparing : personalAction.disabled}
              retryHint={preparationError ? '正在重试' : personalAction.hint ?? ''}
              onRetry={() => void retryFirstSync()}
              onDismiss={dismissFirstSync}
            />
          )}

          {!loading && session.isCquUnbound && (
            <div className="dash-card dash-bind-card">
              <p className="dash-bind-title">
                {session.cquBindStatus === 'deleting'
                  ? '统一认证账号正在解绑'
                  : '尚未绑定重庆大学统一认证账号'}
              </p>
              <p className="dash-sync-meta">
                {session.cquBindStatus === 'deleting'
                  ? '清理完成前无法同步个人课表，请在认证中心查看解绑进度。'
                  : '个人课表同步依赖你的统一认证账号，绑定后即可继续。'}
              </p>
              <Button asChild variant="outline" size="default">
                <a
                  href={
                    session.cquBindStatus === 'deleting'
                      ? `${AUTH_BASE_URL}/settings/cqu`
                      : bindHref
                  }
                >
                  {session.cquBindStatus === 'deleting'
                    ? '查看解绑进度'
                    : '绑定重庆大学统一认证账号'}
                </a>
              </Button>
            </div>
          )}

          <h2 className="sr-only">课表订阅</h2>
          <ul className="dash-list" aria-label="课表订阅">
            {enrichedSubs.map(item => {
              const { sub, defaultLink: link, action } = item
              const linksDisabled = firstSyncLinkUnavailable(sub)
              const hintId = linksDisabled && link ? `link-hint-${sub.id}` : undefined
              const hintTrigger = hintId && { role: 'group', tabIndex: 0, 'aria-describedby': hintId }
              return <li className={sub.source_version === 1 ? 'dash-card dash-external-card' : 'dash-card'} key={sub.id}>
                <div className="dash-card-info">
                  <div className="dash-card-title">
                    <CalendarDays size={20} aria-hidden="true" />
                    {(!sub.is_personal || !sub.source_name.includes(SOURCE_TYPE_LABELS[sub.source_type])) && (
                      <span className="dash-badge">{SOURCE_TYPE_LABELS[sub.source_type] ?? sub.source_type}</span>
                    )}
                    <h3 className="dash-card-name">{sub.source_name}</h3>
                  </div>
                  <div className="dash-card-sub">
                    {sub.session_name && (
                      <span className="dash-semester">{sub.session_name}</span>
                    )}
                    {sub.external_state !== 'reselecting' && sub.import_quality === 'partial' && <span className="dash-sync-error">部分内容未导入（{sub.skipped_count ?? 0} 项）</span>}
                    {sub.external_state !== 'reselecting' && sub.import_quality === 'empty' && <span className="dash-sync-meta">当前学期暂无课表安排</span>}
                    {sub.external_state === 'expired' ? (
                      <span className="dash-sync-error">教学班已过期</span>
                    ) : syncErrorMessage(sub) ? (
                      <>
                        <span className="dash-sync-error">
                          同步失败{sub.source_version === 1 || !isFirstSyncCard(sub) ? `：${syncErrorMessage(sub)}` : ''}
                          {sub.sync_error_code === 'NEEDS_REAUTH' && (
                            <a href={repairBindHref}>重新绑定重庆大学统一认证账号</a>
                          )}
                        </span>
                        {sub.external_state !== 'reselecting' && sub.last_synced_at && (
                          <span className="dash-sync-meta">上次成功：{formatDate(sub.last_synced_at)}</span>
                        )}
                      </>
                    ) : isSubSyncing(sub) ? (
                      <span className="dash-sync-progress">
                        <Loader2 />
                        {syncProgressLabel(sub)}
                      </span>
                    ) : isFirstSyncCard(sub) &&
                      sub.sync_status === 'success' &&
                      sub.last_synced_at ? (
                      <span className="dash-sync-meta">刚刚同步</span>
                    ) : sub.external_state === 'reselecting' ? (
                      <span className="dash-sync-meta">等待重新同步</span>
                    ) : sub.last_synced_at ? (
                      <span className="dash-sync-meta">
                        同步于 {formatDate(sub.last_synced_at)}
                      </span>
                    ) : (
                      <span className="dash-sync-meta">尚未同步</span>
                    )}
                  </div>
                </div>
                <SubscriptionActions hintId={hintId} sub={sub}>
                  <div className="dash-sync-controls">
                    {sub.user_id === session.user?.id && sub.source_version === 1 && sub.source_type === 'course'
                      && !sub.is_personal && sub.sync_status !== 'queued' && sub.sync_status !== 'running'
                      && !isSubSyncing(sub) && session.can('external') && session.cquBindStatus === 'active'
                      && session.externalAvailability.create_types.includes('course')
                      && (sub.external_state === 'expired' || (sub.external_state === 'reselecting' && sub.sync_status === 'error')) && (
                        <Button asChild variant="outline">
                          <Link to={`/add?reselect=${encodeURIComponent(sub.id)}`} aria-label={`重新选择教学班：${sub.source_name}`}>
                            重新选择教学班
                          </Link>
                        </Button>
                      )}
                    <SyncActionButton
                      hintId={action.disabled ? hintId : undefined}
                      state={action.state}
                      labels={{
                        idle: action.hint ?? '同步',
                        loading: '同步中',
                        success: '已刷新',
                        error: '重试同步',
                      }}
                      disabled={action.disabled}
                      onClick={() => void handleSync(item)}
                    />
                  </div>
                  {link && (
                    <div className="dash-main-actions" {...hintTrigger} aria-label={hintId && `${sub.source_name}的课表链接`}>
                      {!linksDisabled ? (
                        <Button asChild size="default">
                          <a
                            href={buildLinkUrl(session.publicUrl, link.token, 'web')}
                            target="_blank"
                            rel="noopener"
                            title="网页预览"
                            aria-label={`查看课表：${sub.source_name}`}
                          >
                            <ExternalLink aria-hidden="true" />
                            查看课表
                          </a>
                        </Button>
                      ) : (
                        <Button
                          size="default"
                          aria-label={`查看课表：${sub.source_name}`}
                          disabled
                          aria-describedby={hintId}
                        >
                          <ExternalLink aria-hidden="true" />
                          查看课表
                        </Button>
                      )}
                      <ActionButton
                        variant="outline"
                        idleIcon={Copy}
                        title={linksDisabled ? undefined : `复制日历订阅链接：${sub.source_name}`}
                        state={copyFeedback.stateOf(sub.id)}
                        labels={{
                          idle: '复制链接',
                          loading: '复制中',
                          success: '已复制',
                          error: '复制失败',
                        }}
                        disabled={linksDisabled}
                        aria-describedby={hintId}
                        onClick={(event) => handleCopyIcs(event.currentTarget, item)}
                      />
                    </div>
                  )}
                  <div className="dash-secondary-actions">
                    {link && (
                      <span className="dash-qr-action" {...hintTrigger} aria-label={hintId && `${sub.source_name}的扫码订阅`}>
                        <Button
                          variant="outline"
                          size="icon"
                          title={linksDisabled ? undefined : '二维码'}
                          aria-label={`${sub.source_name}二维码`}
                          disabled={linksDisabled}
                          aria-describedby={hintId}
                          onPointerEnter={linksDisabled ? undefined : preloadSaveButton}
                          onFocus={preloadSaveButton}
                          onClick={() => openQrModal(item)}
                        >
                          <QrCode />
                        </Button>
                      </span>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon"
                          title="更多"
                          aria-label={`${sub.source_name}的更多操作`}
                          ref={(element) => {
                            if (element) menuTriggersRef.current.set(sub.id, element)
                            else menuTriggersRef.current.delete(sub.id)
                          }}
                        >
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      {/* A dialog takes over immediately; do not retain its source menu's exit. */}
                      {!shareOpen && !deleteTarget && (
                        <DropdownMenuContent
                          align="end"
                          onCloseAutoFocus={(event) => {
                            if (dialogTriggerRef.current) event.preventDefault()
                          }}
                        >
                          {link &&
                            (['ics', 'data_json', 'origin_json', 'csv'] as const).map((fmt) => sub.source_version === 1 && linksDisabled ? (
                              <DropdownMenuItem key={fmt} disabled aria-describedby={hintId}>
                                <Download />下载 {DOWNLOAD_LABELS[fmt]}
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem key={fmt} asChild>
                                <a
                                  href={buildLinkUrl(session.publicUrl, link.token, fmt)}
                                  download
                                  onClick={() =>
                                    captureAction('export_calendar', 'unverified', { format: fmt })
                                  }
                                >
                                  <Download />
                                  下载 {DOWNLOAD_LABELS[fmt]}
                                </a>
                              </DropdownMenuItem>
                            ))}
                          <DropdownMenuItem onSelect={() => openShareLinks(sub)}>
                            <Share2 />
                            管理共享链接
                          </DropdownMenuItem>
                          {!sub.is_personal && (
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => openDeleteSubDialog(sub)}
                            >
                              <Trash2 />
                              删除
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      )}
                    </DropdownMenu>
                  </div>
                </SubscriptionActions>
              </li>
            })}
          </ul>

          {subscriptions.length === 0 && !session.isCquUnbound && !preparing && !preparationError && (
            <PageState
              state="empty"
              title="还没有订阅"
              description={emptySubscriptionMessage(access)}
              action={canPrepare && (
                <Button asChild variant="outline" size="default">
                  <Link to="/add?setup=1">重新准备课表</Link>
                </Button>
              )}
            />
          )}
        </>
      )}

      {canChangeNotification && !loading && !loadError && (
        <section className="dash-settings" aria-label="通知设置">
          <div>
            <h2>课表变更通知</h2>
            <p>课表有变化时，通过邮件提醒你。</p>
          </div>

          <div className="dash-notification">
            {notificationLoadError ? <div>
              <p role="alert">通知设置读取失败</p>
              <Button variant="outline" size="sm" onClick={() => setNotificationRetry(value => value + 1)}>重试读取通知设置</Button>
            </div> : notificationEnabled === null ? <LoadingRegion label="正在读取通知设置"><Skeleton className="h-6 w-10 rounded-full" /></LoadingRegion> : <Switch
              id="notification-settings"
              aria-label="课表变更通知"
              checked={notificationEnabled}
              disabled={notificationLoading}
              onCheckedChange={() => void toggleNotification()}
            />}
            <Label htmlFor="notification-settings" className="sr-only">
              课表变更通知
            </Label>
          </div>
        </section>
      )}
      {copyFeedback.fallback}
      {qrModal.url && (
        <QrcodeModal
          open={qrModal.open}
          url={qrModal.url}
          token={qrModal.token}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            qrTriggerRef.current?.focus()
          }}
          onOpenChange={(v) =>
            setQrModal((current) => (v ? current : { ...current, open: false }))
          }
        />
      )}

      {activeShareSub && (
        <ShareLinksDialog
          open={shareOpen}
          subscription={activeShareSub}
          shareLinkCount={shareLinkCount}
          atShareLimit={atShareLimit}
          onCloseAutoFocus={restoreDialogFocus}
          onOpenChange={(v) => {
            if (!v) setShareOpen(false)
          }}
          onChanged={() => {
            void loadSubscriptions(true).catch(() => {})
          }}
        />
      )}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(v) => {
          if (!v && !deletingRef.current) setDeleteTarget(null)
        }}
      >
        <DialogContent onCloseAutoFocus={restoreDialogFocus}>
          <DialogHeader>
            <DialogTitle>确认删除订阅</DialogTitle>
            <DialogDescription>
              确定要删除「{deleteTarget?.name}」的课表订阅吗？已订阅的日历客户端将不再收到更新。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <ActionButton
              variant="destructive"
              state={deleting ? 'loading' : 'idle'}
              labels={{ idle: '删除', loading: '正在删除…', success: '已删除', error: '删除失败' }}
              onClick={() => deleteTarget && void handleDeleteSub(deleteTarget.id)}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
