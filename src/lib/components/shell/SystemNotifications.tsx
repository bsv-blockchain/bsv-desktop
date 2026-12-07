/**
 * System notifications while the window isn't in front (in the tray, minimized or behind another
 * app), when the "Notifications" preference is on (notificationSettings.ts):
 *
 * - Payments received: the same events PaymentToasts shows (direct-payment-received,
 *   messagebox-payment-received), one notification per payment, a burst folded into one.
 * - Approvals apps ask for: a request that joins a permission queue. The app already brings the
 *   window forward for it; this says why.
 * - Payment requests: the message box is checked every minute while the window is in the
 *   background (the Payments page only lists them while it's open and showing).
 *
 * Clicking one brings the window forward and opens the right place. The rules and texts are in
 * utils/osNotifications.ts. Muted from the tray menu (notificationSettings.ts), none show until the
 * mute ends; what arrives meanwhile isn't shown later.
 */
import { useContext, useEffect, useMemo, useRef } from 'react'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { formatSatoshis } from '../AmountDisplay/amountFormatHelpers'
import { validAmount } from '../../pages/Dashboard/Payments/paymentProtocol'
import { useContacts } from '../../pages/Dashboard/Contacts/useContacts'
import { findContact } from '../../pages/Dashboard/Contacts/contactsModel'
import { identityName } from '../../utils/identityNames'
import { isHttpBridgePaused } from '../../services/httpBridgeSession'
import { notificationsMuted, readNotificationsEnabled } from '../../utils/notificationSettings'
import {
  approvalNotice, createPaymentNotifier, diffApprovals, freshPaymentRequests, paymentRequestNotice,
  senderLabel, shouldNotify, windowInFront, type OsNotice,
} from '../../utils/osNotifications'

/** How long a notification waits for the sender's overlay name (cached after the first lookup). */
const NAME_WAIT_MS = 1500
/** How often payment requests are checked while the window is in the background. */
const REQUEST_CHECK_MS = 60_000
/** The first check (which only notes what is already waiting) waits for the wallet to settle. */
const FIRST_REQUEST_CHECK_MS = 15_000

