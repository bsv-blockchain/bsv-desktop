import { isIdentifier, personLabel } from '../components/sigil/identityDisplay'
/**
 * System notifications while BSV Browser isn't in front (hidden in the tray, minimized or behind
 * another app): payments received, payment requests and approvals apps ask for. The rules (when
 * to notify, what it says, what counts as new) live here, without React or the DOM, so they can be
 * tested; SystemNotifications.tsx shows them. Texts are translation keys with their values.
 *
 * Never put anything secret in a notification: they can show on the lock screen. Names, apps and
 * amounts only. A requester's own description is left out (it is theirs, not ours).
 */

export type NoticeText = { key: string; params?: Record<string, string | number> }

export interface OsNotice {
  /** A notification with the same tag replaces the one before it. */
  tag: string
  title: NoticeText
  body: NoticeText
  /** Where a click takes the user (a dashboard route); none for approvals, whose prompt is already open. */
  route?: string
  /** A replacement (a summary of a burst) doesn't sound again. */
  silent?: boolean
}

export const PAYMENTS_RECEIVE_ROUTE = '/dashboard/payments?tab=receive'
export const PAYMENTS_ROUTE = '/dashboard/payments'

/** The window is in front: visible and focused. Anything else (tray, minimized, another app in front) is not. */
export function windowInFront(doc: { hidden?: boolean; visibilityState?: string; hasFocus?: () => boolean } | undefined): boolean {
  if (!doc) return false
  if (doc.hidden || doc.visibilityState === 'hidden') return false
  try { return typeof doc.hasFocus === 'function' ? doc.hasFocus() : false } catch { return false }
}

export function shouldNotify({ enabled, inFront, supported }: { enabled: boolean; inFront: boolean; supported: boolean }): boolean {
  return enabled && supported && !inFront
}

/** A sender's name: their contact name, else their name on the identity overlay, else their identonym. */
export function senderLabel(identityKey: string, contactName?: string, overlayName?: string): string {
  if (isIdentifier(identityKey)) return personLabel(identityKey, contactName, overlayName)
  const named = (contactName || '').trim() || (overlayName || '').trim()
  if (named) return named
  return identityKey.length > 16 ? `${identityKey.slice(0, 10)}…${identityKey.slice(-4)}` : identityKey
}

/** The app as people know it: its host ("market.app"), or '' when unknown. */
export function appLabel(originator: unknown): string {
  if (typeof originator !== 'string') return ''
  return originator.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
}

// ---- Approvals -------------------------------------------------------------------------------

export type ApprovalKind = 'basket' | 'certificate' | 'protocol' | 'spending' | 'group' | 'counterparty'
export type ApprovalQueues = Partial<Record<ApprovalKind, readonly { requestID: string; [field: string]: any }[] | undefined>>
export type FreshApproval = { kind: ApprovalKind; request: { requestID: string; [field: string]: any } }

const APPROVAL_KINDS: ApprovalKind[] = ['spending', 'group', 'counterparty', 'certificate', 'protocol', 'basket']

/**
 * Requests in the queues that weren't there last time (`previous`: the ids seen then), and the ids
 * to remember for next time. An answered request leaves the set, so nothing grows without end.
 */
export function diffApprovals(previous: ReadonlySet<string>, queues: ApprovalQueues): { fresh: FreshApproval[]; ids: Set<string> } {
  const ids = new Set<string>()
  const fresh: FreshApproval[] = []
  for (const kind of APPROVAL_KINDS) {
    for (const request of queues[kind] ?? []) {
      if (!request || typeof request.requestID !== 'string' || ids.has(request.requestID)) continue
      ids.add(request.requestID)
      if (!previous.has(request.requestID)) fresh.push({ kind, request })
    }
  }
  return { fresh, ids }
}

