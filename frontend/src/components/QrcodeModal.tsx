import { useEffect, useMemo } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { activateOPButton } from '@1password/save-button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@cqu-moe/ui'
import { useSession } from '@/providers/app'
import { buildOPSaveValue } from '@/utils/opSave'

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
  const opValue = useMemo(
    () => (open && token ? buildOPSaveValue(publicUrl, token) : ''),
    [open, token, publicUrl],
  )

  useEffect(() => {
    if (open && opValue) activateOPButton()
  }, [open, opValue])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>扫码订阅</DialogTitle>
          <DialogDescription>用手机扫码，在日历中添加订阅。</DialogDescription>
        </DialogHeader>
        <div className="qr-body" data-sensitive>
          <QRCodeSVG value={url} size={240} level="M" />
          <p className="qr-hint">二维码含个人链接，请勿公开分享。</p>
          {opValue && (
            <span className="qr-op-save" data-sensitive>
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
