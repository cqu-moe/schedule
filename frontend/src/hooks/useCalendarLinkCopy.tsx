import { useLayoutEffect, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@cqu-moe/ui'
import { useButtonFeedback } from '@/hooks/useButtonFeedback'
import { captureScheduleEvent } from '@/lib/posthog'
import type { LinkFormat } from '@/types/api'

export function useCalendarLinkCopy(scope: string | null) {
  const latest = useRef(0)
  const feedback = useButtonFeedback()
  const [manual, setManual] = useState<{ url: string; trigger: HTMLButtonElement } | null>(null)

  // All rows share one fallback. Closing or switching the owner also expires pending writes.
  useLayoutEffect(() => {
    setManual(null)
    return () => { latest.current++ }
  }, [scope])

  async function copy(trigger: HTMLButtonElement, key: string, url: string, format: LinkFormat) {
    if (scope === null || feedback.stateOf(key) === 'loading') return
    const request = ++latest.current
    let outcome: 'success' | 'failure'
    try {
      await feedback.run(() => navigator.clipboard.writeText(url), key)
      outcome = 'success'
    } catch {
      outcome = 'failure'
      if (request === latest.current && trigger.isConnected && !trigger.disabled) setManual({ url, trigger })
    }
    captureScheduleEvent('schedule_action_finished', {
      actor_type: 'user',
      trigger: 'user',
      operation: 'copy_calendar_link',
      outcome,
      format,
    })
  }

  const fallback = manual && (
    <Dialog open onOpenChange={(open) => { if (!open) setManual(null) }}>
      <DialogContent data-sensitive onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (manual.trigger.isConnected) manual.trigger.focus()
        else document.getElementById('main-content')?.focus()
      }}>
        <DialogHeader>
          <DialogTitle>手动复制链接</DialogTitle>
          <DialogDescription>
            浏览器未能自动复制。长按或按快捷键复制下方链接，只分享给信任的人。
          </DialogDescription>
        </DialogHeader>
        <Input
          readOnly
          aria-label="课表链接"
          autoComplete="off"
          value={manual.url}
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.currentTarget.select()}
        />
      </DialogContent>
    </Dialog>
  )

  return { stateOf: feedback.stateOf, copy, fallback }
}
