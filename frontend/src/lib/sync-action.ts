import type { ButtonState } from '@/hooks/useButtonFeedback'
import type { AppContextValue } from '@/providers/app'
import type { Subscription } from '@/types/api'
import { bindingHint } from './subscription-access'

export function externalSyncBlock(session: AppContextValue, sub: Subscription, remaining?: number | null) {
  if (sub.source_version !== 1) return '暂不可用'
  if (!session.can('external')) return '外部订阅未开通'
  const binding = bindingHint(session.cquBindStatus)
  if (binding) return binding
  if (!session.externalAvailability.create_types.some(type => type === sub.source_type)) return '暂不可用'
  const grant = session.caps?.external_manual_refresh
  if (grant === undefined) return '未开通手动同步'
  if (grant === 0) return '手动同步已关闭'
  if (!sub.is_active || sub.external_state !== 'active') return '暂不可用'
  if (remaining === undefined) return '剩余次数未知'
  if (remaining === 0) return '今日额度已用完'
  return null
}

export type SyncAction =
  | { disabled: true; state: 'idle' | 'loading'; hint: string }
  | { disabled: false; state: Exclude<ButtonState, 'loading'>; hint: null }

export function syncAction(input: {
  blocked: string | null
  cooldownSeconds: number
  syncing: boolean
  failed: boolean
  feedback: ButtonState
}): SyncAction {
  if (input.syncing || input.feedback === 'loading') {
    return { disabled: true, state: 'loading', hint: '同步正在进行' }
  }
  if (input.blocked) return { disabled: true, state: 'idle', hint: input.blocked }
  if (input.cooldownSeconds > 0) {
    return { disabled: true, state: 'idle', hint: `${Math.ceil(input.cooldownSeconds / 60)} 分钟后可同步` }
  }
  return { disabled: false, state: input.failed ? 'error' : input.feedback, hint: null }
}
