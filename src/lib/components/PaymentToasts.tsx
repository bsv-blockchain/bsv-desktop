/**
 * App-wide toasts for payments that arrive: live (direct-payment-received, from DirectPayManager
 * and the face-to-face code exchange) and from the message box (messagebox-payment-received, from
 * MessageBoxAutoReceiver). The first arrival shows at once; arrivals within 3 s fold into that
 * toast as a summary (see paymentToastQueue.ts). A
 * direct payment only kept on this device, not yet in the wallet, gets its own warning instead,
 * never a plain success (final review D6). A payment that arrived also plays BSV Browser's receive
 * tone (Settings → Payment sounds); the toast stays, so the tone is never the only signal, and
 * nothing covers an open approval or a payment in progress.
 */
import { useContext, useEffect, useMemo, useRef } from 'react'
import { showArrival } from './outcome/arrival'
import { toast, type Id } from '../utils/toast'
import { TOAST_LINE_PX } from './themeTypography'
import { useTheme } from '@mui/material'
import { WalletContext } from '../WalletContext'
import { createToastQueue } from '../utils/paymentToastQueue'
import { identityLabel } from '../utils/identityNames'
import { formatSatoshis } from './AmountDisplay/amountFormatHelpers'
import { validAmount } from '../pages/Dashboard/Payments/paymentProtocol'
import { receivedNotice } from '../pages/Dashboard/Payments/directReceipts'
import { playPaymentSound } from '../sounds/playPaymentSound'
import { notificationsMuted, readNotificationsEnabled } from '../utils/notificationSettings'
import { shouldNotify, windowInFront } from '../utils/osNotifications'

/** How long a toast waits for the sender's name (cached after the first lookup) before using the short key. */
let measureCtx: CanvasRenderingContext2D | null | undefined
/** `prefix + name`, with the name cut and ended with "…" until the line fits one toast line. */
export function fitToastLine(prefix: string, name: string, font: string): string {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d')
  const ctx = measureCtx
  if (!ctx) return prefix + name
  ctx.font = font
  if (ctx.measureText(prefix + name).width <= TOAST_LINE_PX) return prefix + name
  let cut = name
  while (cut.length > 1 && ctx.measureText(`${prefix}${cut}…`).width > TOAST_LINE_PX) cut = cut.slice(0, -1)
  return `${prefix}${cut.trimEnd()}…`
}

const NAME_WAIT_MS = 300

export default function PaymentToasts() {
  const { managers, adminOriginator, settings } = useContext(WalletContext)
  const latest = useRef({ wallet: managers.permissionsManager, adminOriginator, currency: '' })
  latest.current = { wallet: managers.permissionsManager, adminOriginator, currency: String(settings?.currency || '').toUpperCase() }
  // The toast text style from Toasts.tsx (body2, regular).
  const theme = useTheme()
  const toastFont = useRef('')
  const size = String(theme.typography.body2.fontSize ?? '0.9375rem')
  toastFont.current = `400 ${size.endsWith('rem') ? parseFloat(size) * theme.typography.htmlFontSize : parseFloat(size)}px ${theme.typography.fontFamily}`
  const queue = useMemo(() => createToastQueue((text, replace) => {
    if (replace !== undefined && toast.isActive(replace as Id)) { toast.update(replace as Id, { render: text, type: 'success', autoClose: 5000 }); return replace }
    return toast.success(text, { autoClose: 5000 })
  }, 3000, sats => formatSatoshis(sats, false, true, null, latest.current.currency), (prefix, name) => fitToastLine(prefix, name, toastFont.current)), [])

  useEffect(() => {
    const arrival = (live: boolean) => (event: Event) => {
      const detail = ((event as CustomEvent).detail ?? {}) as { amount?: unknown; sender?: unknown; status?: unknown; txid?: unknown }
      const pending = live && detail.status !== 'accepted'
      const txid = typeof detail.txid === 'string' && /^[a-f0-9]{64}$/i.test(detail.txid) ? detail.txid : undefined
      if (validAmount(detail.amount) && showArrival({ amount: detail.amount, pending, txid,
        sender: typeof detail.sender === 'string' ? detail.sender : undefined })) return
      if (live && detail.status !== 'accepted') { toast.warning(receivedNotice(detail).text); return }
      if (!validAmount(detail.amount)) return
      // BSV Browser's receive tone, once for a burst; in the background the system notification sounds instead (utils/paymentSounds.ts).
      playPaymentSound('receive', { systemNotice: shouldNotify({ enabled: readNotificationsEnabled() && !notificationsMuted(), inFront: windowInFront(typeof document === 'undefined' ? undefined : document), supported: typeof Notification === 'function' }) })
      const amount = detail.amount
      const sender = typeof detail.sender === 'string' ? detail.sender : ''
      const { wallet, adminOriginator: originator } = latest.current
      void (sender ? identityLabel(wallet, originator, sender, NAME_WAIT_MS) : Promise.resolve('someone')).then(from => queue.push({ amount, from, live }))
    }
    const onLive = arrival(true), onMessageBox = arrival(false)
    window.addEventListener('direct-payment-received', onLive)
    window.addEventListener('messagebox-payment-received', onMessageBox)
    return () => { window.removeEventListener('direct-payment-received', onLive); window.removeEventListener('messagebox-payment-received', onMessageBox); queue.flush() }
  }, [queue])

  return null
}