/** "market.app is asking to spend 2,000 sats" and the like. Clicking just brings the window (the prompt is open). */
export function approvalNotice({ kind, request }: FreshApproval, format: (sats: number) => string): OsNotice {
  const app = appLabel(request.originator)
  const withApp = (key: string, params: Record<string, string | number> = {}): NoticeText => app ? { key, params: { app, ...params } } : { key: `${key}_unknown`, params }
  let body: NoticeText
  if (kind === 'spending') {
    const amount = Number(request.authorizationAmount)
    const limit = request.description === 'Increase spending limit' || request.description === 'Create a spending limit'
    body = Number.isSafeInteger(amount) && amount > 0
      ? withApp(limit ? 'notify_approval_limit' : 'notify_approval_spend', { amount: format(amount) })
      : withApp('notify_approval_generic')
  } else if (kind === 'certificate' || (kind === 'protocol' && request.type === 'identity')) {
    body = withApp('notify_approval_identity')
  } else if (kind === 'basket' || (kind === 'protocol' && request.type === 'basket')) {
    body = withApp('notify_approval_tokens')
  } else if (kind === 'group') {
    body = withApp('notify_approval_group')
  } else {
    body = withApp('notify_approval_generic')
  }
  return { tag: 'approval', title: { key: 'notify_approval_title' }, body }
}

// ---- Payments received -----------------------------------------------------------------------

export type PaymentArrival = { amount: number; from: string; pending?: boolean }

export function paymentNotice(p: { amount: number; from?: string; count?: number; pending?: boolean }, format: (sats: number) => string): OsNotice {
  const amount = format(p.amount)
  const base = { title: { key: 'notify_payment_title' }, route: PAYMENTS_RECEIVE_ROUTE }
  if (p.pending) return { ...base, tag: 'payment-pending', body: { key: 'notify_paid_pending', params: { amount } } }
  if ((p.count ?? 1) > 1) return { ...base, tag: 'payment', silent: true, body: { key: 'notify_paid_several', params: { amount, count: p.count! } } }
  if (p.from) return { ...base, tag: 'payment', body: { key: 'notify_paid_by', params: { name: p.from, amount } } }
  return { ...base, tag: 'payment', body: { key: 'notify_paid', params: { amount } } }
}

/**
 * One notification per payment, and a burst folds into one: the first arrival is shown at once
 * ("Alice paid you 2,000 sats"); arrivals within `windowMs` of it replace it with a summary
 * ("You received 12,000 sats from 3 payments"). A payment not yet in the wallet gets its own.
 */
export function createPaymentNotifier(show: (notice: OsNotice) => void, format: (sats: number) => string, windowMs = 10_000): { push(p: PaymentArrival): void; flush(): void } {
  let open: { count: number; total: number } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    open = null
  }
  return {
    push(p) {
      if (!Number.isSafeInteger(p.amount) || p.amount <= 0) return
      if (p.pending) { show(paymentNotice({ amount: p.amount, from: p.from, pending: true }, format)); return }
      if (open) {
        open.count++
        open.total += p.amount
        show(paymentNotice({ amount: open.total, count: open.count }, format))
        return
      }
      open = { count: 1, total: p.amount }
      timer = setTimeout(flush, windowMs)
      show(paymentNotice({ amount: p.amount, from: p.from }, format))
    },
    flush,
  }
}

// ---- Payment requests ------------------------------------------------------------------------

export type RequestLike = { messageId: string; sender: string; amount: number }

/**
 * Requests not seen before. The first listing (`seen` null) only sets what has been seen: requests
 * already waiting when the wallet opened are not news. Ids no longer listed (paid, declined,
 * expired) are forgotten.
 */
export function freshPaymentRequests<T extends RequestLike>(seen: ReadonlySet<string> | null, list: readonly T[]): { fresh: T[]; seen: Set<string> } {
  const next = new Set<string>()
  const fresh: T[] = []
  for (const request of list ?? []) {
    if (!request || typeof request.messageId !== 'string' || next.has(request.messageId)) continue
    next.add(request.messageId)
    if (seen && !seen.has(request.messageId)) fresh.push(request)
  }
  return { fresh, seen: next }
}

export function paymentRequestNotice(fresh: readonly { name: string; amount: number }[], format: (sats: number) => string): OsNotice | null {
  if (!fresh.length) return null
  const base = { tag: 'payment-request', title: { key: 'notify_request_title' }, route: PAYMENTS_ROUTE }
  if (fresh.length > 1) return { ...base, body: { key: 'notify_requests_several', params: { count: fresh.length } } }
  const [one] = fresh
  return Number.isSafeInteger(one.amount) && one.amount > 0
    ? { ...base, body: { key: 'notify_request_body', params: { name: one.name, amount: format(one.amount) } } }
    : { ...base, body: { key: 'notify_request_body_any', params: { name: one.name } } }
}
