import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import api from '@/api'
import { deriveSubscriptionQuota, useSubscriptions } from '@/hooks/useSubscriptions'
import { AppContext } from '@/providers/app'
import { defaultMockSession } from '@/test-utils'
import { mockSubscription } from '@/test-utils'

vi.mock('@/api', () => ({
  default: {
    getSubscriptions: vi.fn(),
  },
}))

const mockApi = vi.mocked(api, true)

function wrapper({ children }: { children: ReactNode }) {
  return <AppContext.Provider value={defaultMockSession}>{children}</AppContext.Provider>
}

describe('useSubscriptions', () => {
  beforeEach(() => {
    mockApi.getSubscriptions.mockReset()
  })

  it('counts only new external subscriptions toward creation quota', async () => {
    const legacy = Array.from({ length: 6 }, (_, index) => mockSubscription({ id: `old-${index}`, source_type: 'admin_class', is_personal: false }))
    mockApi.getSubscriptions.mockResolvedValueOnce({ subscriptions: [...legacy, mockSubscription()], count: 7 })
    const quotaWrapper = ({ children }: { children: ReactNode }) => <AppContext.Provider value={{ ...defaultMockSession, quota: key => key === 'sub_limit' ? 1 : null }}>{children}</AppContext.Provider>
    const { result } = renderHook(() => useSubscriptions(), { wrapper: quotaWrapper })
    await act(() => result.current.load())
    expect(result.current.atLimit).toBe(false)
    mockApi.getSubscriptions.mockResolvedValueOnce({ subscriptions: legacy.map(s => ({ ...s, source_version: 1 })), count: 6 })
    await act(() => result.current.load())
    expect(result.current.atLimit).toBe(true)
  })

  it('loads subscriptions and optional personal_setup metadata', async () => {
    const personalSetup = {
      status: 'created' as const,
      subscription_ids: ['a', 'b', 'c'],
      run_id: 'run-1',
      dispatch_status: 'sent' as const,
    }
    mockApi.getSubscriptions.mockResolvedValueOnce({
      subscriptions: [mockSubscription()],
      count: 1,
      personal_setup: personalSetup,
    })
    const { result } = renderHook(() => useSubscriptions(), { wrapper })
    await act(() => result.current.load(true))
    expect(mockApi.getSubscriptions).toHaveBeenCalledWith(true)
    expect(result.current.subscriptions).toHaveLength(1)
    expect(result.current.personalSetup).toEqual(personalSetup)
  })

  it('treats a missing personal_setup field as null', async () => {
    mockApi.getSubscriptions.mockResolvedValueOnce({ subscriptions: [], count: 0 })
    const { result } = renderHook(() => useSubscriptions(), { wrapper })
    await act(() => result.current.load())
    expect(result.current.personalSetup).toBeNull()
  })

  it('keeps the external manual remaining value owned by the subscription list', async () => {
    mockApi.getSubscriptions.mockResolvedValueOnce({
      subscriptions: [mockSubscription()],
      count: 1,
      manual_remaining: 2,
    })
    const { result } = renderHook(() => useSubscriptions(), { wrapper })
    await act(() => result.current.load())
    expect(result.current.manualRemaining).toBe(2)

    mockApi.getSubscriptions.mockResolvedValueOnce({
      subscriptions: [mockSubscription()],
      count: 1,
      manual_remaining: null,
    })
    await act(() => result.current.load())
    expect(result.current.manualRemaining).toBeNull()

    act(() => result.current.reset())
    expect(result.current.manualRemaining).toBeUndefined()
  })

  it('derives share link usage and limits from session quotas', async () => {
    const sub = (id: string, shareLinks: number) =>
      mockSubscription({
        id,
        links: Array.from({ length: shareLinks }, (_, i) => ({
          id: id + '-l' + i,
          token: 'tok' + i,
          label: null,
          formats: ['ics' as const],
          is_default: i === 0,
        })),
      })
    mockApi.getSubscriptions.mockResolvedValueOnce({
      // sub a: 1 default + 2 share; sub b: 1 default + 0 share = 2 share links
      subscriptions: [sub('a', 3), sub('b', 1)],
      count: 2,
    })
    const { result } = renderHook(() => useSubscriptions(), { wrapper })
    await act(() => result.current.load())
    expect(result.current.shareLinkCount).toBe(2)
    expect(result.current.count).toBe(2)
  })

  it('invalidates pending list data and quotas when setup resets the list', async () => {
    let complete!: () => void
    mockApi.getSubscriptions.mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve({ subscriptions: [mockSubscription()], count: 1, manual_remaining: 3 })
    }))
    const { result } = renderHook(() => useSubscriptions(), { wrapper })
    act(() => { void result.current.load() })
    act(() => result.current.reset())
    await act(async () => complete())
    expect(result.current).toMatchObject({ status: 'idle', loaded: false, subscriptions: [], manualRemaining: undefined })
  })

  it('reset clears subscriptions and personal setup', async () => {
    mockApi.getSubscriptions.mockResolvedValueOnce({
      subscriptions: [mockSubscription()],
      count: 1,
    })
    const { result } = renderHook(() => useSubscriptions(), { wrapper })
    await act(() => result.current.load())
    act(() => result.current.reset())
    expect(result.current.subscriptions).toHaveLength(0)
    expect(result.current.personalSetup).toBeNull()
  })

  it('derives creation and share quotas from the same rule for every consumer', () => {
    const links = (count: number) => Array.from({ length: count }, (_, index) => ({
      id: `link-${index}`,
      token: `token-${index}`,
      label: null,
      formats: ['ics' as const],
      is_default: index === 0,
    }))
    const subscriptions = [
      mockSubscription({ id: 'personal', source_version: 0, links: links(2) }),
      mockSubscription({ id: 'legacy', source_version: 0, is_personal: false, links: links(1) }),
      mockSubscription({ id: 'external', source_version: 1, is_personal: false, links: links(4) }),
    ]

    const unlimited = deriveSubscriptionQuota(subscriptions, () => null)
    expect(unlimited).toEqual({
      creationCount: 1,
      shareLinkCount: 4,
      atLimit: false,
      atShareLimit: false,
    })

    const reached = deriveSubscriptionQuota(
      subscriptions,
      key => key === 'sub_limit' ? 1 : 4,
    )
    expect(reached.atLimit).toBe(true)
    expect(reached.atShareLimit).toBe(true)
  })
})
