/**
 * Messages in the desktop app: one Messenger (messenger.ts) for the open wallet profile, opened
 * while the wallet is unlocked (MessagingHost, in the dashboard) and closed when it locks or the
 * profile, network or MessageBox server changes.
 *
 * It uses the app's MessageBox server (Settings), with its own client so its checks don't mix
 * with payments'. Contacts' chat requests are accepted without asking. New messages notify the
 * system (when the window isn't in front, notifications are on and the chat isn't muted).
 *
 * Pay in a chat: the Pay screen opens filled in (`payInChat`); the payment's row in the outbox
 * keeps its chat, and once it's delivered (at once, or later from Saved payments) its card goes
 * into the chat (chatPayments.ts). A card that can't go yet is said in a toast, with Try again,
 * and is tried again each time Messages opens.
 */
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { MessageBoxClient } from '@bsv/message-box-client'
import type { WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { useContacts } from '../../pages/Dashboard/Contacts/useContacts'
import { findContact } from '../../pages/Dashboard/Contacts/contactsModel'
import { personNameNow, personNameSoon } from '../../pages/Dashboard/Messages/names'
import { shouldNotify, windowInFront } from '../../utils/osNotifications'
import { notificationsMuted, readNotificationsEnabled } from '../../utils/notificationSettings'
import { formatSatoshis } from '../../components/AmountDisplay/amountFormatHelpers'
import { IdbKv } from './idbKv'
import { mailbox } from './mailbox'
import { Messenger, type MessengerSnapshot } from './messenger'
import { deviceLabel } from './deviceLabel'
import { walletReceived } from '../../utils/incomingPayment'
import { toast } from '../../utils/toast'
import { markOutboxCarded, outboxStorageKey, readOutbox } from '../../pages/Dashboard/Payments/outbox'
import { abandonPayInChat, cardBody, payInChat, postChatCards, type PayCommand } from './chatPayments'

export { abandonPayInChat, payInChat, type PayCommand }

const EMPTY: MessengerSnapshot = { rev: 0, retentionDays: null, status: 'starting', devices: [], chats: [], requests: [], threads: [], threadUnread: 0, unread: 0 }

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

/** Chat payments whose card is being posted now, and those whose failure was already said. */
const cardsPosting = new Set<string>()
const cardsTold = new Set<string>()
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

/** The Pay screen for a payment from a chat, filled in, with its context armed. Nothing is sent from here. */
export function chatPayPath (chat: string, recipient: string, opts: { sats?: number; note?: string; command?: PayCommand } = {}): string {
  const ctx = payInChat(chat, recipient, opts.command)
  return `/dashboard/payments?tab=send&to=${encodeURIComponent(recipient)}${opts.sats ? `&amount=${opts.sats}` : ''}${opts.note ? `&note=${encodeURIComponent(opts.note)}` : ''}&ctx=${ctx}`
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
  const storageManager = managers.storageManager
  const latest = useRef({ contacts, t, history, onFocusRequested, wallet, adminOriginator, currency: '', storageManager })
  latest.current = { contacts, t, history, onFocusRequested, wallet, adminOriginator, currency: String(settings?.currency || '').toUpperCase(), storageManager }

  const profileId = (activeProfile as any)?.id ? String((activeProfile as any).id) : 'default'
  /** the open profile's outbox (its saved payments), where chat payments wait for their cards */
  const outboxKey = useRef('')
  const host = useMessageBox === false ? '' : messageBoxUrl
  // Checks every few seconds with Messages on screen in front; slower behind other windows or in the tray.
  const onMessages = useLocation().pathname.startsWith('/dashboard/messages')
  const onMessagesRef = useRef(onMessages)
  onMessagesRef.current = onMessages
  const activityNow = () => (windowInFront(document) && onMessagesRef.current ? 'open' : 'foreground')

  useEffect(() => {
    if (!wallet || !host) return
    let alive = true
    let opened: Messenger | null = null
    ;(async () => {
      const { publicKey } = await wallet.getPublicKey({ identityKey: true }, adminOriginator)
      const key = `${publicKey}:${chain}:${host}`
      if (!alive) return
      outboxKey.current = outboxStorageKey(publicKey, chain)
      if (current && currentKey === key) return
      if (current) { const old = current; setCurrent(null); await old.close() }
      currentKey = key
      // No overlay lookup per call, and push over the server's WebSocket (mailbox.ts).
      const messageBox = mailbox(new MessageBoxClient({ walletClient: wallet as any, host, originator: adminOriginator, enableLogging: false } as any) as any, host)
      try {
        opened = await Messenger.open({
          wallet: wallet as any,
          originator: adminOriginator,
          messageBox,
          kv: new IdbKv(`${publicKey}:${chain}/`),
          random: n => crypto.getRandomValues(new Uint8Array(n)),
          deviceLabel: deviceLabel(),
          isContact: person => !!findContact(latest.current.contacts, person),
          // Mentions in plain text (previews, notifications, older apps) read as the names Messages shows
          // (contact, certified, chosen, else the name made from their identifier). While this Messenger
          // is still opening, chosen names are only its own to know: it falls back to them itself.
          nameOf: person => {
            const found = personNameNow(latest.current.contacts, person)
            return getMessenger() || found.kind === 'contact' || found.kind === 'certified' ? found.name : undefined
          },
          onNotify: note => { void notify(note) },
          // A payment card from someone else is believed only when this wallet's own records show the payment arrived.
          // The payer is checked too: the wallet keeps who sent each output it took in (findOutputs, scoped to this wallet's user).
          verifyPayment: payment => walletReceived(latest.current.wallet, latest.current.adminOriginator, payment, {
            records: latest.current.storageManager ? { outputsOf: txid => latest.current.storageManager!.findOutputs({ partial: { txid }, noScript: true }) as any } : undefined,
          }),
          onError: error => console.warn('[Messages]', error.message),
        })
      } catch (error) {
        console.error('[Messages] could not start:', error)
        void messageBox.close?.().catch(() => {})
        if (alive) snapshot = { ...EMPTY, status: 'error', error: (error as Error).message }
        listeners.forEach(l => l())
        return
      }
      if (!alive) { await opened.close(); return }
      setCurrent(opened)
      opened.setActivity(activityNow())
      // Chat payments delivered while Messages was closed, or whose card couldn't go before.
      void postCards()
    })()
    return () => {
      alive = false
      const closing = current
      currentKey = ''
      setCurrent(null)
      void closing?.close()
    }
  }, [wallet, adminOriginator, chain, host, profileId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Quicker checks with Messages in front, and again as the window or the page changes.
  useEffect(() => {
    const update = () => current?.setActivity(activityNow())
    update()
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => { window.removeEventListener('focus', update); window.removeEventListener('blur', update); document.removeEventListener('visibilitychange', update) }
  }, [onMessages]) // eslint-disable-line react-hooks/exhaustive-deps

  // A payment arrived (or the wallet's balance changed): check again the cards that say someone paid us.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { void current?.verifyPayments().catch(() => {}) }, 1500) }
    const events = ['balance-changed', 'tx-status-changed', 'direct-payment-received', 'messagebox-payment-received']
    events.forEach(e => window.addEventListener(e, soon))
    return () => { clearTimeout(timer); events.forEach(e => window.removeEventListener(e, soon)) }
  }, [])

  // A chat payment was delivered (Payments/index.tsx, on the first try or from Saved payments): its card goes into its chat.
  useEffect(() => {
    const onSent = () => { void postCards() }
    window.addEventListener('payment-sent', onSent)
    return () => window.removeEventListener('payment-sent', onSent)
  }, [])

  // Messages can be open but not ready when a payment is delivered (postCards then does nothing):
  // due cards go as soon as it's ready, not only the next time it opens.
  const ready = useMessagesSelector(s => s.status === 'ready')
  useEffect(() => { if (ready) void postCards() }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Posts the cards of delivered chat payments that aren't in their chats yet (from the outbox). */
  async function postCards () {
    const messenger = current
    const key = outboxKey.current
    if (!messenger || !key || messenger.getSnapshot().status !== 'ready') return
    await postChatCards({
      rows: readOutbox(key),
      chatState: chat => messenger.chat(chat)?.state,
      send: (chat, card, body) => messenger.sendPayment(chat, card, body),
      bodyOf: row => cardBody(row, latest.current.t('msg_payment_body', { amount: formatSatoshis(row.amount, false, true, null, latest.current.currency) })),
      markCarded: txid => { try { markOutboxCarded(key, txid) } catch (error) { console.warn('[Messages] payment card not marked:', error) } },
      failed: (row, error) => {
        console.warn('[Messages] payment card not sent:', error)
        // Once per payment until it's tried again from here, not on every opening of Messages.
        if (cardsTold.has(row.txid)) return
        cardsTold.add(row.txid)
        const { t: translate } = latest.current
        toast.error(translate('msg_payment_card_failed'), { action: { label: translate('try_again'), onClick: () => { cardsTold.delete(row.txid); void postCards() } } })
      },
      posting: cardsPosting,
    }).catch(error => console.warn('[Messages] payment cards not sent:', error))
  }

  async function notify (note: { chat: string; person: string; body: string; title?: string; thread?: string; mention?: boolean }) {
    const inFront = windowInFront(typeof document === 'undefined' ? undefined : document)
    if (inFront && openChat === note.chat) return
    if (!shouldNotify({ enabled: readNotificationsEnabled() && !notificationsMuted(), inFront, supported: typeof Notification === 'function' })) return
    const { t: translate, contacts: book, wallet: w, adminOriginator: origin } = latest.current
    // The name Messages shows for them (waiting a moment for a certified name), never the start of their identifier.
    const name = (await personNameSoon(book, note.person, w, origin, 1500)).name
    // Someone at one of this profile's invite links: the note is about the workspace, not a chat.
    const knock = !note.body && current?.chat(note.chat)?.x?.kind === 'workspace'
    const body = knock ? translate('msg_ws_knock_notify', { workspace: note.title ?? '' }) : note.body || translate('msg_notify_request')
    const title = knock ? name : note.title ? `${name} · ${note.title}` : name
    // A thread reply opens its thread beside the chat; a knock opens the workspace.
    const path = knock ? `/dashboard/messages?ws=${note.chat}`
      : note.thread ? `/dashboard/messages?chat=${note.chat}&thread=${encodeURIComponent(note.thread)}`
      : `/dashboard/messages?chat=${note.chat}`
    try {
      const n = new Notification(title, { body, tag: note.thread ? `msg-${note.chat}-${note.thread}` : `msg-${note.chat}` })
      n.onclick = () => {
        n.close()
        void Promise.resolve(latest.current.onFocusRequested()).catch(() => {})
        latest.current.history.push(path)
      }
    } catch { /* notifications unavailable */ }
  }

  return null
}
