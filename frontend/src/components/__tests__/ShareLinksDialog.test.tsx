import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithApp, mockSubscription } from '@/test-utils'
import type { CalendarLink, Subscription } from '@/types/api'

const { mockApi, mockToast } = vi.hoisted(() => {
  const mockToast = { error: vi.fn(), success: vi.fn(), info: vi.fn() }
  const mockApi = {
    createLink: vi.fn(),
    patchLink: vi.fn(),
    deleteLink: vi.fn(),
    rotateLink: vi.fn(),
  }
  return { mockApi, mockToast }
})

vi.mock('@/api', () => ({ default: mockApi, redirect: { fn: vi.fn() } }))
vi.mock('@cqu-moe/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: mockToast,
}))

const { default: ShareLinksDialog } = await import('@/components/ShareLinksDialog')

function makeDefaultLink(overrides: Partial<CalendarLink> = {}): CalendarLink {
  return {
    id: 'link-default',
    token: 'default-token',
    label: null,
    formats: ['ics', 'origin_json', 'data_json', 'csv', 'web'],
    is_default: true,
    ...overrides,
  }
}

function makeShareLink(overrides: Partial<CalendarLink> = {}): CalendarLink {
  return {
    id: 'link-share',
    token: 'share-token',
    label: '同学链接',
    formats: ['ics', 'web'],
    is_default: false,
    ...overrides,
  }
}

function mountDialog(links: CalendarLink[] = [makeDefaultLink()]) {
  const sub: Subscription = mockSubscription({ links })
  const onChanged = vi.fn()
  renderWithApp(
    <ShareLinksDialog
      open
      subscription={sub}
      shareLinkCount={links.filter((l) => !l.is_default).length}
      atShareLimit={false}
      onOpenChange={() => {}}
      onChanged={onChanged}
    />,
  )
  return { sub, onChanged }
}