export default function SystemNotifications() {
  const { t } = useTranslation()
  const history = useHistory()
  const { onFocusRequested } = useContext(UserContext)
  const wallet = useContext(WalletContext)
  const { managers, adminOriginator, settings, peerPayClient, messageBoxUrl, useMessageBox, chain } = wallet
  const { contacts } = useContacts()

  const latest = useRef({ t, history, onFocusRequested, contacts, wallet: managers.permissionsManager, adminOriginator, currency: '' })
  latest.current = { t, history, onFocusRequested, contacts, wallet: managers.permissionsManager, adminOriginator, currency: String(settings?.currency || '').toUpperCase() }

  const format = useMemo(() => (sats: number) => formatSatoshis(sats, false, true, null, latest.current.currency), [])

  /** Shows `notice` if the preference is on and the window isn't in front. */
  const show = useMemo(() => (notice: OsNotice) => {
    const supported = typeof Notification === 'function'
    // Muted from the tray (for an hour, until tomorrow): nothing shows until then.
    if (!shouldNotify({ enabled: readNotificationsEnabled() && !notificationsMuted(), inFront: windowInFront(typeof document === 'undefined' ? undefined : document), supported })) return
    const { t: translate } = latest.current
    try {
      const note = new Notification(translate(notice.title.key, notice.title.params), { body: translate(notice.body.key, notice.body.params), tag: notice.tag, silent: !!notice.silent })
      note.onclick = () => {
        note.close()
        void Promise.resolve(latest.current.onFocusRequested()).catch(() => {})
        try { window.focus() } catch { /* the main process brings the window */ }
        if (notice.route) latest.current.history.push(notice.route)
      }
    } catch (error) {
      console.warn('[SystemNotifications] Could not show a notification:', error)
    }
  }, [])

  /** A contact's name, else the overlay name (waited for briefly), else a short key. */
  const nameOf = useMemo(() => async (key: string): Promise<string> => {
    const contact = findContact(latest.current.contacts, key)
    if (contact?.name?.trim()) return senderLabel(key, contact.name)
    const overlay = await identityName(latest.current.wallet, latest.current.adminOriginator, key, NAME_WAIT_MS)
    return senderLabel(key, '', overlay)
  }, [])

  // Payments received.
  useEffect(() => {
    const payments = createPaymentNotifier(show, format)
    const arrival = (live: boolean) => (event: Event) => {
      const detail = ((event as CustomEvent).detail ?? {}) as { amount?: unknown; sender?: unknown; status?: unknown }
      if (!validAmount(detail.amount) || !readNotificationsEnabled()) return
      const amount = detail.amount
      const pending = live && detail.status !== undefined && detail.status !== 'accepted'
      const sender = typeof detail.sender === 'string' ? detail.sender : ''
      void (sender ? nameOf(sender) : Promise.resolve('')).then(from => payments.push({ amount, from, pending }))
    }
    const onLive = arrival(true), onMessageBox = arrival(false)
    window.addEventListener('direct-payment-received', onLive)
    window.addEventListener('messagebox-payment-received', onMessageBox)
    return () => { window.removeEventListener('direct-payment-received', onLive); window.removeEventListener('messagebox-payment-received', onMessageBox); payments.flush() }
  }, [show, format, nameOf])

  // Approvals: a request that wasn't in the queues before.
  const seenApprovals = useRef<Set<string>>(new Set())
  const { basketRequests, certificateRequests, protocolRequests, spendingRequests, groupPermissionRequests, counterpartyPermissionRequests } = wallet
  useEffect(() => {
    const { fresh, ids } = diffApprovals(seenApprovals.current, {
      basket: basketRequests, certificate: certificateRequests, protocol: protocolRequests,
      spending: spendingRequests, group: groupPermissionRequests, counterparty: counterpartyPermissionRequests,
    })
    seenApprovals.current = ids
    // Approval notifications share a tag, so only the first new one is worth showing.
    if (fresh.length) show(approvalNotice(fresh[0], format))
  }, [basketRequests, certificateRequests, protocolRequests, spendingRequests, groupPermissionRequests, counterpartyPermissionRequests, show, format])

  // Payment requests, from the message box.
  useEffect(() => {
    if (!peerPayClient || !useMessageBox || !messageBoxUrl || !managers.permissionsManager) return
    let alive = true
    let seen: Set<string> | null = null
    let busy = false
    const check = async (first: boolean) => {
      if (busy || isHttpBridgePaused()) return
      if (!readNotificationsEnabled()) { seen = null; return } // off: what arrives meanwhile is not news later
      if (!first && seen && windowInFront(document)) return // in front, the app shows them
      busy = true
      try {
        const list = await peerPayClient.listIncomingPaymentRequests(messageBoxUrl)
        if (!alive) return
        const result = freshPaymentRequests(seen, (list ?? []).filter(request => !(request.expiresAt <= Date.now())))
        seen = result.seen
        if (!result.fresh.length) return
        const named = await Promise.all(result.fresh.map(async request => ({ name: await nameOf(request.sender), amount: request.amount })))
        if (!alive) return
        const notice = paymentRequestNotice(named, format)
        if (notice) show(notice)
      } catch { /* the message box can't be reached: try again next time */ } finally { busy = false }
    }
    const firstTimer = window.setTimeout(() => void check(true), FIRST_REQUEST_CHECK_MS)
    const timer = window.setInterval(() => void check(false), REQUEST_CHECK_MS)
    return () => { alive = false; window.clearTimeout(firstTimer); window.clearInterval(timer) }
  }, [peerPayClient, useMessageBox, messageBoxUrl, managers.permissionsManager, chain, show, format, nameOf])

  return null
}
