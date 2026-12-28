import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Profiler, StrictMode } from 'react'
import { MemoryRouter } from 'react-router'
import userEvent from '@testing-library/user-event'
import { AppProvider, type AppContextValue } from '@/providers/app'
import { captureScheduleEvent } from '@/lib/posthog'
import { mockMeResponse, mockSubscription, renderWithApp } from '@/test-utils'
import type { AppConfig, NotificationSettings, PersonalSetupSummary, Subscription, SubscriptionList } from '@/types/api'

const { mockApi, mockToast } = vi.hoisted(() => {
  const mockToast = { error: vi.fn(), success: vi.fn(), info: vi.fn() }
  const mockApi = {
    getMe: vi.fn(),
    getConfig: vi.fn().mockResolvedValue({ public_url: 'https://schedule.cqu.moe' }),
    getSubscriptions: vi.fn().mockResolvedValue({ subscriptions: [], count: 0 }),
    ensureDefaultSubscriptions: vi.fn(),
    getNotificationSettings: vi.fn().mockResolvedValue({ eligible: true, enabled: false }),
    updateNotificationSettings: vi.fn().mockResolvedValue({ eligible: true, enabled: true }),
    refreshSubscription: vi.fn(),
    refreshPersonalSubscription: vi.fn(),
    deleteSubscription: vi.fn(),
    createLink: vi.fn(),
    patchLink: vi.fn(),
    deleteLink: vi.fn(),
    rotateLink: vi.fn(),
  }
  return { mockApi, mockToast }
})

vi.mock('@/api', () => ({ default: mockApi, redirect: { fn: vi.fn() } }))
vi.mock('@/lib/posthog', () => ({
  captureScheduleEvent: vi.fn(),
  syncPostHogIdentity: vi.fn(),
}))
vi.mock('@cqu-moe/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: mockToast,
}))
vi.mock('@/components/ShareLinksDialog', () => ({
  default: ({
    open,
    subscription,
  }: {
    open: boolean
    subscription: { source_name: string }
  }) => (open ? <div data-testid="share-links-dialog">{subscription.source_name}</div> : null),
}))

const { default: Dashboard } = await import('@/views/Dashboard')

function mockList(
  subs: Subscription[],
  setup: PersonalSetupSummary | null = null,
  manualRemaining: number | null = 5,
): SubscriptionList {
  return { subscriptions: subs, count: subs.length, personal_setup: setup, manual_remaining: manualRemaining }
}

function defaultLink(token = 'tok1') {
  return {
    id: 'link-default',
    token,
    label: null,
    formats: ['ics' as const, 'web' as const],
    is_default: true,
  }
}

const PERSONAL_SETUP: PersonalSetupSummary = {
  status: 'created',
  subscription_ids: ['all', 'courses', 'exams'],
  run_id: 'run-setup',
  dispatch_status: 'sent',
}

function firstSyncTrio(
  syncStatus: 'queued' | 'success' | 'error' = 'queued',
): Subscription[] {
  const base = {
    is_personal: true,
    sync_run_id: 'run-setup',
    last_synced_at: syncStatus === 'success' ? '2026-09-10T08:00:00Z' : null,
    sync_error_message: syncStatus === 'error' ? '同步服务暂时不可用' : null,
    links: [defaultLink()],
  }
  return [
    mockSubscription({
      id: 'all',
      source_type: 'personal_all',
      source_name: '我的全部课表',
      sync_status: syncStatus,
      ...base,
    }),
    mockSubscription({
      id: 'courses',
      source_type: 'personal_courses',
      source_name: '我的课程',
      sync_status: syncStatus,
      ...base,
    }),
    mockSubscription({
      id: 'exams',
      source_type: 'personal_exams',
      source_name: '我的考试',
      sync_status: syncStatus,
      ...base,
    }),
  ]
}

async function mountDashboard(
  subs: Subscription[] = [mockSubscription()],
  options: {
    session?: Partial<AppContextValue>
    setup?: PersonalSetupSummary | null
    route?: string
    manualRemaining?: number | null
  } = {},
) {
  mockApi.getSubscriptions.mockResolvedValue({ ...mockList(subs, options.setup ?? null), manual_remaining: 'manualRemaining' in options ? options.manualRemaining : 5 })
  const view = renderWithApp(<Dashboard />, {
    session: options.session,
    routerEntries: [options.route ?? '/dashboard'],
  })
  await waitFor(() => {
    expect(screen.queryByText('正在加载订阅')).not.toBeInTheDocument()
  })
  return view
}

