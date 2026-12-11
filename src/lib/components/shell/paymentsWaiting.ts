/**
 * The count on the menu's Payments item (after BSV Browser's Wallet badge for waiting payments):
 * payment requests waiting for an answer, plus saved and kept payments that need attention.
 * Read from what the app already holds; nothing here polls.
 *
 * - Saved payments (outbox.ts): payments to identities not yet delivered.
 * - Kept direct payments (directPayments.ts): received, not added, and flagged as needing attention.
 * - Message box payments the wallet couldn't take (MessageBoxAutoReceiver's failed records).
 * - Payment requests: the Payments page lists them from the message box while it's open and
 *   announces the count with {@link announcePaymentRequests}; the last count stays until the
 *   wallet or network changes.
 */

export const PAYMENT_REQUESTS_EVENT = 'payment-requests-changed'

export interface PaymentRequestsDetail {
  count: number
  /** the wallet identity and network the requests are for, when known */
  identity?: string
  chain?: string
  /** the first few requests (who asks, how much), for the tray's "Alice asks for 2,000 sats" */
  items?: { sender: string; amount: number }[]
}

/** For the Payments page: call after each listing of payment requests. */
export function announcePaymentRequests(detail: PaymentRequestsDetail): void {
  window.dispatchEvent(new CustomEvent<PaymentRequestsDetail>(PAYMENT_REQUESTS_EVENT, { detail }))
}

export function subscribePaymentRequests(fn: (detail: PaymentRequestsDetail) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<PaymentRequestsDetail>).detail
    if (detail && Number.isFinite(detail.count)) fn(detail)
  }
  window.addEventListener(PAYMENT_REQUESTS_EVENT, listener)
  return () => window.removeEventListener(PAYMENT_REQUESTS_EVENT, listener)
}

export function countWaiting({ requests = 0, outbox, kept, received }: {
  requests?: number
  outbox?: readonly { delivered: boolean }[] | null
  kept?: readonly { needsAttention?: unknown }[] | null
  received?: readonly { status: string }[] | null
}): number {
  const undelivered = (outbox ?? []).filter(row => !row.delivered).length
  const attention = (kept ?? []).filter(entry => !!entry.needsAttention).length
  const failed = (received ?? []).filter(record => record.status === 'failed').length
  return Math.max(0, Math.floor(requests)) + undelivered + attention + failed
}

/**
 * The count of the last announcement, if it is for this wallet and network (0 otherwise).
 * Checked when read, not when it arrives, so an announcement that lands before the menu knows
 * the wallet's identity still counts once it does.
 */
export function requestsFor(detail: PaymentRequestsDetail | null, identity: string, chain: string): number {
  if (!detail) return 0
  if (detail.identity && identity && detail.identity !== identity) return 0
  if (detail.chain && detail.chain !== chain) return 0
  return detail.count
}