describe('ShareLinksDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders title, subscription name and default link', async () => {
    mountDialog()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('管理共享链接')).toBeInTheDocument()
    expect(within(dialog).getByText(/我的课表/)).toBeInTheDocument()
    expect(within(dialog).getByText('默认链接')).toBeInTheDocument()
    expect(within(dialog).queryByText('默认')).not.toBeInTheDocument()
    expect(within(dialog).getByText('共享链接 0 / 无限')).toBeInTheDocument()
  })

  it('copies the ICS URL for an available format', async () => {
    mountDialog([makeDefaultLink({ formats: ['ics', 'web'] })])
    const button = await screen.findByRole('button', { name: '复制 日历订阅 (ICS)' })
    await userEvent.click(button)
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'https://schedule.cqu.moe/api/v2/calendar/default-token/calendar.ics',
    )
  })

  it('offers the selected format after copy denial and returns to the same row', async () => {
    mountDialog([makeDefaultLink(), makeShareLink()])
    const row = (await screen.findByText('同学链接')).closest('tr')!
    const copy = within(row).getByRole('button', { name: '复制 日历网页查看' })
    expect(copy).toHaveAccessibleDescription('同学链接')
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'))
    await userEvent.click(copy)
    const input = await screen.findByRole('textbox', { name: '课表链接' })
    expect(input).toHaveValue('https://schedule.cqu.moe/view/share-token')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(copy).toHaveFocus())
    expect(input).not.toBeInTheDocument()
  })

  it.each(['success', 'failure'])('ignores an older copy failure after a newer %s', async outcome => {
    mountDialog([makeDefaultLink(), makeShareLink({ formats: ['web'] })])
    let rejectFirst!: (reason: Error) => void
    const write = vi.mocked(navigator.clipboard.writeText)
    write.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject }))
    if (outcome === 'failure') write.mockRejectedValueOnce(new Error('denied'))
    else write.mockResolvedValueOnce(undefined)
    const [personal, shared] = await screen.findAllByRole('button', { name: '复制 日历网页查看' })
    await userEvent.click(personal)
    await userEvent.click(shared)
    expect(write).toHaveBeenCalledTimes(2)
    const field = () => screen.queryByRole('textbox', { name: '课表链接' })
    if (outcome === 'failure') expect(field()).toHaveValue('https://schedule.cqu.moe/view/share-token')
    await act(async () => rejectFirst(new Error('late denial')))
    if (outcome === 'failure') expect(field()).toHaveValue('https://schedule.cqu.moe/view/share-token')
    else expect(field()).not.toBeInTheDocument()
  })

  it('discards a pending fallback when switching the subscription in the same dialog', async () => {
    let deny!: () => void
    vi.mocked(navigator.clipboard.writeText).mockImplementationOnce(() => new Promise((_, reject) => {
      deny = () => reject(new Error('late denial'))
    }))
    const dialog = (id: string) => <ShareLinksDialog open
      subscription={mockSubscription({ id, links: [makeDefaultLink({ token: id })] })}
      shareLinkCount={0} atShareLimit={false} onOpenChange={vi.fn()} onChanged={vi.fn()} />
    const view = renderWithApp(dialog('first'))
    await userEvent.click(await screen.findByRole('button', { name: '复制 日历网页查看' }))
    view.rerender(dialog('second'))
    await act(async () => deny())
    expect(screen.queryByRole('dialog', { name: '手动复制链接' })).not.toBeInTheDocument()
  })

  it('returns focus to the form opener when Escape closes only the nested dialog', async () => {
    mountDialog()
    const opener = await screen.findByRole('button', { name: '新建共享链接' })
    await userEvent.click(opener)
    const form = await screen.findByRole('dialog', { name: '新建共享链接' })
    await userEvent.click(within(form).getByLabelText('标签（可选，最多 100 字符）'))
    await userEvent.keyboard('{Escape}')

    await waitFor(() => expect(form).not.toBeInTheDocument())
    expect(screen.getByRole('dialog', { name: '管理共享链接' })).toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it.each(['click', 'Enter'])('creates a share link with label and selected formats via %s', async (submit) => {
    const { onChanged } = mountDialog()
    mockApi.createLink.mockResolvedValue({
      id: 'link-new',
      token: 'new-token',
      label: '同学链接',
      formats: ['ics'],
      is_default: false,
    })
    await userEvent.click(await screen.findByRole('button', { name: '新建共享链接' }))

    const form = await screen.findByRole('dialog', { name: '新建共享链接' })
    await userEvent.type(
      within(form).getByLabelText('标签（可选，最多 100 字符）'),
      '同学链接',
    )
    await userEvent.click(within(form).getByRole('button', { name: '日历网页查看' }))
    if (submit === 'click') await userEvent.click(within(form).getByRole('button', { name: '创建' }))
    else {
      await userEvent.click(within(form).getByLabelText('标签（可选，最多 100 字符）'))
      await userEvent.keyboard('{Enter}')
    }

    await waitFor(() => {
      expect(mockApi.createLink).toHaveBeenCalledWith('sub-1', {
        label: '同学链接',
        formats: ['ics'],
      })
      expect(mockToast.success).toHaveBeenCalledWith('共享链接已创建')
    })
    expect(mockApi.createLink).toHaveBeenCalledOnce()
    expect(onChanged).toHaveBeenCalled()
    expect(await screen.findByText('同学链接')).toBeInTheDocument()
  })

  it('rotates a link after confirmation and reports the new token', async () => {
    mockApi.rotateLink.mockResolvedValue({ token: 'rotated-token' })
    const { onChanged, sub } = mountDialog([makeDefaultLink(), makeShareLink()])

    const shareRow = (await screen.findByText('同学链接')).closest('tr') as HTMLElement
    await userEvent.click(within(shareRow).getByRole('button', { name: '更换链接' }))

    const confirm = await screen.findByRole('dialog', { name: '确认更换链接' })
    expect(confirm).toHaveAccessibleDescription(/更换「同学链接」后，旧链接立即失效/)
    await userEvent.click(within(confirm).getByRole('button', { name: '更换链接' }))

    await waitFor(() => {
      expect(mockApi.rotateLink).toHaveBeenCalledWith(sub.id, 'link-share')
      expect(mockToast.success).toHaveBeenCalledWith('链接已更换，请复制新链接')
    })
    expect(onChanged).toHaveBeenCalled()
  })

  it('names the link in delete confirmation and allows cancellation', async () => {
    mountDialog([makeDefaultLink(), makeShareLink()])
    const row = (await screen.findByText('同学链接')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: '删除' }))
    const confirm = await screen.findByRole('dialog', { name: '确认删除共享链接' })
    expect(confirm).toHaveAccessibleDescription(/「同学链接」将立即失效/)
    await userEvent.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(mockApi.deleteLink).not.toHaveBeenCalled()
  })

  it('keeps one submission in flight and lets Enter retry after failure', async () => {
    let rejectRequest!: (error: Error) => void
    mockApi.createLink.mockImplementationOnce(() => new Promise((_, reject) => { rejectRequest = reject }))
    mountDialog()
    await userEvent.click(await screen.findByRole('button', { name: '新建共享链接' }))
    const dialog = await screen.findByRole('dialog', { name: '新建共享链接' })
    const input = within(dialog).getByLabelText('标签（可选，最多 100 字符）')
    await userEvent.type(input, '同学{Enter}')
    expect(mockApi.createLink).toHaveBeenCalledOnce()
    await userEvent.keyboard('{Enter}')
    fireEvent.submit(within(dialog).getByRole('form', { name: '新建共享链接' }))
    expect(mockApi.createLink).toHaveBeenCalledOnce()
    await act(async () => rejectRequest(new Error('offline')))
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
    expect(input).toHaveValue('同学')
    mockApi.createLink.mockResolvedValueOnce(makeShareLink({ label: '同学' }))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(mockApi.createLink).toHaveBeenCalledTimes(2)
  })

  it('saves an edited share link with Enter', async () => {
    mockApi.patchLink.mockResolvedValueOnce(makeShareLink({ label: '新标签' }))
    mountDialog([makeDefaultLink(), makeShareLink()])
    const row = (await screen.findByText('同学链接')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: '修改' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑共享链接' })
    const input = within(dialog).getByLabelText('标签（可选，最多 100 字符）')
    await userEvent.clear(input)
    await userEvent.type(input, '新标签{Enter}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(mockApi.patchLink).toHaveBeenCalledExactlyOnceWith('sub-1', 'link-share', {
      label: '新标签', formats: ['ics', 'web'],
    })
  })

  it('maps QUOTA_EXCEEDED to an inline form error', async () => {
    mockApi.createLink.mockRejectedValue({
      response: { data: { detail: { error: { code: 'QUOTA_EXCEEDED' } } } },
    })
    mountDialog()
    await userEvent.click(await screen.findByRole('button', { name: '新建共享链接' }))
    const form = await screen.findByRole('dialog', { name: '新建共享链接' })
    await userEvent.click(within(form).getByRole('button', { name: '创建' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('共享链接数量已达上限')
    expect(mockToast.success).not.toHaveBeenCalled()
  })
})

it('shows inactive links and prevents copying every advertised format', async () => {
  mountDialog([makeDefaultLink({ is_active: false }), makeShareLink({ is_active: false })]);
  const dialog = await screen.findByRole('dialog');
  for (const button of within(dialog).getAllByRole('button', { name: /^复制 / })) {
    expect(button).toBeDisabled();
    await userEvent.click(button);
  }
  expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  expect(within(dialog).getAllByText('已停用')).toHaveLength(2);
});
