import type { AppContextValue } from '@/providers/app'
import type { CquBindStatus } from '@/types/api'

export function bindingHint(status: CquBindStatus | undefined): string | null {
  if (status === 'active') return null
  if (status === 'deleting') return '正在解绑'
  if (status === undefined) return '绑定状态未知'
  return '请先绑定账号'
}

type PersonalAccess = 'deleting' | 'locked' | 'unbound' | 'unknown' | 'missing' | 'ready'
type ExternalAccess = 'locked' | 'unavailable' | 'binding' | 'search' | 'create'

function personalAccess(session: AppContextValue, hasPersonal: boolean): PersonalAccess {
  if (session.cquBindStatus === 'deleting') return 'deleting'
  if (!session.can('sync')) return 'locked'
  if (session.isCquUnbound) return 'unbound'
  if (hasPersonal) return 'ready'
  return session.isCquBound ? 'missing' : 'unknown'
}

// The shell knows the account limit, but only a loaded subscription list knows usage.
export function externalAccess(session: AppContextValue, atLimit: boolean): ExternalAccess {
  if (!session.can('external')) return 'locked'
  if (!session.externalAvailability.search_types.length) return 'unavailable'
  if (!session.isCquBound) return 'binding'
  if (atLimit || !session.externalAvailability.create_types.length) return 'search'
  return 'create'
}

export function subscriptionAccess(session: AppContextValue, hasPersonal: boolean, atLimit: boolean) {
  const personal = personalAccess(session, hasPersonal)
  const external = externalAccess(session, atLimit)
  return {
    personal,
    external,
    canSearch: external === 'search' || external === 'create',
    canPrepare: personal === 'missing',
  }
}

export function emptySubscriptionMessage(access: ReturnType<typeof subscriptionAccess>): string {
  if (access.canPrepare) return '个人课表暂未就绪，可重新准备课程和考试。'
  if (access.personal === 'unknown' || access.external === 'binding') return '暂时无法确认统一认证绑定状态。'
  if (access.external === 'create') return '添加订阅后，在这里查看课表或复制日历订阅链接。'
  if (access.canSearch) return '当前可搜索外部课表，暂时无法添加订阅。'
  if (access.external === 'unavailable') return '暂时无法搜索外部课表，请稍后再试。'
  return '请联系管理员开通日历同步权限或外部订阅。'
}
