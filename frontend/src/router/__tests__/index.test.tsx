import { beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from '@cqu-moe/ui'
import { appRoutes } from '@/router'
import { AppProvider } from '@/providers/app'
import api from '@/api'
import { readInitialPage } from '@/api/initial'
import { mockMeResponse } from '@/test-utils'
import type { MeResponse } from '@/types/api'

vi.mock('@/api', () => ({ default: {
  getConfig: vi.fn(), getMe: vi.fn(), getInitialSubscriptions: vi.fn(), ensureDefaultSubscriptions: vi.fn(),
  getSubscriptions: vi.fn(), getNotificationSettings: vi.fn(), getViewData: vi.fn(),
}, redirect: { fn: vi.fn() } }))
vi.mock('@/lib/posthog', () => ({
  captureSchedulePageview: vi.fn(), syncPostHogReplay: vi.fn(), captureScheduleEvent: vi.fn(), syncPostHogIdentity: vi.fn(),
}))

function renderRoute(path: string, delayPath?: string, direct = false) {
  let resolveModule!: () => void
  const moduleReady = new Promise<void>(resolve => { resolveModule = resolve })
  const routes = appRoutes.map(root => root.index ? { ...root } : ({ ...root, children: root.children?.map(child => {
    const lazy = child.lazy
    return { ...child, ...(child.path === delayPath && typeof lazy === 'function' ? {
      lazy: async () => { await moduleReady; return lazy() },
    } : {}) }
  }) }))
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const initial = direct ? { key: router.state.location.key, take: () => readInitialPage(router.state.location) } : undefined
  render(<ThemeProvider><AppProvider initial={initial}><RouterProvider router={router} /></AppProvider></ThemeProvider>)
  return { router, resolveModule }
}

async function expectLoadedDashboard() {
  await waitFor(() => expect(screen.queryByText('正在读取订阅状态')).not.toBeInTheDocument())
  expect(screen.getByText('自动同步已开启')).toBeInTheDocument()
}

async function navigate(path: string) {
  const router = createMemoryRouter(appRoutes, { initialEntries: ['/'] })
  await router.initialize()
  await router.navigate(path)
  return router
}

describe('router (v2)', () => {
  beforeEach(() => {
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })))
    vi.mocked(api.getMe).mockReset().mockResolvedValue({ ...mockMeResponse(), cquBindStatus: 'active' })
    vi.mocked(api.getConfig).mockResolvedValue({ public_url: window.location.origin })
    vi.mocked(api.getSubscriptions).mockReset().mockResolvedValue({ subscriptions: [], count: 0 })
    vi.mocked(api.getNotificationSettings).mockReset().mockResolvedValue({ eligible: true, enabled: false })
    vi.mocked(api.getViewData).mockReset().mockReturnValue(new Promise(() => {}))
    vi.mocked(api.ensureDefaultSubscriptions).mockReset().mockResolvedValue({
      status: 'existing', subscription_ids: [], run_id: null, dispatch_status: 'sent',
    })
    vi.mocked(api.getInitialSubscriptions).mockReset().mockResolvedValue({
      session: { ...mockMeResponse(), cquBindStatus: 'active' }, count: 0, subscriptions: [], notification_enabled: true,
    })
  })
  it.each(['/', '/dashboard', '/add', '/api-docs'])(
    '%s resolves to a matched route',
    async (path) => {
      const router = await navigate(path)
      expect(router.state.location.pathname).toBe(path)
      expect(router.state.matches.length).toBeGreaterThan(0)
    },
  )

  it('/view/:token resolves with the token param', async () => {
    const router = await navigate('/view/my-link-token')
    expect(router.state.location.pathname).toBe('/view/my-link-token')
    const leaf = router.state.matches.at(-1)
    expect(leaf?.params.token).toBe('my-link-token')
  })

  it('/calendar/:sub_token redirects to /view/:sub_token', async () => {
    const router = await navigate('/calendar/my-link-token')
    expect(router.state.location.pathname).toBe('/view/my-link-token')
    expect(router.state.matches.at(-1)?.params.token).toBe('my-link-token')
  })

  it('unknown paths fall through to the not-found route', async () => {
    const router = await navigate('/nope')
    expect(router.state.location.pathname).toBe('/nope')
    expect(router.state.matches.at(-1)?.route.path).toBe('*')
  })

  it.each(['direct', 'navigation'])('loads the guide on demand with a loading state and keeps its anchor (%s)', async entry => {
    const scrollIntoView = vi.fn()
    const original = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const { router, resolveModule } = renderRoute(entry === 'direct' ? '/api-docs#subscribe' : '/', 'api-docs')
      let navigation: Promise<void> | undefined
      if (entry === 'navigation') {
        await act(async () => { navigation = router.navigate('/api-docs#subscribe') })
      }
      expect(screen.getByRole('heading', { level: 1, name: '使用指南与 API' })).toBeInTheDocument()
      expect(screen.getByText('正在加载使用指南')).toHaveAttribute('role', 'status')
      expect(screen.queryByRole('heading', { name: '订阅到你的日历' })).not.toBeInTheDocument()
      await act(async () => { resolveModule(); await navigation })
      expect(await screen.findByRole('heading', { name: '订阅到你的日历' })).toBeInTheDocument()
      expect(screen.queryByText('正在加载使用指南')).not.toBeInTheDocument()
      expect(router.state.location.hash).toBe('#subscribe')
      expect(scrollIntoView.mock.instances).toContain(document.getElementById('subscribe'))
    } finally {
      HTMLElement.prototype.scrollIntoView = original
    }
  })

  it.each(['/dashboard', '/add/?reselect=sub-1', '/Dashboard', '/Add/?reselect=MiXeD-sub'])('keeps %s behind loading UI until both module and session are ready', async path => {
    let resolveSession!: (value: MeResponse) => void
    vi.mocked(api.getMe).mockReturnValue(new Promise(resolve => { resolveSession = resolve }))
    const { router, resolveModule } = renderRoute(path, path.toLowerCase().startsWith('/add') ? 'add' : 'dashboard')
    const heading = path.toLowerCase().startsWith('/add') ? '重新选择教学班' : '我的订阅'
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '登录' })).not.toBeInTheDocument()
    await act(async () => { resolveModule() })
    expect(api.getSubscriptions).not.toHaveBeenCalled()
    expect(screen.queryByText('自动同步未开通')).not.toBeInTheDocument()
    expect(screen.queryByText('暂时无法确认登录状态')).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe(path.split('?')[0])
    await act(async () => { resolveSession({ ...mockMeResponse(), cquBindStatus: 'active' }) })
    await waitFor(() => expect(api.getSubscriptions).toHaveBeenCalled())
  })

  it('uses one authenticated read on direct entry, then refreshes on navigation and back', async () => {
    const { router } = renderRoute('/Dashboard/', undefined, true)
    await expectLoadedDashboard()
    expect(screen.getByRole('switch', { name: '课表变更通知' })).toBeChecked()
    expect(api.getInitialSubscriptions).toHaveBeenCalledExactlyOnceWith('dashboard')
    expect(api.getMe).not.toHaveBeenCalled()
    expect(api.getNotificationSettings).not.toHaveBeenCalled()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
    await act(() => router.navigate('/add'))
    await waitFor(() => expect(api.getSubscriptions).toHaveBeenCalledTimes(1))
    await act(() => router.navigate(-1))
    await expectLoadedDashboard()
    expect(api.getSubscriptions).toHaveBeenCalledTimes(2)
    expect(api.getNotificationSettings).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('switch', { name: '课表变更通知' })).not.toBeChecked()
  })

  it('uses a single direct add read without loading notification settings', async () => {
    renderRoute('/add', undefined, true)
    expect(await screen.findByText('个人课表暂未就绪。')).toBeInTheDocument()
    expect(api.getInitialSubscriptions).toHaveBeenCalledExactlyOnceWith('add')
    expect(api.getMe).not.toHaveBeenCalled()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
    expect(api.getNotificationSettings).not.toHaveBeenCalled()
  })

  it('loads just the missing notification setting if that optional read failed', async () => {
    vi.mocked(api.getInitialSubscriptions).mockResolvedValueOnce({
      session: { ...mockMeResponse(), cquBindStatus: 'active' }, subscriptions: [], count: 0,
    })
    renderRoute('/dashboard', undefined, true)
    expect(await screen.findByRole('switch', { name: '课表变更通知' })).not.toBeChecked()
    expect(api.getNotificationSettings).toHaveBeenCalledTimes(1)
    expect(api.getMe).not.toHaveBeenCalled()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
  })

  it('falls back when an older Worker returns an unscoped list', async () => {
    vi.mocked(api.getInitialSubscriptions).mockResolvedValueOnce({ subscriptions: [], count: 0 })
    renderRoute('/dashboard', undefined, true)
    await expectLoadedDashboard()
    expect(api.getMe).toHaveBeenCalledTimes(1)
    expect(api.getSubscriptions).toHaveBeenCalledTimes(1)
    expect(api.getNotificationSettings).toHaveBeenCalledTimes(1)
  })

  it('shows a list retry after provisioning fails, without reporting a session failure', async () => {
    vi.mocked(api.getInitialSubscriptions).mockRejectedValueOnce({
      response: { status: 503, data: { detail: { error: { code: 'DEFAULT_SUBSCRIPTIONS_FAILED' } } } },
    })
    renderRoute('/dashboard', undefined, true)
    expect(await screen.findByText('暂时无法加载订阅')).toBeInTheDocument()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
    await expectLoadedDashboard()
    expect(api.getSubscriptions).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['/dashboard', '暂时无法加载订阅', '重新加载'],
    ['/add', '订阅状态加载失败', '重试'],
  ])('keeps a confirmed account when only the list fails on %s', async (path, title, retry) => {
    vi.mocked(api.getInitialSubscriptions).mockRejectedValueOnce({
      response: { status: 500, data: { detail: { error: { code: 'INTERNAL_ERROR' } } } },
    })
    renderRoute(path, undefined, true)
    expect(await screen.findByText(title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '账户菜单' })).toBeInTheDocument()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: retry }))
    await waitFor(() => expect(api.getSubscriptions).toHaveBeenCalledTimes(1))
    expect(api.getMe).toHaveBeenCalledTimes(1)
  })

  it.each([[429, 'RATE_LIMITED'], [503, 'AUTH_UNAVAILABLE']])(
    'does not probe again when the initial read returns %i', async (status, code) => {
      vi.mocked(api.getInitialSubscriptions).mockRejectedValueOnce({
        response: { status, data: { detail: { error: { code } } } },
      })
      renderRoute('/dashboard', undefined, true)
      expect(await screen.findByText('暂时无法确认登录状态')).toBeInTheDocument()
      expect(api.getMe).not.toHaveBeenCalled()
      expect(api.getSubscriptions).not.toHaveBeenCalled()
    },
  )

  it('preserves the return URL on a rejected combined read without probing again', async () => {
    vi.mocked(api.getInitialSubscriptions).mockRejectedValueOnce({ response: { status: 401 } })
    const { router } = renderRoute('/dashboard?x=1#list', undefined, true)
    expect(await screen.findByText('课表会话已结束')).toBeInTheDocument()
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe('/dashboard?x=1#list')
    expect(api.getMe).not.toHaveBeenCalled()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
  })

  it('confirms the session once and reads the list after setup', async () => {
    const { router } = renderRoute('/dashboard?setup=1', undefined, true)
    await expectLoadedDashboard()
    expect(router.state.location.search).toBe('')
    expect(api.getMe).toHaveBeenCalledTimes(1)
    expect(api.getInitialSubscriptions).not.toHaveBeenCalled()
    expect(api.ensureDefaultSubscriptions).toHaveBeenCalledTimes(1)
    expect(api.getSubscriptions).toHaveBeenCalledTimes(1)
    expect(api.ensureDefaultSubscriptions).toHaveBeenCalledBefore(vi.mocked(api.getSubscriptions))
  })

  it('handles early calendar errors, retries and reads each new token once', async () => {
    vi.mocked(api.getViewData).mockRejectedValueOnce(new Error('offline'))
    const { router, resolveModule } = renderRoute('/view/a', 'view/:token')
    await waitFor(() => expect(api.getViewData).toHaveBeenCalledTimes(1))
    await act(async () => resolveModule())
    fireEvent.click(await screen.findByRole('button', { name: '重试加载' }))
    expect(api.getViewData).toHaveBeenCalledTimes(2)
    await act(() => router.navigate('/view/b'))
    expect(api.getViewData).toHaveBeenCalledTimes(3)
    expect(api.getViewData).toHaveBeenLastCalledWith('b', expect.objectContaining({ aborted: false }))
  })

  it('retries initial session failure without claiming missing permissions or starting protected requests', async () => {
    vi.mocked(api.getMe).mockRejectedValueOnce(new Error('network unavailable'))
    renderRoute('/dashboard')
    expect(await screen.findByText('暂时无法确认登录状态')).toBeInTheDocument()
    expect(api.getSubscriptions).not.toHaveBeenCalled()
    expect(screen.queryByText('自动同步未开通')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await expectLoadedDashboard()
  })

  it('preserves the protected pathname, query and hash after a confirmed 401', async () => {
    vi.mocked(api.getMe).mockRejectedValueOnce({ response: { status: 401 } })
    const { router } = renderRoute('/dashboard?setup=1#subscriptions')
    expect(await screen.findByText('课表会话已结束')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/signed-out')
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe('/dashboard?setup=1#subscriptions')
    expect(api.getSubscriptions).not.toHaveBeenCalled()
  })

  it('retains the loaded dashboard during background refresh and lazy calendar navigation, then returns', async () => {
    vi.mocked(api.getViewData).mockReturnValue(new Promise(() => {}))
    const { router, resolveModule } = renderRoute('/dashboard', 'view/:token')
    await expectLoadedDashboard()
    let rejectRefresh!: (error: unknown) => void
    vi.mocked(api.getMe).mockReturnValueOnce(new Promise((_, reject) => { rejectRefresh = reject }))
    fireEvent.focus(window)
    expect(screen.getByText('自动同步已开启')).toBeInTheDocument()
    expect(screen.queryByText('正在读取订阅状态')).not.toBeInTheDocument()
    await act(async () => { rejectRefresh(new Error('network unavailable')) })
    expect(screen.getByText('自动同步已开启')).toBeInTheDocument()
    expect(screen.queryByText('暂时无法确认登录状态')).not.toBeInTheDocument()
    let navigation!: Promise<void>
    await act(async () => { navigation = router.navigate('/View/MiXeD-token') })
    expect(api.getViewData).toHaveBeenCalledWith('MiXeD-token', expect.objectContaining({ aborted: false }))
    expect(screen.getByText('正在打开页面…')).toHaveAttribute('role', 'status')
    expect(screen.getByRole('heading', { level: 1, name: '课表日历' })).toBeInTheDocument()
    expect(screen.getByText('自动同步已开启')).not.toBeVisible()
    await act(async () => { resolveModule(); await navigation })
    expect(router.state.location.pathname).toBe('/View/MiXeD-token')
    expect(api.getViewData).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { level: 1, name: '课表日历' })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent('正在加载课表')
    await act(() => router.navigate(-1))
    await expectLoadedDashboard()
  })
})
