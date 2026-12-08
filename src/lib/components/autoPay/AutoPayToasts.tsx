/**
 * A quiet toast for each payment auto-pay sent (services/autoPay): "Paid 500 sats to peck.shop
 * automatically". Payments to the same app while its toast is still up fold into it ("… (3
 * payments)"), so a busy app never stacks toasts. Each one is also in the request log as
 * "Paid automatically". Toasts are announced politely by components/Toasts.tsx.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast, type Id } from '../../utils/toast'
import { useAmountFormat } from '../permissions/hooks'
import { siteLabel } from '../permissions/site'
import { AUTO_PAID_EVENT } from '../../services/autoPay/autoPayStore'
import { autoPayHost } from '../../services/autoPay/autoPaySettings'

const SHOW_MS = 5000

export default function AutoPayToasts () {
  const { t } = useTranslation()
  const amounts = useAmountFormat()
  const latest = useRef({ t, amounts })
  latest.current = { t, amounts }
  const open = useRef(new Map<string, { id: Id; total: number; count: number }>())

  useEffect(() => {
    const onPaid = (event: Event) => {
      const detail = ((event as CustomEvent).detail ?? {}) as { originator?: unknown; satoshis?: unknown }
      const satoshis = Number(detail.satoshis)
      const originator = typeof detail.originator === 'string' ? detail.originator : ''
      const host = autoPayHost(originator)
      if (!host || !Number.isSafeInteger(satoshis) || satoshis <= 0) return
      const { t, amounts } = latest.current
      const site = siteLabel(originator)
      const shown = open.current.get(host)
      if (shown && toast.isActive(shown.id)) {
        shown.total += satoshis
        shown.count += 1
        toast.update(shown.id, { render: t('autopay_toast_several', { amount: amounts.text(shown.total), site, count: shown.count }), type: 'info', autoClose: SHOW_MS })
        return
      }
      const id = toast.info(t('autopay_toast', { amount: amounts.text(satoshis), site }), {
        autoClose: SHOW_MS,
        onClose: () => { if (open.current.get(host)?.id === id) open.current.delete(host) },
      })
      open.current.set(host, { id, total: satoshis, count: 1 })
    }
    window.addEventListener(AUTO_PAID_EVENT, onPaid)
    return () => window.removeEventListener(AUTO_PAID_EVENT, onPaid)
  }, [])

  return null
}
