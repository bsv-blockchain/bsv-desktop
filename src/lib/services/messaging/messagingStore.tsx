/**
 * Messages in the desktop app: one Messenger (messenger.ts) for the open wallet profile, opened
 * while the wallet is unlocked (MessagingHost, in the dashboard) and closed when it locks or the
 * profile, network or MessageBox server changes.
 *
 * It uses the app's MessageBox server (Settings), with its own client so its checks don't mix
 * with payments'. Contacts' chat requests are accepted without asking. New messages notify the
 * system (when the window isn't in front, notifications are on and the chat isn't muted).
 *
 * Pay in a chat: the Pay screen opens filled in (`payInChat`); when that payment goes through,
 * a payment card appears in the chat (`payment-sent`, Payments/index.tsx).
 */
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { MessageBoxClient } from '@bsv/message-box-client'
import type { WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { useContacts } from '../../pages/Dashboard/Contacts/useContacts'
import { findContact } from '../../pages/Dashboard/Contacts/contactsModel'
import { identityName } from '../../utils/identityNames'
import { senderLabel, shouldNotify, windowInFront } from '../../utils/osNotifications'
import { notificationsMuted, readNotificationsEnabled } from '../../utils/notificationSettings'
import { formatSatoshis } from '../../components/AmountDisplay/amountFormatHelpers'
import { IdbKv } from './idbKv'
import { Messenger, type MessengerSnapshot } from './messenger'
import { deviceLabel } from './deviceLabel'

const EMPTY: MessengerSnapshot = { rev: 0, retentionDays: null, status: 'starting', devices: [], chats: [], requests: [], unread: 0 }

let current: Messenger | null = null
let currentKey = ''
let snapshot: MessengerSnapshot = EMPTY
const listeners = new Set<() => void>()
let unsubscribe: (() => void) | null = null

function setCurrent (messenger: Messenger | null) {
  unsubscribe?.()
  unsubscribe = null
  current = messenger
  snapshot = messenger ? messenger.getSnapshot() : EMPTY
  if (messenger) unsubscribe = messenger.subscribe(() => { snapshot = messenger.getSnapshot(); listeners.forEach(l => l()) })
  listeners.forEach(l => l())
  // Development only: the open Messenger, for checking it from the developer tools.
  if ((import.meta as any).env?.DEV && typeof window !== 'undefined') (window as any).__messenger = messenger
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getSnapshot = () => snapshot

/** The open profile's Messages (null while starting or locked) and what it shows. */
export function useMessages (): { messenger: Messenger | null; snapshot: MessengerSnapshot } {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return { messenger: current, snapshot: snap }
}

/**
 * One value from Messages (a number, a flag, a string): the component renders again only when that
 * value changes, not on every new message. `select` must return a plain value, not a new object.
 */
export function useMessagesSelector<T> (select: (snapshot: MessengerSnapshot, messenger: Messenger | null) => T): T {
  const read = () => select(snapshot, current)
  return useSyncExternalStore(subscribe, read, read)
}

export const getMessenger = () => current

/** The chat open on screen (no notification for it while the window is in front). */
let openChat = ''
export const setOpenChat = (chat: string) => { openChat = chat }

// ── Pay in a chat ─────────────────────────────────────────────────────────────

let payContext: { chat: string; recipient: string; until: number } | null = null
/** Opens Pay for `recipient`; the payment, if made in the next half hour, gets a card in `chat`. */
export function payInChat (chat: string, recipient: string) {
  payContext = { chat, recipient, until: Date.now() + 30 * 60_000 }
}

/**
 * Opens and closes the profile's Messenger. Mounted inside the dashboard (only while unlocked).
 */
export function MessagingHost () {
  const { t } = useTranslation()
  const history = useHistory()
  const { managers, adminOriginator, chain, messageBoxUrl, useMessageBox, activeProfile, settings } = useContext(WalletContext)
  const { onFocusRequested } = useContext(UserContext)
  const { contacts } = useContacts()
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const latest = useRef({ contacts, t, history, onFocusRequested, wallet, adminOriginator, currency: '' })
  latest.current = { contacts, t, history, onFocusRequested, wallet, adminOriginator, currency: String(settings?.currency || '').toUpperCase() }

  const profileId = (activeProfile as any)?.id ? String((activeProfile as any).id) : 'default'
  const host = useMessageBox === false ? '' : messageBoxUrl

  useEffect(() => {
    if (!wallet || !host) return
    let alive = true
    let opened: Messenger | null = null
    ;(async () => {
      const { publicKey } = await wallet.getPublicKey({ identityKey: true }, adminOriginator)
      const key = `${publicKey}:${chain}:${host}`
      if (!alive) return
      if (current && currentKey === key) return
      if (current) { const old = current; setCurrent(null); await old.close() }
      currentKey = key
      const messageBox = new MessageBoxClient({ walletClient: wallet as any, host, originator: adminOriginator, enableLogging: false } as any)
      try {
        opened = await Messenger.open({
          wallet: wallet as any,
          originator: adminOriginator,
          messageBox: messageBox as any,
          kv: new IdbKv(`${publicKey}:${chain}/`),
          random: n => crypto.getRandomValues(new Uint8Array(n)),
          deviceLabel: deviceLabel(),
          isContact: person => !!findContact(latest.current.contacts, person),
          onNotify: note => { void notify(note) },
          onError: error => console.warn('[Messages]', error.message),
        })
      } catch (error) {
        console.error('[Messages] could not start:', error)
        if (alive) snapshot = { ...EMPTY, status: 'error', error: (error as Error).message }
        listeners.forEach(l => l())
        return
      }
      if (!alive) { await opened.close(); return }
      setCurrent(opened)
      opened.setActive(windowInFront(document))
    })()
    return () => {
      alive = false
      const closing = current
      currentKey = ''
      setCurrent(null)
      void closing?.close()
    }
  }, [wallet, adminOriginator, chain, host, profileId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Quicker checks while the window is in front.
  useEffect(() => {
    const update = () => current?.setActive(windowInFront(document))
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => { window.removeEventListener('focus', update); window.removeEventListener('blur', update); document.removeEventListener('visibilitychange', update) }
  }, [])

  // A payment started from a chat: its card goes into that chat.
  useEffect(() => {
    const onSent = (event: Event) => {
      const detail = (event as CustomEvent<{ recipient: string; amount: number; txid?: string }>).detail
      const context = payContext
      if (!detail || !context || context.until < Date.now() || context.recipient !== detail.recipient || !current) return
      payContext = null
      const amount = formatSatoshis(detail.amount, false, true, null, latest.current.currency)
      void current.sendPayment(context.chat, { sats: detail.amount, txid: detail.txid, to: detail.recipient }, latest.current.t('msg_payment_body', { amount }))
        .catch(error => console.warn('[Messages] payment card not sent:', error))
    }
    window.addEventListener('payment-sent', onSent)
    return () => window.removeEventListener('payment-sent', onSent)
  }, [])

  async function notify (note: { chat: string; person: string; body: string; title?: string }) {
    const inFront = windowInFront(typeof document === 'undefined' ? undefined : document)
    if (inFront && openChat === note.chat) return
    if (!shouldNotify({ enabled: readNotificationsEnabled() && !notificationsMuted(), inFront, supported: typeof Notification === 'function' })) return
    const { t: translate, contacts: book, wallet: w, adminOriginator: origin } = latest.current
    const contact = findContact(book, note.person)
    const name = contact?.name?.trim() ? senderLabel(note.person, contact.name) : senderLabel(note.person, '', await identityName(w, origin, note.person, 1500))
    try {
      const n = new Notification(note.title ? `${name} · ${note.title}` : name, { body: note.body || translate('msg_notify_request'), tag: `msg-${note.chat}` })
      n.onclick = () => {
        n.close()
        void Promise.resolve(latest.current.onFocusRequested()).catch(() => {})
        latest.current.history.push(`/dashboard/messages?chat=${note.chat}`)
      }
    } catch { /* notifications unavailable */ }
  }

  return null
}
