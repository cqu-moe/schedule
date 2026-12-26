import { useCallback, useEffect, useMemo, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from '@cqu-moe/ui'
import { useSession } from '@/providers/app'

// Keep the QR code synchronous, including on touch devices without hover.
const loadSaveButton = () => import('@/utils/opSave')

export function preloadSaveButton() {
  void loadSaveButton().catch(() => {})
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'onepassword-save-button': {
        'data-onepassword-type'?: string
        value?: string
        lang?: string
        padding?: string
      }
    }
  }
}

export default function QrcodeModal({
  open,
  url,
  token,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean
  url: string
  token: string
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { publicUrl } = useSession()
  const [saveButton, setSaveButton] = useState<typeof import('@/utils/opSave') | null>()
  useEffect(() => {
    if (!open || !token) return
    let active = true
    void loadSaveButton().then(
      module => { if (active) setSaveButton(module) },
      () => { if (active) setSaveButton(null) },
    )
    return () => { active = false }
  }, [open, token])

  const opValue = useMemo(
    () => (open && token && saveButton ? saveButton.buildOPSaveValue(publicUrl, token) : ''),
    [open, token, publicUrl, saveButton],
  )

  // The portal can mount after the parent's effects when the dialog reopens.
  const onSaveMount = useCallback((container: HTMLSpanElement | null) => {
    if (!container || !opValue || !saveButton) return
    saveButton.activateOPButton()
    // The SDK's 333px help dialog overflows even when hidden. Its open
    // shadow root has no CSS part for sizing. Constrain only the help text
    // to our dialog's content width, keeping the QR and button at full size.
    const control = container.querySelector('onepassword-save-button')
    const help = control?.shadowRoot?.querySelector<HTMLElement>('[role="dialog"]')
    if (help) help.style.maxInlineSize = '100cqi'
  }, [opValue, saveButton])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="qr-dialog" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>扫码订阅</DialogTitle>
          <DialogDescription className="qr-description">用手机扫码，在日历中添加订阅。</DialogDescription>
        </DialogHeader>
        <div className="qr-body" data-sensitive>
          <QRCodeSVG value={url} size={240} level="M" />
          <p className="qr-hint">二维码含个人链接，请勿公开分享。</p>
          {open && token && saveButton === undefined && (
            <Skeleton className="qr-op-save h-8 w-48" role="status" aria-label="正在加载 1Password" />
          )}
          {open && token && saveButton === null && <p className="qr-hint">1Password 暂时不可用</p>}
          {opValue && (
            <span className="qr-op-save" ref={onSaveMount} data-sensitive>
              <onepassword-save-button
                data-onepassword-type="login"
                value={opValue}
                lang="zh-CN"
                padding="none"
              />
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
