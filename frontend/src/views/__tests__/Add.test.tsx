import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Add from '@/views/Add'
import { AppProvider } from '@/providers/app'
import { MemoryRouter, useLocation } from 'react-router'
import { mockMeResponse, mockSubscription, renderWithApp } from '@/test-utils'
import type { DefaultSubscriptionsResponse } from '@/types/api'

const { mockApi, mockRedirect, mockToast } = vi.hoisted(() => ({
  mockApi: {
    getMe: vi.fn(),
    getConfig: vi.fn(),
    getSubscriptions: vi.fn(),
    ensureDefaultSubscriptions: vi.fn(),
    createSubscription: vi.fn(),
    reselectTeachingClass: vi.fn(),
    deleteSubscription: vi.fn(),
    refreshSubscription: vi.fn(),
    searchExternal: vi.fn(),
    searchTeachingClasses: vi.fn(),
    getDepartments: vi.fn(),
    getViewData: vi.fn(),
  },
  mockRedirect: { fn: vi.fn() },
  mockToast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/api', () => ({ default: mockApi, redirect: mockRedirect }))
// sonner 不是本项目直接依赖，无法直接 mock；对 @cqu-moe/ui 做部分 mock 只替换 toast。
vi.mock('@cqu-moe/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: mockToast,
}))

function ReselectionLocation() {
  const location = useLocation()
  return location.pathname === '/dashboard' ? <p role="status">重新同步 {location.state?.reselection?.id} {location.state?.reselection?.runId}</p> : null
}

describe('Add view (React)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [], count: 0 })
    mockApi.getDepartments.mockResolvedValue({ departments: [] })
  })

  it('submits a search with Enter from the input without repeating the debounce request', async () => {
    mockApi.searchExternal.mockResolvedValue({ session: { id: 'term', name: '当前学期' }, selection_token: 'receipt',
      results: [{ id: 'teacher', name: '测试教师' }] })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByRole('searchbox', { name: '搜索教师' })
    await user.type(input, '测试{Enter}')
    expect(mockApi.searchExternal).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('测试教师')).toBeInTheDocument()
    expect(input).toHaveFocus()
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(mockApi.searchExternal).toHaveBeenCalledTimes(1)
    expect(mockApi.searchExternal).toHaveBeenCalledWith(
      expect.objectContaining({ source_type: 'instructor', keyword: '测试' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    const selectedTab = screen.getByRole('tab', { name: '教师' })
    expect(screen.getByRole('tabpanel', { name: '教师' })).toHaveAttribute('id', selectedTab.getAttribute('aria-controls'))
  })

  it('keeps prior results through debounce, failed refresh and retry without accepting an old receipt', async () => {
    let rejectRefresh!: (error: unknown) => void
    let resolveRetry!: (result: unknown) => void
    mockApi.searchExternal
      .mockResolvedValueOnce({ session: { id: 'term', name: '当前学期' }, selection_token: 'old-receipt',
        results: [{ id: 'old', name: '原教师结果' }] })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRefresh = reject }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve }))
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByRole('searchbox', { name: '搜索教师' })
    await user.type(input, '教师{Enter}')
    expect(await screen.findByRole('button', { name: '订阅原教师结果' })).toBeEnabled()
    await user.type(input, '甲')
    expect(screen.getByText('原教师结果')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '订阅原教师结果' })).toBeDisabled()
    expect(screen.queryByText('未找到结果')).not.toBeInTheDocument()
    await waitFor(() => expect(mockApi.searchExternal).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('list', { name: '搜索结果' })).toHaveAttribute('aria-busy', 'true')
    await act(async () => rejectRefresh(new Error('刷新失败')))
    expect(await screen.findByRole('button', { name: '重试搜索' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '订阅原教师结果' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '订阅原教师结果' })).toHaveAttribute('aria-describedby', 'external-search-error')
    expect(screen.queryByText('未找到结果')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试搜索' }))
    expect(screen.getByText('原教师结果')).toBeInTheDocument()
    await act(async () => resolveRetry({ session: { id: 'new-term', name: '新学期' }, selection_token: 'new-receipt',
      results: [{ id: 'new', name: '新教师结果' }] }))
    mockApi.createSubscription.mockResolvedValueOnce({ id: 'new-sub' })
    await user.click(await screen.findByRole('button', { name: '订阅新教师结果' }))
    expect(mockApi.createSubscription).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'new', selectionToken: 'new-receipt', sessionId: 'new-term' }))
  })

  it('does not flash an empty state during debounce or accept late results from a replaced query', async () => {
    let resolveOlder!: (result: unknown) => void
    let resolveNewer!: (result: unknown) => void
    mockApi.searchExternal.mockResolvedValueOnce({ results: [] })
      .mockImplementationOnce(() => new Promise(resolve => { resolveOlder = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveNewer = resolve }))
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByRole('searchbox', { name: '搜索教师' })
    await user.type(input, '教师{Enter}')
    expect(await screen.findByText('未找到结果')).toBeInTheDocument()
    await user.type(input, '甲')
    expect(screen.queryByText('未找到结果')).not.toBeInTheDocument()
    expect(screen.getByText('搜索中…')).toBeInTheDocument()
    await waitFor(() => expect(resolveOlder).toBeDefined())
    await user.type(input, '乙')
    await waitFor(() => expect(resolveNewer).toBeDefined())
    await act(async () => resolveNewer({ session: { id: 'new-term', name: '新学期' }, selection_token: 'new-receipt',
      results: [{ id: 'new', name: '当前教师结果' }] }))
    const currentAction = await screen.findByRole('button', { name: '订阅当前教师结果' })
    await act(async () => resolveOlder({ session: { id: 'old-term', name: '旧学期' }, selection_token: 'old-receipt',
      results: [{ id: 'old', name: '过期教师结果' }] }))
    expect(currentAction).toBeEnabled()
    expect(screen.queryByText('过期教师结果')).not.toBeInTheDocument()
    expect(screen.queryByText('当前学期：旧学期')).not.toBeInTheDocument()
  })

  it('locks competing actions during submission and keeps the form through list refresh failure and retry', async () => {
    mockApi.searchExternal.mockResolvedValue({ session: { id: 'term', name: '当前学期' }, selection_token: 'receipt',
      results: [{ id: 'a', name: '教师甲' }, { id: 'b', name: '教师乙' }] })
    let resolveCreate!: (result: unknown) => void
    let rejectList!: (error: unknown) => void
    let resolveList!: (result: unknown) => void
    mockApi.createSubscription.mockImplementationOnce(() => new Promise(resolve => { resolveCreate = resolve }))
    mockApi.getSubscriptions
      .mockResolvedValueOnce({ subscriptions: [], count: 0 })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectList = reject }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveList = resolve }))
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByRole('searchbox', { name: '搜索教师' })
    await user.type(input, '教师{Enter}')
    await user.click(await screen.findByRole('button', { name: '订阅教师甲' }))
    expect(screen.getByRole('button', { name: '订阅教师乙' })).toBeDisabled()
    expect(screen.getByRole('tab', { name: '课程' })).toBeDisabled()
    expect(input).toBeDisabled()
    await act(async () => resolveCreate({ id: 'created' }))
    expect(screen.getByRole('searchbox', { name: '搜索教师' })).toBe(input)
    expect(screen.getByText('教师乙')).toBeInTheDocument()
    await act(async () => rejectList(new Error('list offline')))
    expect(await screen.findByText('订阅状态加载失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '订阅教师乙' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '重试加载订阅状态' }))
    expect(screen.getByRole('searchbox', { name: '搜索教师' })).toHaveValue('教师')
    await act(async () => resolveList({ subscriptions: [mockSubscription({ source_type: 'instructor', source_id: 'a', source_version: 1, is_personal: false })], count: 1 }))
    expect(await screen.findByRole('button', { name: '已订阅教师甲' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '订阅教师乙' })).toBeEnabled()
    expect(mockApi.createSubscription).toHaveBeenCalledTimes(1)
  })

  it('keeps the current external submission focusable through loading and failure', async () => {
    mockApi.searchExternal.mockResolvedValueOnce({ session: { id: 'term', name: '当前学期' }, selection_token: 'receipt',
      results: [{ id: 'teacher', name: '教师甲' }] })
    let rejectCreate!: (error: unknown) => void
    mockApi.createSubscription.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCreate = reject }))
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.type(await screen.findByRole('searchbox', { name: '搜索教师' }), '教师{Enter}')
    const current = await screen.findByRole('button', { name: '订阅教师甲' })
    current.focus()
    await user.keyboard('{Enter}')
    expect(current).toHaveAttribute('aria-busy', 'true')
    expect(current).not.toBeDisabled()
    expect(current).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(mockApi.createSubscription).toHaveBeenCalledTimes(1)
    await act(async () => rejectCreate(new Error('offline')))
    await waitFor(() => expect(current).toHaveAttribute('aria-busy', 'false'))
    expect(current).toHaveFocus()
    expect(current).toBeEnabled()
  })

  it.each([
    ['feature disabled', { response: { data: { detail: { error: { code: 'FEATURE_NOT_ENABLED' } } } } }],
    ['uncoded 403', { response: { status: 403, data: { detail: 'Forbidden' } } }],
    ['target forbidden', { response: { data: { detail: { error: { code: 'EXTERNAL_TARGET_FORBIDDEN' } } } } }],
    ['unauthorized', { response: { status: 401, data: {} } }],
  ])('hides protected prior results after access is revoked: %s', async (_name, denial) => {
    mockApi.searchExternal
      .mockResolvedValueOnce({ session: { id: 'term', name: '当前学期' }, selection_token: 'old-receipt',
        results: [{ id: 'teacher', name: '受保护教师结果' }] })
      .mockRejectedValueOnce(denial)
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.type(await screen.findByRole('searchbox', { name: '搜索教师' }), '教师{Enter}')
    expect(await screen.findByRole('button', { name: '订阅受保护教师结果' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '搜索' }))
    await waitFor(() => expect(screen.queryByText('受保护教师结果')).not.toBeInTheDocument())
    expect(screen.getByText(/无权查询.*联系管理员.*重新登录/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试搜索' })).toBeEnabled()
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
  })

  it('retries department loading without replacing a newer search receipt session', async () => {
    let resolveDepartments!: (result: unknown) => void
    let schoolLookup: (() => void) | undefined
    mockApi.getDepartments
      .mockRejectedValueOnce(new Error('department offline'))
      .mockImplementationOnce((options) => {
        schoolLookup = options.onSchoolLookup
        return new Promise(resolve => { resolveDepartments = resolve })
      })
    mockApi.searchExternal.mockResolvedValueOnce({ session: { id: 'search-term', name: '查询学期' }, selection_token: 'receipt',
      results: [{ id: 'class', name: '电气一班' }] })
    mockApi.createSubscription.mockResolvedValueOnce({ id: 'new' })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.click(await screen.findByRole('tab', { name: '行政班' }))
    expect(await screen.findByText('院系列表加载失败，可先直接搜索班级。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试' }))
    await act(async () => schoolLookup?.())
    expect(screen.getByText('正在向学校查询，可能需要一点时间。')).toBeInTheDocument()
    await user.type(screen.getByRole('searchbox', { name: '搜索班级' }), '电气{Enter}')
    expect(await screen.findByRole('button', { name: '订阅电气一班' })).toBeEnabled()
    await act(async () => resolveDepartments({ departments: [{ id: 'dept', name: '电气学院' }], session: { id: 'directory-term', name: '目录学期' } }))
    expect(screen.queryByText('正在向学校查询，可能需要一点时间。')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '订阅电气一班' }))
    expect(mockApi.createSubscription).toHaveBeenCalledWith(expect.objectContaining({ selectionToken: 'receipt', sessionId: 'search-term' }))
  })

  it('uses server availability and shows the current term and truncated results', async () => {
    mockApi.searchExternal.mockResolvedValue({
      session: { id: 'term-26', name: '2026秋' }, truncated: true,
      results: [{ id: 'class-1', name: '电气测试班', extra: '2026级' }],
    })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'], session: {
      externalAvailability: { search_types: ['admin_class'], create_types: [] },
    } })
    await user.type(await screen.findByRole('searchbox', { name: '搜索班级' }), '电气')
    expect(await screen.findByText('当前学期：2026秋')).toBeInTheDocument()
    expect(screen.getByText('结果可能不完整，请缩小搜索范围。')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: '教师' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '订阅电气测试班' })).toBeDisabled()
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
  })

  it('selects a course before selecting and subscribing to its teaching class', async () => {
    mockApi.searchExternal.mockResolvedValue({ stage: 'courses', session: { id: 'current', name: '当前学期' }, selection_token: 'catalog-token', truncated: false,
      results: [{ id: 'catalog-1', name: '大学物理', extra: 'PHYS1001' }] })
    mockApi.searchTeachingClasses.mockResolvedValue({ stage: 'classes', course: { id: 'catalog-1', name: '大学物理' }, session: { id: 'current', name: '当前学期' }, selection_token: 'class-token', truncated: false,
      results: [{ id: 'class-1', name: '大学物理 01班', extra: '教师甲' }, { id: 'class-2', name: '大学物理 02班', extra: '教师乙' }] })
    mockApi.createSubscription.mockResolvedValue({ id: 'new-course' })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'], session: {
      externalAvailability: { search_types: ['course'], create_types: ['course'] },
    } })
    await user.type(await screen.findByRole('searchbox', { name: '搜索课程' }), '物理')
    const select = await screen.findByRole('button', { name: '选择课程大学物理' })
    select.focus(); await user.keyboard('{Enter}')
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
    expect(mockApi.searchTeachingClasses).toHaveBeenCalledWith(
      'catalog-1',
      'catalog-token',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: '订阅大学物理 01班' })).toHaveFocus())
    await user.click(await screen.findByRole('button', { name: '订阅大学物理 02班' }))
    expect(mockApi.createSubscription).toHaveBeenCalledWith({ sourceType: 'course', sourceId: 'class-2', sourceName: '大学物理 02班', selectionToken: 'class-token', sessionId: 'current' })
    await user.click(screen.getByRole('button', { name: '重新选择课程' }))
    expect(screen.queryByRole('button', { name: '订阅大学物理 02班' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索课程' })).toHaveFocus())
  })

  it('retains keyboard focus through teaching-class loading, failure, retry and success', async () => {
    mockApi.searchExternal.mockResolvedValue({ session: { id: 'term', name: '当前学期' }, selection_token: 'catalog',
      results: [{ id: 'course', name: '大学物理' }] })
    let rejectLookup!: (error: unknown) => void
    let resolveRetry!: (result: unknown) => void
    mockApi.searchTeachingClasses
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectLookup = reject }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve }))
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'], session: {
      externalAvailability: { search_types: ['course'], create_types: ['course'] },
    } })
    await user.type(await screen.findByRole('searchbox', { name: '搜索课程' }), '物理')
    const course = await screen.findByRole('button', { name: '选择课程大学物理' })
    course.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('大学物理 · 选择教学班')).toHaveFocus()
    expect(screen.queryByRole('button', { name: '选择课程大学物理' })).not.toBeInTheDocument()
    await act(async () => rejectLookup(new Error('offline')))
    const retry = await screen.findByRole('button', { name: '重试搜索' })
    expect(retry).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('大学物理 · 选择教学班')).toHaveFocus()
    await act(async () => resolveRetry({ session: { id: 'term', name: '当前学期' }, selection_token: 'receipt',
      results: [{ id: 'class', name: '物理01班' }] }))
    expect(await screen.findByRole('button', { name: '订阅物理01班' })).toHaveFocus()
    expect(mockApi.searchTeachingClasses).toHaveBeenNthCalledWith(
      2,
      'course',
      'catalog',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
  })

  it('reselects on the original subscription at full quota with external permission only', async () => {
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [mockSubscription({
      id: 'original', source_type: 'course', source_version: 1, is_personal: false,
      external_state: 'expired',
    })], count: 1 })
    mockApi.searchExternal.mockResolvedValue({ selection_token: 'catalog', session: { id: 'term', name: '当前学期' }, results: [{ id: 'course', name: '物理' }] })
    mockApi.searchTeachingClasses.mockResolvedValue({ selection_token: 'receipt', session: { id: 'term', name: '当前学期' }, results: [{ id: 'class', name: '物理01班' }] })
    mockApi.reselectTeachingClass.mockResolvedValue({ status: 'queued', run_id: 'run', reused: false })
    const user = userEvent.setup()
    renderWithApp(<><Add /><ReselectionLocation /></>, { routerEntries: ['/add?reselect=original'], session: {
      can: key => key === 'external', quota: () => 0,
      externalAvailability: { search_types: ['instructor', 'course'], create_types: [] },
    } })
    await user.type(await screen.findByRole('searchbox', { name: '搜索课程' }), '物理')
    expect(screen.queryByText('个人课表')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: '教师' })).not.toBeInTheDocument()
    expect(screen.getByText(/原订阅和全部链接地址保持不变/)).toBeInTheDocument()
    const course = await screen.findByRole('button', { name: '选择课程物理' })
    course.focus(); await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: '重选物理01班' }))
    await waitFor(() => expect(mockApi.reselectTeachingClass).toHaveBeenCalledWith('original', {
      sourceType: 'course', sourceId: 'class', sourceName: '物理01班', selectionToken: 'receipt', sessionId: 'term',
    }))
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
    expect(mockApi.ensureDefaultSubscriptions).not.toHaveBeenCalled()
    expect(await screen.findByText('重新同步 original run')).toBeInTheDocument()
  })

  it.each([
    ['missing', null],
    ['legacy', { source_version: 0 }],
    ['active', { external_state: 'active' as const }],
    ['other owner', { user_id: 'other' }],
    ['pending', { external_state: 'reselecting' as const, sync_status: 'queued' as const }],
    ['wrong type', { source_type: 'instructor' as const }],
  ])('guards %s reselection before exposing search', async (_name, override) => {
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: override === null ? [] : [mockSubscription({
      id: 'original', source_type: 'course', source_version: 1, is_personal: false, external_state: 'expired', ...override,
    })], count: 1 })
    renderWithApp(<Add />, { routerEntries: ['/add?reselect=original'] })
    expect(await screen.findByText(_name === 'pending' ? '教学班正在重新同步' : '无法重选此订阅')).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
    expect(mockApi.reselectTeachingClass).not.toHaveBeenCalled()
  })

  it('keeps the preserved URL notice and receipt selection when the server rejects a retry during cooldown', async () => {
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [mockSubscription({ id: 'original', source_type: 'course', source_version: 1, is_personal: false,
      external_state: 'reselecting', sync_status: 'error', sync_error_message: '采集失败',
    })], count: 1 })
    mockApi.searchExternal.mockResolvedValue({ selection_token: 'catalog', session: { id: 'term', name: '当前学期' }, results: [{ id: 'course', name: '物理' }] })
    mockApi.searchTeachingClasses.mockResolvedValue({ selection_token: 'receipt', session: { id: 'term', name: '当前学期' }, results: [{ id: 'class', name: '物理01班' }] })
    mockApi.reselectTeachingClass.mockRejectedValue({ response: { data: { detail: { error: { code: 'COOLDOWN', message: '请在5分钟后重试' } } } } })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add?reselect=original&setup=1'] })
    await user.type(await screen.findByRole('searchbox', { name: '搜索课程' }), '物理')
    await user.click(await screen.findByRole('button', { name: '选择课程物理' }))
    await user.click(await screen.findByRole('button', { name: '重选物理01班' }))
    expect(await screen.findByText(/所选内容已保留，可重试提交/)).toHaveTextContent('请在5分钟后重试')
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(screen.getByText(/原订阅和全部链接地址保持不变/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重选物理01班' })).toBeInTheDocument()
    expect(mockApi.ensureDefaultSubscriptions).not.toHaveBeenCalled()
  })

  it('summarizes automatic personal subscriptions without offering manual creation', async () => {
    const subscriptions = (['personal_all', 'personal_courses', 'personal_exams'] as const)
      .map(source_type => mockSubscription({ id: source_type, source_type }))
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions, count: 3 })
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    expect(await screen.findByText(/个人课表由系统自动提供/)).toBeInTheDocument()
    expect(screen.queryByText(/我的全部课表|我的课程|我的考试/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /订阅我的/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查看我的订阅' })).toHaveAttribute('href', '/dashboard')
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
    expect(mockApi.ensureDefaultSubscriptions).not.toHaveBeenCalled()
  })

  it.each([
    ['error', '个人课表同步失败'],
    ['queued', '个人课表正在同步'],
    ['running', '个人课表正在同步'],
  ] as const)('shows the actual %s status and a way back to manage the subscription', async (sync_status, message) => {
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [mockSubscription({ sync_status })], count: 1 })
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    expect(await screen.findByText(new RegExp(message))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查看我的订阅' })).toHaveAttribute('href', '/dashboard')
    expect(screen.queryByRole('link', { name: '重新准备课表' })).not.toBeInTheDocument()
  })

  it('shows guidance instead of personal options when sync is unavailable', async () => {
    renderWithApp(<Add />, { routerEntries: ['/add'], session: { can: () => false } })
    expect(await screen.findByText(/个人课表需要日历同步权限/)).toBeInTheDocument()
    expect(screen.queryByText('我的全部课表')).not.toBeInTheDocument()
  })

  it('guides unbound users to binding before offering a search that would be rejected', async () => {
    renderWithApp(
      <Add />,
      {
        routerEntries: ['/add'],
        session: { cquBindStatus: 'unbound', isCquUnbound: true, isCquBound: false },
      },
    )
    const link = await screen.findByRole('link', { name: '绑定重庆大学统一认证账号' })
    expect(screen.getByText(/尚未绑定重庆大学统一认证账号/)).toBeInTheDocument()
    expect(link.getAttribute('href')).toContain('auth.cqu.moe/cqu/bind')
    expect(await screen.findByText(/绑定后可搜索教师、教室等课表/)).toBeVisible()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(mockApi.searchExternal).not.toHaveBeenCalled()
    expect(screen.queryByText('我的全部课表')).not.toBeInTheDocument()
  })

  it('shows cleanup progress without a bind or subscription action while deleting', async () => {
    renderWithApp(<Add />, { routerEntries: ['/add'], session: { cquBindStatus: 'deleting', isCquBound: false, isCquUnbound: true } })
    expect(await screen.findByRole('link', { name: '认证中心查看解绑进度' })).toHaveAttribute('href', 'https://auth.cqu.moe/settings/cqu')
    expect(screen.queryByRole('link', { name: '绑定重庆大学统一认证账号' })).not.toBeInTheDocument()
    expect(screen.queryByText('我的全部课表')).not.toBeInTheDocument()
  })

  it('uses default setup to retry a missing personal schedule, with a recovery path during maintenance', async () => {
    const user = userEvent.setup()
    mockApi.ensureDefaultSubscriptions.mockRejectedValueOnce({
      response: { data: { detail: { error: { code: 'PERSONAL_SUBSCRIPTION_MIGRATING', message: '个人课表正在维护，请稍后重试' } } } },
    }).mockResolvedValueOnce({ status: 'existing', subscription_ids: [], run_id: null, dispatch_status: 'none' })
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const retry = await screen.findByRole('link', { name: '重新准备课表' })
    expect(retry).toHaveAttribute('href', '/add?setup=1')
    await user.click(retry)
    expect(await screen.findByText('个人课表正在维护，请稍后重试')).toBeInTheDocument()
    expect(await screen.findByRole('searchbox', { name: '搜索教师' })).toBeEnabled()
    expect(screen.queryByText(/个人课表由系统自动提供/)).not.toBeInTheDocument()
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [mockSubscription()], count: 1 })
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText(/个人课表由系统自动提供/)).toBeInTheDocument()
    expect(mockApi.ensureDefaultSubscriptions).toHaveBeenCalledTimes(2)
    expect(mockApi.createSubscription).not.toHaveBeenCalled()
  })

  it('applies a full quota only to external creation, never to the automatic personal schedule', async () => {
    const user = userEvent.setup()
    mockApi.searchExternal.mockResolvedValue({ session: { id: 'term', name: '当前学期' }, selection_token: 'receipt',
      results: [{ id: 'teacher', name: '教师甲' }] })
    const fiveSubs = Array.from({ length: 5 }, (_, i) =>
      mockSubscription({ id: `sub-${i}`, source_type: 'course', source_version: 1, source_id: `c${i}`, is_personal: false }),
    )
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [...fiveSubs, mockSubscription()], count: 6 })
    renderWithApp(
      <Add />,
      {
        routerEntries: ['/add'],
        session: { quota: (key) => (key === 'sub_limit' ? 5 : null) },
      },
    )
    await user.type(await screen.findByRole('searchbox', { name: '搜索教师' }), '教师{Enter}')
    expect(await screen.findByRole('button', { name: '订阅教师甲' })).toBeDisabled()
    expect(screen.getByText(/外部订阅已满/)).toBeVisible()
    expect(screen.getByRole('button', { name: '订阅教师甲' })).toHaveAccessibleDescription(/外部订阅已满/)
    expect(screen.getByText(/个人课表由系统自动提供/)).toBeVisible()
    expect(screen.queryByText(/已达订阅上限/)).not.toBeInTheDocument()
  })

  it('keeps personal schedules available when external subscriptions are not enabled', async () => {
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [mockSubscription()], count: 1 })
    renderWithApp(<Add />, {
      routerEntries: ['/add'],
      session: { can: flag => flag !== 'external', quota: () => 0 },
    })
    expect(await screen.findByText('当前账号尚未开通外部订阅。')).toBeVisible()
    expect(screen.getByText(/个人课表由系统自动提供/)).toBeVisible()
    expect(screen.queryByText(/外部订阅已满|没有外部订阅额度/)).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('soft-disables the external section by default', async () => {
    renderWithApp(<Add />, { routerEntries: ['/add'], session: {
      externalAvailability: { search_types: [], create_types: [] },
    } })
    expect(
      await screen.findByText('暂时无法搜索教师、教室等课表，请稍后再试。'),
    ).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/输入/)).not.toBeInTheDocument()
    expect(mockApi.searchExternal).not.toHaveBeenCalled()
  })

  it('switches source type tabs and loads departments for admin_class', async () => {
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.click(await screen.findByRole('tab', { name: '行政班' }))
    await waitFor(() => expect(mockApi.getDepartments).toHaveBeenCalled())
    expect(screen.getByPlaceholderText('输入班级名称关键词（可选）')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: '教师' }))
    expect(screen.getByPlaceholderText('输入教师姓名或工号')).toBeInTheDocument()
  })

  it('searches, renders results and creates an external subscription with sourceId', async () => {
    mockApi.searchExternal.mockResolvedValue({
      session: { id: 'term-26', name: '2026秋' }, selection_token: 'selection-1', truncated: false,
      results: [{ id: 'teacher-1', name: '张三', extra: '计算机学院' }],
    })
    mockApi.createSubscription.mockResolvedValue({ id: 'ext-new' })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByPlaceholderText('输入教师姓名或工号')
    await user.type(input, '张三')
    await waitFor(() =>
      expect(mockApi.searchExternal).toHaveBeenCalledWith(
        expect.objectContaining({ source_type: 'instructor', keyword: '张三' }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    )
    expect(await screen.findByText('计算机学院')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '订阅张三' }))
    await waitFor(() =>
      expect(mockApi.createSubscription).toHaveBeenCalledWith({
        sourceType: 'instructor',
        sourceId: 'teacher-1',
        sourceName: '张三',
        selectionToken: 'selection-1',
        sessionId: 'term-26',
      }),
    )
    expect(mockToast.success).toHaveBeenCalledWith('已订阅「张三」')
  })

  it('clears a failed search without starting another lookup and restores input focus', async () => {
    mockApi.searchExternal.mockResolvedValue({ results: [] })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByRole('searchbox', { name: '搜索教师' })
    await user.type(input, '无匹配{Enter}')
    await user.click(await screen.findByRole('button', { name: '清空搜索' }))
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    expect(screen.queryByText('未找到结果')).not.toBeInTheDocument()
    expect(mockApi.searchExternal).toHaveBeenCalledOnce()
  })

  it('does not search for keywords shorter than two characters', async () => {
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByPlaceholderText('输入教师姓名或工号')
    await user.type(input, '张')
    await new Promise((resolve) => setTimeout(resolve, 450))
    expect(mockApi.searchExternal).not.toHaveBeenCalled()
  })

  it('marks already-subscribed external results as subscribed', async () => {
    mockApi.getSubscriptions.mockResolvedValue({
      subscriptions: [
        mockSubscription({ source_type: 'instructor', source_version: 1, source_id: 'teacher-1', is_personal: false }),
      ],
      count: 1,
    })
    mockApi.searchExternal.mockResolvedValue({
      session: { id: 'term-26', name: '2026秋' }, selection_token: 'selection-1', truncated: false,
      results: [{ id: 'teacher-1', name: '张三', extra: '' }],
    })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.type(await screen.findByPlaceholderText('输入教师姓名或工号'), '张三')
    const subscribed = await screen.findByRole('button', { name: '已订阅张三' })
    expect(subscribed).toBeDisabled()
  })

  it('shows an inline error when the search fails', async () => {
    mockApi.searchExternal
      .mockRejectedValueOnce({
      response: { data: { detail: { error: { code: 'UPSTREAM_ERROR', message: '搜索失败' } } } },
      })
      .mockResolvedValueOnce({
        session: { id: 'term-26', name: '2026秋' }, selection_token: 'selection-1', truncated: false,
      results: [{ id: 'teacher-1', name: '张三', extra: '计算机学院' }],
      })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.type(await screen.findByPlaceholderText('输入教师姓名或工号'), '张三')
    expect(await screen.findByText('搜索失败')).toBeInTheDocument()
    expect(screen.queryByText('未找到结果')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试搜索' }))
    expect(await screen.findByText('张三')).toBeInTheDocument()
  })

  it('shows the school fallback status until a replacement or current search finishes', async () => {
    const fallbackMessage = '正在向学校查询，可能需要一点时间。'
    const requests: Array<{
      onSchoolLookup?: () => void
      reject: (error: unknown) => void
      resolve: (result: unknown) => void
    }> = []
    mockApi.searchExternal.mockImplementation(
      (_params, options?: { onSchoolLookup?: () => void }) =>
        new Promise((resolve, reject) => {
          requests.push({ onSchoolLookup: options?.onSchoolLookup, reject, resolve })
        }),
    )
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    const input = await screen.findByPlaceholderText('输入教师姓名或工号')
    await user.type(input, '张三')
    await waitFor(() => expect(requests).toHaveLength(1))

    await act(async () => requests[0].onSchoolLookup?.())
    expect(screen.getByText(fallbackMessage)).toBeInTheDocument()

    await user.type(input, '四')
    expect(screen.queryByText(fallbackMessage)).not.toBeInTheDocument()
    await act(async () => requests[0].reject(new Error('ignored stale request')))
    expect(screen.queryByText(fallbackMessage)).not.toBeInTheDocument()

    await waitFor(() => expect(requests).toHaveLength(2))
    await act(async () => requests[1].onSchoolLookup?.())
    expect(screen.getByText(fallbackMessage)).toBeInTheDocument()
    await act(async () => requests[1].resolve({
      session: { id: 'term-26', name: '2026秋' },
      selection_token: 'selection-1',
      truncated: false,
      results: [{ id: 'teacher-1', name: '张三四', extra: '' }],
    }))
    expect(await screen.findByText('张三四')).toBeInTheDocument()
    expect(screen.queryByText(fallbackMessage)).not.toBeInTheDocument()
  })

  it('discards an in-flight search when the source type changes', async () => {
    let resolveInstructor!: (result: unknown) => void
    mockApi.searchExternal.mockImplementationOnce(
      () => new Promise((resolve) => { resolveInstructor = resolve }),
    )
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.type(await screen.findByPlaceholderText('输入教师姓名或工号'), '张三')
    await waitFor(() => expect(mockApi.searchExternal).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('tab', { name: '教室' }))
    await act(async () => {
      resolveInstructor({ session: { id: 'term-26', name: '2026秋' }, selection_token: 'selection-1', truncated: false,
      results: [{ id: 'teacher-1', name: '旧教师结果', extra: '' }] })
    })
    expect(screen.queryByText('旧教师结果')).not.toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '搜索中…' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('输入教室编号')).toBeInTheDocument()
  })

  it('cancels obsolete lookups across query, type, course, department and unmount transitions', async () => {
    const user = userEvent.setup()
    const scheduledSearch: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void; promise: Promise<unknown> }> = []
    const scheduledTeaching: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void; promise: Promise<unknown> }> = []
    const searchDeferred: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = []
    const teachingDeferred: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = []
    const searchSignals: Array<AbortSignal | undefined> = []
    const teachingSignals: Array<AbortSignal | undefined> = []
    const cancelledError = () => Object.assign(new Error('canceled'), {
      code: 'ERR_CANCELED',
      name: 'CanceledError',
    })
    const nextSearch = () => {
      let resolve!: (value: unknown) => void
      let reject!: (error: unknown) => void
      const promise = new Promise<unknown>((promiseResolve, promiseReject) => {
        resolve = promiseResolve
        reject = promiseReject
      })
      promise.catch(() => {})
      const deferred = { resolve, reject, promise }
      scheduledSearch.push(deferred)
      return deferred
    }
    const nextTeaching = () => {
      let resolve!: (value: unknown) => void
      let reject!: (error: unknown) => void
      const promise = new Promise<unknown>((promiseResolve, promiseReject) => {
        resolve = promiseResolve
        reject = promiseReject
      })
      promise.catch(() => {})
      const deferred = { resolve, reject, promise }
      scheduledTeaching.push(deferred)
      return deferred
    }
    mockApi.searchExternal.mockImplementation((_params, options?: { signal?: AbortSignal }) => {
      searchSignals.push(options?.signal)
      const deferred = scheduledSearch.shift()!
      searchDeferred.push({ resolve: deferred.resolve, reject: deferred.reject })
      return deferred.promise
    })
    mockApi.searchTeachingClasses.mockImplementation((_courseId, _token, options?: { signal?: AbortSignal }) => {
      teachingSignals.push(options?.signal)
      const deferred = scheduledTeaching.shift()!
      teachingDeferred.push({ resolve: deferred.resolve, reject: deferred.reject })
      return deferred.promise
    })
    let departmentSignal: AbortSignal | undefined
    mockApi.getDepartments.mockImplementationOnce((_options?: { signal?: AbortSignal }) => {
      departmentSignal = _options?.signal
      return new Promise<unknown>(() => {})
    })

    const view = renderWithApp(<Add />, { routerEntries: ['/add'] })
    const instructorInput = await screen.findByPlaceholderText('输入教师姓名或工号')
    const firstSearch = nextSearch()
    await user.type(instructorInput, '张三')
    await waitFor(() => expect(searchSignals[0]).toBeDefined())
    await user.type(instructorInput, '四')
    expect(searchSignals[0]!.aborted).toBe(true)

    const replacedSearch = nextSearch()
    await waitFor(() => expect(searchSignals[1]).toBeDefined())
    await user.click(screen.getByRole('tab', { name: '教室' }))
    expect(searchSignals[1]!.aborted).toBe(true)
    await act(async () => {
      firstSearch.reject(cancelledError())
      replacedSearch.reject(cancelledError())
    })
    expect(screen.queryByText('旧教师结果')).not.toBeInTheDocument()
    expect(screen.queryByText('搜索失败')).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: '行政班' }))
    await waitFor(() => expect(departmentSignal).toBeDefined())
    await user.click(screen.getByRole('tab', { name: '教师' }))
    expect(departmentSignal!.aborted).toBe(true)
    expect(mockToast.error).not.toHaveBeenCalled()

    await user.click(screen.getByRole('tab', { name: '课程' }))
    const firstCourseSearch = nextSearch()
    await user.type(await screen.findByPlaceholderText('输入课程名称或代码'), '物理')
    await waitFor(() => expect(searchSignals[2]).toBeDefined())
    await act(async () => {
      firstCourseSearch.resolve({
        session: { id: 'term', name: '当前学期' },
        selection_token: 'catalog-1',
        truncated: false,
        results: [
          { id: 'course-1', name: '旧物理', extra: '' },
          { id: 'course-2', name: '新物理', extra: '' },
        ],
      })
    })
    const firstTeaching = nextTeaching()
    await user.click(screen.getByRole('button', { name: '选择课程旧物理' }))
    await waitFor(() => expect(teachingSignals[0]).toBeDefined())
    await user.click(screen.getByRole('button', { name: '重新选择课程' }))
    expect(teachingSignals[0]!.aborted).toBe(true)
    await act(async () => firstTeaching.reject(cancelledError()))
    expect(screen.queryByText('旧物理01班')).not.toBeInTheDocument()
    expect(screen.queryByText('教学班查询失败，请重试或重新选择课程')).not.toBeInTheDocument()

    const secondCourseSearch = nextSearch()
    await user.type(await screen.findByPlaceholderText('输入课程名称或代码'), '英语')
    await waitFor(() => expect(searchSignals[3]).toBeDefined())
    await act(async () => {
      secondCourseSearch.resolve({
        session: { id: 'term', name: '当前学期' },
        selection_token: 'catalog-2',
        truncated: false,
        results: [{ id: 'course-3', name: '新英语', extra: '' }],
      })
    })
    const replacementTeaching = nextTeaching()
    await user.click(screen.getByRole('button', { name: '选择课程新英语' }))
    await waitFor(() => expect(teachingSignals[1]).toBeDefined())
    view.unmount()
    expect(teachingSignals[1]!.aborted).toBe(true)
    await act(async () => replacementTeaching.reject(cancelledError()))
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('searches a department filter with the newly selected value', async () => {
    mockApi.getDepartments.mockResolvedValue({
      departments: [
        {
          id: 'root',
          name: '全校学院',
          children: [{ id: 'dept-cs', name: '计算机学院' }],
        },
      ],
    })
    mockApi.searchExternal.mockResolvedValue({ results: [] })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    await user.click(await screen.findByRole('tab', { name: '行政班' }))
    const departmentTrigger = (await screen.findByText('请选择学院')).closest('button')
    expect(departmentTrigger).not.toBeNull()
    await user.click(departmentTrigger!)
    await user.click(screen.getByRole('button', { name: '全校学院' }))
    await user.click(screen.getByRole('button', { name: '计算机学院' }))
    await waitFor(() => {
      const lastCall = mockApi.searchExternal.mock.calls.at(-1)?.[0]
      expect(lastCall).toEqual(
        expect.objectContaining({
          source_type: 'admin_class',
          department_id: 'dept-cs',
        }),
      )
    })
    await user.click(screen.getByRole('button', { name: '清除学院筛选' }))
    await waitFor(() => expect(mockApi.searchExternal.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ department_id: undefined }),
    ))
  })

  it('shows the setup error with a working retry after ?setup=1 fails', async () => {
    mockApi.getSubscriptions.mockResolvedValue({
      subscriptions: [mockSubscription()], count: 1,
    })
    mockApi.ensureDefaultSubscriptions
      .mockRejectedValueOnce({
        response: { data: { detail: { error: { code: 'X', message: '准备失败' } } } },
      })
      .mockResolvedValueOnce({
        status: 'existing',
        subscription_ids: [],
        run_id: null,
        dispatch_status: 'none',
      })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add?setup=1'] })
    expect(await screen.findByText('准备失败')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(mockApi.ensureDefaultSubscriptions).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/个人课表由系统自动提供/)).toBeInTheDocument()
  })

  it.each(['success', 'failure'])('ignores a late list %s from before the successful setup retry', async outcome => {
    let finishOld!: () => void
    mockApi.ensureDefaultSubscriptions.mockRejectedValueOnce(new Error('maintenance'))
      .mockResolvedValueOnce({ status: 'existing', subscription_ids: ['sub-1'], run_id: null, dispatch_status: 'none' })
    mockApi.getSubscriptions.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finishOld = () => outcome === 'success'
        ? resolve({ subscriptions: [], count: 0 })
        : reject(new Error('old request'))
    })).mockResolvedValue({ subscriptions: [mockSubscription()], count: 1 })
    renderWithApp(<Add />, { routerEntries: ['/add?setup=1'] })
    await waitFor(() => expect(finishOld).toBeDefined())
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText(/个人课表由系统自动提供/)).toBeVisible()
    await act(async () => finishOld())
    expect(screen.queryByText('订阅状态加载失败')).not.toBeInTheDocument()
    expect(screen.getByText(/个人课表由系统自动提供/)).toBeVisible()
    expect(screen.queryByRole('link', { name: '重新准备课表' })).not.toBeInTheDocument()
  })

  it('uses the confirmed session without issuing a second availability request', async () => {
    const reloadSession = vi.fn()
    renderWithApp(<Add />, { routerEntries: ['/add'], session: {
      reloadSession, externalAvailability: { search_types: ['room'], create_types: [] },
    } })
    expect(await screen.findByRole('searchbox', { name: '搜索教室' })).toBeEnabled()
    expect(screen.getByRole('heading', { name: '搜索课表' })).toBeVisible()
    expect(screen.getByText('可搜索此类课表，暂不能订阅。')).toBeVisible()
    expect(mockApi.getMe).not.toHaveBeenCalled()
    expect(reloadSession).not.toHaveBeenCalled()
  })

  it('loads existing subscriptions and quota after setup stays on Add', async () => {
    let resolveSetup!: (result: DefaultSubscriptionsResponse) => void
    mockApi.ensureDefaultSubscriptions.mockReturnValueOnce(
      new Promise<DefaultSubscriptionsResponse>((resolve) => { resolveSetup = resolve }),
    )
    mockApi.getSubscriptions.mockResolvedValue({
      subscriptions: [mockSubscription()], count: 1,
    })
    renderWithApp(<Add />, {
      routerEntries: ['/add?setup=1'],
      session: { quota: (key) => key === 'sub_limit' ? 1 : null },
    })
    await waitFor(() => expect(mockApi.ensureDefaultSubscriptions).toHaveBeenCalled())
    expect(mockApi.getSubscriptions).not.toHaveBeenCalled()
    await act(async () => resolveSetup({
      status: 'existing', subscription_ids: ['sub-1'], run_id: null, dispatch_status: 'none',
    }))
    expect(await screen.findByText(/个人课表由系统自动提供/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '重新准备课表' })).not.toBeInTheDocument()
    expect(screen.queryByText(/外部订阅已满/)).not.toBeInTheDocument()
  })

  it('recovers with retry when reloadSession rejects', async () => {
    mockApi.getConfig.mockResolvedValue({ public_url: '' })
    mockApi.getMe.mockRejectedValueOnce(new Error('session network'))
      .mockResolvedValueOnce({ ...mockMeResponse(), cquBindStatus: 'active' })
    const user = userEvent.setup()
    render(<AppProvider><MemoryRouter initialEntries={['/add']}><Add /></MemoryRouter></AppProvider>)
    expect(await screen.findByText('暂时无法确认登录状态')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '重新准备课表' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('link', { name: '重新准备课表' })).toBeInTheDocument()
    expect(mockApi.getMe).toHaveBeenCalledTimes(2)
  })

  it('blocks duplicate subscriptions and offers retry when the initial list fails', async () => {
    mockApi.getSubscriptions
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        subscriptions: [mockSubscription({ source_type: 'personal_all' })],
        count: 1,
      })
    const user = userEvent.setup()
    renderWithApp(<Add />, { routerEntries: ['/add'] })
    expect(await screen.findByText('订阅状态加载失败')).toBeInTheDocument()
    expect(screen.getByText(/为避免重复添加/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '重新准备课表' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText(/个人课表由系统自动提供/)).toBeInTheDocument()
  })

  it('pilot UI searches and creates using authenticated availability while public config is closed', async () => {
    mockApi.getConfig.mockResolvedValue({ public_url: '', external: { search_types: [], create_types: [] } })
    mockApi.getMe.mockResolvedValue({ ...mockMeResponse(), cquBindStatus: 'active',
      external: { search_types: ['instructor'], create_types: ['instructor'] } })
    mockApi.getSubscriptions.mockResolvedValue({ subscriptions: [], count: 0 })
    mockApi.searchExternal.mockResolvedValue({ session: { id: 'term', name: '当前学期' }, selection_token: 'fixture-selection', truncated: false,
      results: [{ id: 'fixture-teacher', name: '试点教师', extra: '' }] })
    mockApi.createSubscription.mockResolvedValue({ id: 'fixture-sub' })
    const user = userEvent.setup()
    render(<AppProvider><MemoryRouter initialEntries={['/add']}><Add /></MemoryRouter></AppProvider>)
    await user.type(await screen.findByRole('searchbox', { name: '搜索教师' }), '试点{Enter}')
    expect(mockApi.getMe).toHaveBeenCalledOnce()
    await user.click(await screen.findByRole('button', { name: '订阅试点教师' }))
    expect(mockApi.createSubscription).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'instructor', sourceId: 'fixture-teacher', selectionToken: 'fixture-selection' }))
  });
})
