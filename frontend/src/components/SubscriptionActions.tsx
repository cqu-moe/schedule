import { useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import type { Subscription } from '@/types/api'

function linkUnavailableReason(sub: Subscription) {
  if (sub.external_state === 'expired') return '教学班已过期，重新选择并同步后即可恢复公共链接。'
  if (sub.external_state === 'reselecting') return '重新同步成功后，原公共链接将恢复可用。'
  if (!sub.is_active) return '订阅已停用，公共链接暂不可用。'
  return '首次同步成功后即可查看和分享。'
}

// Native disabled buttons ignore pointer events. Only their labelled groups trigger the shared hint.
export default function SubscriptionActions({ hintId, sub, children }: {
  hintId?: string
  sub: Subscription
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const hintRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open) return
    const hint = hintRef.current
    const actions = hint?.parentElement
    if (!hint || !actions) {
      setOpen(false)
      return
    }
    const place = () => {
      hint.toggleAttribute('data-below', actions.getBoundingClientRect().top < hint.offsetHeight)
    }
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    document.addEventListener('keydown', dismiss)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('keydown', dismiss)
    }
  }, [open, hintId])

  if (!hintId) return <div className="dash-card-actions">{children}</div>

  function showHint(event: SyntheticEvent<HTMLDivElement>) {
    const target = event.target
    if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return
    if (target.getAttribute('aria-describedby') !== hintId) return
    if (event.type === 'click') target.focus({ preventScroll: true })
    setOpen(true)
  }

  return (
    <div
      className="dash-card-actions"
      onPointerOver={event => { if (event.pointerType !== 'touch') showHint(event) }}
      onPointerLeave={() => {
        if (document.activeElement?.getAttribute('aria-describedby') !== hintId) setOpen(false)
      }}
      onClick={showHint}
      onFocus={showHint}
      onBlur={() => setOpen(false)}
    >
      {children}
      <div ref={hintRef} id={hintId} className="dash-link-hint" role="tooltip" hidden={!open}>
        <span>{linkUnavailableReason(sub)}</span>
      </div>
    </div>
  )
}