describe('Dashboard view (v2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [], count: 0 })
    mockApi.getNotificationSettings.mockResolvedValue({ eligible: true, enabled: false })
    mockApi.updateNotificationSettings.mockResolvedValue({ eligible: true, enabled: true })
    mockApi.ensureDefaultSubscriptions.mockResolvedValue({
      status: 'created',
      subscription_ids: ['all', 'courses', 'exams'],
      run_id: 'run-setup',
      dispatch_status: 'sent',
    })
    mockApi.refreshPersonalSubscription.mockResolvedValue({
      status: 'queued',
      run_id: 'run-1',
      affected_subscription_ids: ['sub-1'],
      cooldown_until: '',
    })
    mockApi.refreshSubscription.mockResolvedValue({
      status: 'queued',
      run_id: 'run-1',
      affected_subscription_ids: [],
      cooldown_until: '',
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers teaching-class reselection for expired and failed targets, never pending or active targets', async () => {
    mockApi.getSubscriptions.mockResolvedValue(mockList([
      ...(['expired', 'failed', 'pending', 'active', 'legacy'] as const).map(id => mockSubscription({
        id, source_name: id, source_type: 'course', source_version: id === 'legacy' ? 0 : 1, is_personal: false,
        external_state: id === 'failed' || id === 'pending' ? 'reselecting' : id === 'active' ? 'active' : 'expired',
        sync_status: id === 'failed' ? 'error' : id === 'pending' ? 'queued' : 'idle',
        sync_error_message: id === 'failed' ? '采集失败' : null,
        import_quality: id === 'pending' ? 'empty' : undefined,
        last_synced_at: id === 'pending' || id === 'failed' ? '2025-09-01T00:00:00Z' : null,
      })),
    ]))
    renderWithApp(<Dashboard />, { session: { quota: () => 0 } })
    expect(await screen.findByRole('link', { name: '重新选择教学班：expired' })).toHaveAttribute('href', '/add?reselect=expired')
    expect(screen.getByRole('link', { name: '重新选择教学班：failed' })).toHaveAttribute('href', '/add?reselect=failed')
    expect(screen.getAllByRole('link', { name: /重新选择教学班：/ })).toHaveLength(2)
    expect(screen.queryByText('当前学期暂无课表安排')).not.toBeInTheDocument()
    expect(screen.queryByText(/同步于|上次成功/)).not.toBeInTheDocument()
  })

  it.each(['personal', 'legacy'])('keeps the add entry available when only %s subscriptions exist at a one-slot external quota', async kind => {
    const sub = mockSubscription({
      id: kind, source_type: kind === 'personal' ? 'personal_all' : 'instructor',
      is_personal: kind === 'personal', source_version: 0,
    })
    await mountDashboard([sub], { session: { quota: key => key === 'sub_limit' ? 1 : null } })
    expect(screen.getByRole('link', { name: '添加订阅' })).toHaveAttribute('href', '/add')
    expect(screen.queryByText('已达外部订阅上限')).not.toBeInTheDocument()
    expect(screen.getByText('1 个订阅')).toBeInTheDocument()
    expect(screen.getByText('外部订阅额度 0 / 1')).toBeInTheDocument()
  })

  it('keeps only search when a genuine new external subscription uses the last slot', async () => {
    await mountDashboard([
      mockSubscription({ id: 'personal', is_personal: true, source_version: 0 }),
      mockSubscription({ id: 'legacy', source_type: 'instructor', is_personal: false, source_version: 0 }),
      mockSubscription({ id: 'new', source_type: 'course', is_personal: false, source_version: 1, external_state: 'expired' }),
    ], { session: { quota: key => key === 'sub_limit' ? 1 : null } })
    expect(screen.getByRole('link', { name: '搜索课表' })).toHaveAccessibleDescription('已达外部订阅上限')
    expect(screen.getByText('3 个订阅')).toBeInTheDocument()
    expect(screen.getByText('外部订阅额度 1 / 1')).toBeInTheDocument()
    expect(screen.getByText('已达外部订阅上限')).toBeVisible()
    expect(screen.queryByRole('link', { name: '添加订阅' })).not.toBeInTheDocument()
  })

  it('renders the subscription list with count, badges and sync date', async () => {
    const quota = vi.fn((key: string) => (key === 'sub_limit' ? 5 : null))
    await mountDashboard(
      [
        mockSubscription({
          source_name: '张三的课表',
          session_name: '2025秋',
          last_synced_at: '2026-03-01T10:00:00Z',
          links: [defaultLink()],
        }),
        mockSubscription({
          id: 'ext-1',
          source_type: 'instructor',
          source_name: '李四老师',
          session_name: null,
          is_personal: false,
          links: [],
        }),
      ],
      { session: { quota: quota as unknown as AppContextValue['quota'] } },
    )

    expect(screen.getByRole('heading', { name: '我的订阅' })).toBeInTheDocument()
    expect(screen.getByText('2 个订阅')).toBeInTheDocument()
    expect(screen.getByText('外部订阅额度 0 / 5')).toBeInTheDocument()
    expect(screen.getByText('自动同步已开启')).toBeInTheDocument()
    expect(screen.getByText('张三的课表')).toBeInTheDocument()
    expect(screen.getByText('李四老师')).toBeInTheDocument()
    expect(screen.getByText('全部')).toBeInTheDocument()
    expect(screen.getByText('2025秋')).toBeInTheDocument()
    expect(screen.getByText('教师')).toBeInTheDocument()
    expect(screen.getByText(/同步于/)).toBeInTheDocument()
    expect(screen.getByText('尚未同步')).toBeInTheDocument()
  })

  it('shows the empty state with a next step when no subscriptions', async () => {
    await mountDashboard([])
    expect(screen.getByText('还没有订阅')).toBeInTheDocument()
    expect(
      screen.getByText('个人课表暂未就绪，可重新准备课程和考试。'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '添加订阅' })).toHaveAttribute('href', '/add')
    expect(screen.getByRole('link', { name: '重新准备课表' })).toHaveAttribute('href', '/add?setup=1')
  })

  it('avoids a second, conflicting add action when the account has zero slots', async () => {
    await mountDashboard([], { session: { quota: key => key === 'sub_limit' ? 0 : null } })
    expect(screen.getByRole('link', { name: '搜索课表' })).toHaveAccessibleDescription('当前账号没有外部订阅额度')
    expect(screen.getByRole('link', { name: '重新准备课表' })).toHaveAttribute('href', '/add?setup=1')
    expect(screen.queryByRole('link', { name: '添加新订阅' })).not.toBeInTheDocument()
    expect(screen.queryByText('已达外部订阅上限')).not.toBeInTheDocument()
  })

  it('does not send an account without either permission to an empty add page', async () => {
    await mountDashboard([], { session: { can: () => false, caps: mockMeResponse({
      caps: { sync: false, external: false, sub_limit: 0 },
    }).caps.calendar, quota: () => 0 } })
    expect(screen.queryByRole('link', { name: /添加|搜索|准备/ })).not.toBeInTheDocument()
    expect(screen.getByText(/请联系管理员开通日历同步权限或外部订阅/)).toBeVisible()
  })

  it('offers search without advertising creation when only search is available', async () => {
    await mountDashboard([mockSubscription()], { session: {
      externalAvailability: { search_types: ['room'], create_types: [] },
    } })
    expect(screen.getByRole('link', { name: '搜索课表' })).toHaveAttribute('href', '/add')
    expect(screen.queryByRole('link', { name: '添加订阅' })).not.toBeInTheDocument()
  })

  it.each(['unbound', 'pending', 'revoked', 'deleting', undefined] as const)(
    'blocks personal, first-sync and external retries for binding status %s', async cquBindStatus => {
      const external = mockSubscription({ id: 'external', source_type: 'instructor', source_version: 1,
        external_state: 'active', is_personal: false })
      await mountDashboard([...firstSyncTrio('error'), external], {
        setup: PERSONAL_SETUP, session: { cquBindStatus, isCquBound: false, isCquUnbound: cquBindStatus !== undefined },
      })
      expect(screen.queryByText('自动同步已开启')).not.toBeInTheDocument()
      expect(screen.queryByText(/每 .*自动同步|今日还可同步/)).not.toBeInTheDocument()
      const retry = screen.getByRole('button', { name: '重试' })
      expect(retry).toBeDisabled()
      expect(retry).toHaveAccessibleDescription(/绑定|解绑/)
      const buttons = screen.getAllByRole('button', { name: /绑定|解绑/ })
      expect(buttons).toHaveLength(5)
      for (const button of buttons) {
        expect(button).toBeDisabled()
        fireEvent.click(button)
      }
      expect(mockApi.refreshPersonalSubscription).not.toHaveBeenCalled()
      expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
    },
  )

  it('uses the effective minimum personal interval', async () => {
    await mountDashboard([mockSubscription()], { session: {
      caps: mockMeResponse({ caps: { sync_interval: 5 } }).caps.calendar,
    } })
    expect(screen.getByText('同步间隔约 15 分钟')).toBeInTheDocument()
  })

  it('shows personal and external entitlement states separately without treating absent rights as failures', async () => {
    await mountDashboard([mockSubscription()], {
      session: {
        caps: {
          ...mockMeResponse().caps.calendar,
          external_sync_interval: undefined,
          external_manual_refresh: undefined,
        },
      },
    })
    expect(screen.getByText('自动同步已开启')).toBeInTheDocument()
    const summary = screen.getByText('同步与额度')
    expect(screen.getByText('未开通自动同步')).not.toBeVisible()
    await userEvent.click(summary)
    expect(screen.getByText('未开通自动同步')).toBeVisible()
    await userEvent.click(summary)
    expect(screen.getByText('未开通自动同步')).not.toBeVisible()
    expect(screen.getByText('未开通自动同步')).toBeInTheDocument()
    expect(screen.getAllByText('未开通手动同步').length).toBeGreaterThan(0)

    cleanup()
    await mountDashboard([mockSubscription()], {
      session: {
        caps: {
          ...mockMeResponse().caps.calendar,
          external_sync_interval: 0,
          external_manual_refresh: null,
        },
      },
      manualRemaining: null,
    })
    expect(screen.getByText('自动同步已关闭')).toBeInTheDocument()
    expect(screen.getAllByText('手动同步不限次数').length).toBeGreaterThan(0)

    cleanup()
    await mountDashboard([mockSubscription()], {
      session: {
        caps: {
          ...mockMeResponse().caps.calendar,
          external_sync_interval: 30,
          external_manual_refresh: 7,
        },
      },
      manualRemaining: 7,
    })
    expect(screen.getByText('每 30 分钟自动同步')).toBeInTheDocument()
    expect(screen.getAllByText('今日还可同步 7 次').length).toBeGreaterThan(0)

    cleanup()
    await mountDashboard([mockSubscription()], {
      session: {
        caps: {
          ...mockMeResponse().caps.calendar,
          external: false,
        },
        quota: key => key === 'sub_limit' ? 0 : null,
      },
    })
    expect(screen.queryByText(/已达外部订阅上限|没有外部订阅额度/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('同步与额度'))
    expect(screen.getByText('外部订阅未开通')).toBeVisible()
    expect(screen.queryByText(/外部订阅额度|今日还可同步/)).not.toBeInTheDocument()
  })

  it('shows an error state with retry when the list fails to load', async () => {
    mockApi.getSubscriptions.mockRejectedValue(new Error('network'))
    renderWithApp(<Dashboard />)
    await screen.findByText('暂时无法加载订阅')
    expect(screen.queryByText('同步与额度')).not.toBeInTheDocument()
    expect(screen.queryByText(/外部订阅额度/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新加载' })).toBeInTheDocument()

    mockApi.getSubscriptions.mockResolvedValue(mockList([mockSubscription()]))
    await userEvent.click(screen.getByRole('button', { name: '重新加载' }))
    expect(await screen.findByText('我的课表')).toBeInTheDocument()
  })

  it('shows a binding card when auth reports the user is unbound', async () => {
    await mountDashboard([], { session: { isCquUnbound: true } })
    expect(screen.getByText('尚未绑定重庆大学统一认证账号')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: '绑定重庆大学统一认证账号' })
    expect(link.getAttribute('href')).toContain('auth.cqu.moe/cqu/bind?')
  })

  it('copies the ICS URL to clipboard with feedback', async () => {
    await mountDashboard([mockSubscription({ links: [defaultLink('tok-abc')] })])
    const copyButton = screen.getByRole('button', { name: '复制链接' })
    await userEvent.click(copyButton)

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'https://schedule.cqu.moe/api/v2/calendar/tok-abc/calendar.ics',
    )
    expect(await screen.findByRole('button', { name: '已复制' })).toBeInTheDocument()
    expect(captureScheduleEvent).toHaveBeenCalledWith('schedule_action_finished', {
      actor_type: 'user',
      trigger: 'user',
      operation: 'copy_calendar_link',
      outcome: 'success',
      format: 'ics',
    })
  })

  it('keeps new external links unavailable before first successful capture', async () => {
    await mountDashboard([mockSubscription({ source_type: 'admin_class', source_version: 1, is_personal: false,
      source_name: '首次行政班', last_synced_at: null, sync_status: 'error', sync_error_message: '学校暂时不可用', links: [defaultLink()] })])
    const reason = '首次同步成功后即可查看和分享。'
    for (const name of ['查看课表：首次行政班', '复制链接', '首次行政班二维码']) {
      const control = screen.getByRole('button', { name })
      expect(control).toBeDisabled()
      expect(control).toHaveAccessibleDescription(reason)
    }
    expect(screen.getByText(reason)).not.toBeVisible()
    expect(screen.getByText('同步失败：学校暂时不可用')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: '首次行政班的课表链接' })
    fireEvent.click(group)
    expect(screen.getByText(reason)).toBeVisible()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByText(reason)).not.toBeVisible()
    expect(group).toHaveFocus()
    fireEvent.click(group)
    expect(screen.getByText(reason)).toBeVisible()
    await userEvent.click(screen.getByRole('heading', { name: '首次行政班' }))
    expect(screen.getByText(reason)).not.toBeVisible()
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
    expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
  })

  it('shows retained external snapshot time alongside a refresh failure', async () => {
    await mountDashboard([mockSubscription({ source_type: 'admin_class', source_version: 1, is_personal: false,
      source_name: '保留课表行政班', external_state: 'active', last_synced_at: '2026-03-01T10:00:00Z',
      sync_status: 'error', sync_error_message: '学校暂时不可用', links: [defaultLink()] })])
    expect(screen.getByText('同步失败：学校暂时不可用')).toBeInTheDocument()
    expect(screen.getByText('上次成功：2026/03/01 18:00')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查看课表：保留课表行政班' })).toHaveAttribute('href', expect.stringContaining('/view/'))
  })

  it('offers manual copying after denial without sending the URL to analytics', async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'))
    await mountDashboard([mockSubscription({ links: [defaultLink('tok-abc')] })])
    await userEvent.click(screen.getByRole('button', { name: '复制链接' }))

    const fallback = await screen.findByRole('dialog', { name: '手动复制链接' })
    const field = within(fallback).getByRole('textbox', { name: '课表链接' })
    expect(field).toHaveValue('https://schedule.cqu.moe/api/v2/calendar/tok-abc/calendar.ics')
    expect(field).toHaveAttribute('readonly')
    expect(field.closest('[data-sensitive]')).not.toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: '复制失败' })).toHaveFocus())
    expect(field).not.toBeInTheDocument()
    const call = vi.mocked(captureScheduleEvent).mock.calls.at(-1)
    expect(call?.[0]).toBe('schedule_action_finished')
    expect(call?.[1]).toMatchObject({
      actor_type: 'user',
      trigger: 'user',
      operation: 'copy_calendar_link',
      outcome: 'failure',
      format: 'ics',
    })
    expect(JSON.stringify(call?.[1])).not.toContain('tok-abc')
  })

  it('runs the manual refresh state flow: queue → syncing → complete', async () => {
    const sub = mockSubscription({
      last_synced_at: '2026-03-01T10:00:00Z',
      links: [defaultLink()],
    })
    await mountDashboard([sub])

    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '同步' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(mockApi.refreshPersonalSubscription).toHaveBeenCalledTimes(1)
    expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
    expect(mockToast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '同步中' })).toBeInTheDocument()

    mockApi.getSubscriptions.mockResolvedValue(
      mockList([
        {
          ...sub,
          sync_status: 'success',
          sync_run_id: 'run-1',
          last_synced_at: '2026-03-01T11:00:00Z',
        },
      ]),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })

    expect(mockToast.success).toHaveBeenCalledWith('同步完成')
    expect(screen.queryByRole('button', { name: '同步中' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /分钟后可同步/ })).toHaveLength(2)
  })

  it('announces one outcome for a group of three personal views', async () => {
    vi.useFakeTimers()
    mockApi.getSubscriptions.mockResolvedValue(mockList(firstSyncTrio('queued')))
    renderWithApp(<Dashboard />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    mockApi.getSubscriptions.mockResolvedValue(mockList(firstSyncTrio('success')))
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(mockToast.success).toHaveBeenCalledTimes(1)
    expect(mockToast.success).toHaveBeenCalledWith('同步完成')
  })

  it.each([true, false])('counts independent sync runs even with identical errors (personal success %s)', async success => {
    vi.useFakeTimers()
    const external = ['a', 'b'].map(id => mockSubscription({
      id, is_personal: false, source_type: 'room', source_version: 1, external_state: 'active',
      sync_run_id: id, sync_status: 'running',
    }))
    mockApi.getSubscriptions.mockResolvedValue(mockList([...firstSyncTrio('queued'), ...external]))
    renderWithApp(<Dashboard />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    mockApi.getSubscriptions.mockResolvedValue(mockList([
      ...firstSyncTrio(success ? 'success' : 'error'),
      ...external.map(sub => ({ ...sub, sync_status: 'error' as const, sync_error_message: '同步服务暂时不可用' })),
    ]))
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(mockToast.error).toHaveBeenCalledTimes(1)
    expect(mockToast.error).toHaveBeenCalledWith(success ? '1 项同步成功，2 项失败' : '3 项同步失败')
    expect(mockToast.success).not.toHaveBeenCalled()
  })

  it('treats a pending personal card request as the same action on all three views and the header', async () => {
    mockApi.refreshPersonalSubscription.mockReturnValueOnce(new Promise(() => {}))
    await mountDashboard(firstSyncTrio('success'))
    await userEvent.click(screen.getAllByRole('button', { name: '同步' })[0])
    expect(screen.getAllByRole('button', { name: /^同步中/ })).toHaveLength(4)
    expect(screen.queryByRole('button', { name: '同步个人课表' })).not.toBeInTheDocument()
    expect(mockApi.refreshPersonalSubscription).toHaveBeenCalledTimes(1)
  })

  it('keeps the by-id endpoint for an external card sync button', async () => {
    mockApi.refreshSubscription.mockResolvedValue({
      status: 'queued',
      run_id: 'run-2',
      affected_subscription_ids: ['ext-1'],
      cooldown_until: '',
    })
    await mountDashboard([
      mockSubscription({
        id: 'ext-1',
        source_type: 'instructor',
        source_version: 1,
        external_state: 'active',
        is_active: true,
        is_personal: false,
        last_synced_at: '2026-03-01T10:00:00Z',
      }),
    ])
    fireEvent.click(screen.getByRole('button', { name: '同步' }))
    await waitFor(() => {
      expect(mockApi.refreshSubscription).toHaveBeenCalledWith('ext-1')
      expect(mockApi.refreshPersonalSubscription).not.toHaveBeenCalled()
    })
  })

  it('pauses the cooldown clock while hidden and catches up immediately on return', async () => {
    vi.useFakeTimers()
    const now = Date.now()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    mockApi.getSubscriptions.mockResolvedValue(mockList([
      mockSubscription({ manual_refresh_at: new Date(now).toISOString() }),
    ]))
    const onRender = vi.fn()
    const view = renderWithApp(<Profiler id="dashboard" onRender={onRender}><Dashboard /></Profiler>, {
      session: { reloadSession: vi.fn(() => new Promise<never>(() => {})) },
    })
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(screen.getAllByRole('button', { name: '5 分钟后可同步' })).toHaveLength(2)

      visibility.mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      onRender.mockClear()
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
      expect(onRender).not.toHaveBeenCalled()
      expect(screen.getAllByRole('button', { name: '5 分钟后可同步' })).toHaveLength(2)

      visibility.mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
      expect(screen.getAllByRole('button', { name: '3 分钟后可同步' })).toHaveLength(2)
      onRender.mockClear()
      await act(async () => { await vi.advanceTimersByTimeAsync(59_999) })
      expect(onRender).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(screen.getAllByRole('button', { name: '2 分钟后可同步' })).toHaveLength(2)

      visibility.mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
      visibility.mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
      expect(screen.getByRole('button', { name: '同步' })).toBeEnabled()
      expect(screen.queryByRole('button', { name: /分钟后可同步/ })).not.toBeInTheDocument()
    } finally {
      view.unmount()
      visibility.mockRestore()
    }
  })

  it('re-enables staggered subscriptions at their own deadlines', async () => {
    vi.useFakeTimers()
    const now = Date.now()
    const subscriptions = [1_250, 31_500].map((remaining, index) => mockSubscription({
      id: `class-${index}`,
      source_type: 'admin_class',
      source_version: 1,
      is_personal: false,
      external_state: 'active',
      last_synced_at: new Date(now).toISOString(),
      manual_refresh_at: new Date(now - 300_000 + remaining).toISOString(),
    }))
    mockApi.getSubscriptions.mockResolvedValue(mockList(subscriptions))
    const view = renderWithApp(<Dashboard />)
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(screen.getAllByRole('button', { name: '1 分钟后可同步' })).toHaveLength(2)
      await act(async () => { await vi.advanceTimersByTimeAsync(1_250) })
      expect(screen.getByRole('button', { name: '同步' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '1 分钟后可同步' })).toBeDisabled()
      await act(async () => { await vi.advanceTimersByTimeAsync(30_250) })
      expect(screen.getAllByRole('button', { name: '同步' })).toHaveLength(2)
    } finally {
      view.unmount()
    }
  })

  it('uses the list-owned external manual quota while keeping personal refresh independent', async () => {
    const personal = mockSubscription({
      id: 'personal-1',
      last_synced_at: '2026-03-01T10:00:00Z',
      links: [defaultLink()],
    })
    const external = mockSubscription({
      id: 'ext-quota',
      source_type: 'admin_class',
      source_version: 1,
      external_state: 'active',
      is_active: true,
      is_personal: false,
      last_synced_at: '2026-03-01T10:00:00Z',
      links: [defaultLink('ext-tok')],
    })
    mockApi.getSubscriptions.mockResolvedValue(mockList([personal, external], null, 0))
    renderWithApp(<Dashboard />)
    await screen.findAllByText('我的课表')

    expect(screen.getByText('今日还可同步 0 次')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '今日额度已用完' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '同步' }))
    await waitFor(() => expect(mockApi.refreshPersonalSubscription).toHaveBeenCalledOnce())
    expect(mockApi.refreshSubscription).not.toHaveBeenCalled()

    cleanup()
    mockApi.refreshSubscription.mockResolvedValue({
      status: 'queued',
      run_id: 'run-unlimited',
      affected_subscription_ids: ['ext-quota'],
      cooldown_until: '',
      manual_remaining: null,
    })
    mockApi.getSubscriptions.mockResolvedValue(mockList([external], null, null))
    renderWithApp(<Dashboard />)
    const unlimitedButton = await screen.findByRole('button', { name: '同步' })
    expect(screen.getAllByText('手动同步不限次数').length).toBeGreaterThan(0)
    expect(unlimitedButton).toBeEnabled()
    unlimitedButton.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(mockApi.refreshSubscription).toHaveBeenCalledWith('ext-quota'))
  })

  it('keeps external refresh admission dependent on current rights, lifecycle, and known remaining quota', async () => {
    const external = mockSubscription({
      id: 'ext-admission',
      source_type: 'admin_class',
      source_version: 1,
      external_state: 'active',
      is_active: true,
      is_personal: false,
      last_synced_at: '2026-03-01T10:00:00Z',
    })
    const baseCaps = mockMeResponse().caps.calendar
    const cases = [
      {
        label: '外部订阅未开通',
        sub: external,
        caps: { ...baseCaps, external: false },
        remaining: 5,
      },
      {
        label: '未开通手动同步',
        sub: external,
        caps: { ...baseCaps, external_manual_refresh: undefined },
        remaining: 5,
      },
      {
        label: '手动同步已关闭',
        sub: external,
        caps: { ...baseCaps, external_manual_refresh: 0 },
        remaining: 0,
      },
      {
        label: '剩余次数未知',
        sub: external,
        caps: baseCaps,
        remaining: undefined,
      },
      {
        label: '暂不可用',
        sub: { ...external, external_state: 'expired' as const },
        caps: baseCaps,
        remaining: 5,
      },
      {
        label: '暂不可用',
        sub: { ...external, is_active: false },
        caps: baseCaps,
        remaining: 5,
      },
    ]

    for (const item of cases) {
      mockApi.getSubscriptions.mockResolvedValue({
        ...mockList([item.sub], null, item.remaining ?? 5),
        manual_remaining: item.remaining,
      })
      await mountDashboard([item.sub], {
        session: { caps: item.caps, can: key => item.caps[key] === true },
        manualRemaining: item.remaining,
      })
      expect(screen.getByRole('button', { name: item.label })).toBeDisabled()
      expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it.each(['expired', 'reselecting'] as const)('keeps every download unavailable for a %s teaching class', async (external_state) => {
    await mountDashboard([mockSubscription({ source_type: 'course', source_version: 1, is_personal: false,
      external_state, sync_status: external_state === 'reselecting' ? 'queued' : 'idle', links: [defaultLink()] })])
    expect(screen.getByRole('button', { name: '复制链接' })).toHaveAccessibleDescription(
      external_state === 'expired' ? '教学班已过期，重新选择并同步后即可恢复公共链接。' : '重新同步成功后，原公共链接将恢复可用。',
    )
    await userEvent.click(screen.getByRole('button', { name: /的更多操作$/ }))
    const menu = await screen.findByRole('menu')
    for (const item of within(menu).getAllByRole('menuitem', { name: /^下载 / })) {
      expect(item).toHaveAttribute('aria-disabled', 'true')
      expect(item).not.toHaveAttribute('href')
      expect(item.querySelector('a')).toBeNull()
    }
    expect(within(menu).getByRole('menuitem', { name: '管理共享链接' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('opens the share links dialog from the more menu', async () => {
    await mountDashboard([mockSubscription({ links: [defaultLink()] })])
    await userEvent.click(screen.getByRole('button', { name: /的更多操作$/ }))
    const menu = await screen.findByRole('menu')
    await userEvent.click(within(menu).getByText('管理共享链接'))
    expect(await screen.findByTestId('share-links-dialog')).toHaveTextContent('我的课表')
  })

  describe('approved first-sync feedback', () => {
    it('shows one syncing notice and disables link operations until data exists', async () => {
      await mountDashboard(firstSyncTrio('queued'), {
        setup: PERSONAL_SETUP,
        route: '/dashboard?setup=1',
      })

      expect(mockApi.ensureDefaultSubscriptions).toHaveBeenCalledTimes(1)
      expect(document.querySelectorAll('.sync-notice')).toHaveLength(1)
      expect(screen.getByText('正在同步课表')).toBeInTheDocument()
      expect(screen.getByText('3 个订阅')).toBeInTheDocument()
      expect(screen.getByText('我的全部课表')).toBeInTheDocument()

      const copyButtons = screen.getAllByRole('button', { name: '复制链接' })
      expect(copyButtons).toHaveLength(3)
      for (const button of copyButtons) expect(button).toBeDisabled()
      for (const button of screen.getAllByRole('button', { name: /二维码$/ })) {
        expect(button).toBeDisabled()
      }
      for (const button of screen.getAllByRole('button', { name: /的更多操作$/ })) {
        expect(button).toBeEnabled()
      }
    })

    it('shows success for this visit, enables operations, and dismisses the notice', async () => {
      await mountDashboard(firstSyncTrio('success'), {
        setup: PERSONAL_SETUP,
        route: '/dashboard?setup=1',
      })

      expect(screen.getByText('课表已同步')).toBeInTheDocument()
      expect(screen.getAllByText('刚刚同步')).toHaveLength(3)
      for (const button of screen.getAllByRole('button', { name: '复制链接' })) {
        expect(button).toBeEnabled()
      }

      fireEvent.click(screen.getByRole('button', { name: '关闭同步提示' }))
      expect(screen.queryByText('课表已同步')).not.toBeInTheDocument()
      expect(screen.getByText('我的全部课表')).toBeInTheDocument()
      expect(mockApi.deleteSubscription).not.toHaveBeenCalled()
      expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
    })

    it('does not repeat the completed notice on an ordinary later visit', async () => {
      await mountDashboard(firstSyncTrio('success'), { setup: PERSONAL_SETUP })
      expect(screen.queryByText('课表已同步')).not.toBeInTheDocument()
      expect(mockApi.ensureDefaultSubscriptions).not.toHaveBeenCalled()
    })

    it('keeps setup recovery separate from manual refresh permission', async () => {
      const reloadSession = vi.fn().mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ ...mockMeResponse(), cquBindStatus: 'active' })
      await mountDashboard([], {
        route: '/dashboard?setup=1', session: { reloadSession, quota: () => 0 },
      })
      expect(screen.getByText('订阅准备未完成')).toBeVisible()
      await userEvent.click(screen.getByRole('button', { name: '重试' }))
      await waitFor(() => expect(mockApi.ensureDefaultSubscriptions).toHaveBeenCalledOnce())
      expect(mockApi.refreshPersonalSubscription).not.toHaveBeenCalled()
    })

    it('retries a finished sync error through the personal group refresh once', async () => {
      const subs = firstSyncTrio('success')
      subs[1] = {
        ...subs[1],
        sync_status: 'error',
        last_synced_at: null,
        sync_error_message: '同步服务暂时不可用',
      }
      await mountDashboard(subs, { setup: PERSONAL_SETUP })

      expect(screen.getByText('暂时无法同步')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      await waitFor(() => {
        expect(mockApi.refreshPersonalSubscription).toHaveBeenCalledTimes(1)
      })
      expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
      expect(mockApi.ensureDefaultSubscriptions).not.toHaveBeenCalled()
    })
  })

  it('does not present an unknown notification preference as off, and retries a failed read', async () => {
    let rejectRead!: (error: Error) => void
    mockApi.getNotificationSettings.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRead = reject }))
    await mountDashboard()
    expect(screen.queryByRole('switch', { name: '课表变更通知' })).not.toBeInTheDocument()
    expect(screen.getByText('正在读取通知设置')).toHaveAttribute('role', 'status')
    await act(async () => rejectRead(new Error('offline')))
    expect(screen.queryByRole('switch', { name: '课表变更通知' })).not.toBeInTheDocument()
    mockApi.getNotificationSettings.mockResolvedValueOnce({ eligible: true, enabled: true })
    await userEvent.click(screen.getByRole('button', { name: '重试读取通知设置' }))
    expect(await screen.findByRole('switch', { name: '课表变更通知' })).toBeChecked()
    expect(mockApi.updateNotificationSettings).not.toHaveBeenCalled()
  })

  it('shows and toggles the change notification switch for eligible users', async () => {
    await mountDashboard()
    const toggle = screen.getByRole('switch', { name: '课表变更通知' })
    expect(mockApi.getNotificationSettings).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await waitFor(() => expect(toggle).not.toBeDisabled())

    await userEvent.click(toggle)
    await waitFor(() => {
      expect(mockApi.updateNotificationSettings).toHaveBeenCalledWith(true)
    })
    expect(screen.getByRole('switch', { name: '课表变更通知' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  it.each(['config', 'session'])('finishes notification loading across a %s update', async (update) => {
    let resolveConfig!: (config: AppConfig) => void
    let resolveSettings!: (settings: NotificationSettings) => void
    mockApi.getMe.mockResolvedValue(mockMeResponse())
    mockApi.getConfig.mockReturnValue(new Promise<AppConfig>((resolve) => { resolveConfig = resolve }))
    mockApi.getNotificationSettings.mockReturnValue(
      new Promise<NotificationSettings>((resolve) => { resolveSettings = resolve }),
    )
    render(
      <StrictMode>
        <AppProvider>
          <MemoryRouter initialEntries={['/dashboard']}><Dashboard /></MemoryRouter>
        </AppProvider>
      </StrictMode>,
    )
    await waitFor(() => expect(mockApi.getNotificationSettings).toHaveBeenCalled())
    await act(async () => {
      if (update === 'config') resolveConfig({ public_url: 'https://schedule.cqu.moe' })
      else fireEvent.focus(window)
    })
    await act(async () => resolveSettings({ eligible: true, enabled: true }))
    const toggle = screen.getByRole('switch', { name: '课表变更通知' })
    expect(toggle).toBeEnabled()
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })

  it('pilot gate disables external refresh and hides reselection for an excluded user', async () => {
    const active = mockSubscription({ id: 'fixture-active', source_name: '试点行政班', source_type: 'admin_class', source_version: 1,
      is_personal: false, external_state: 'active', last_synced_at: '2026-09-01T00:00:00Z' })
    const expired = mockSubscription({ id: 'fixture-expired', source_name: '过期教学班', source_type: 'course', source_version: 1,
      is_personal: false, external_state: 'expired', is_active: false })
    await mountDashboard([active, expired], { session: { externalAvailability: { search_types: [], create_types: [] } } })
    expect(screen.queryByRole('link', { name: '重新选择教学班：过期教学班' })).not.toBeInTheDocument()
    for (const button of screen.getAllByRole('button', { name: '暂不可用' })) expect(button).toBeDisabled()
    expect(mockApi.refreshSubscription).not.toHaveBeenCalled()
  });
})
