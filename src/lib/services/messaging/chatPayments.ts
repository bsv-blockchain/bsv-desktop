/**
 * Payments made from a chat, and their cards in it (desktop only; the phone has its own).
 *
 * - Arming: a chat opens the Pay screen with a nonce (`payInChat`, `&ctx=`). When that screen saves
 *   the payment to the outbox (before it's broadcast), it takes the armed chat (`takeChatPayment`)
 *   and keeps it on the payment's row: the chat, and for a command its verb, the message it binds
 *   or pays, the memo and how the recipient reads in the line.
 * - Cards: once a row is delivered (on the first try, or later from Saved payments, through the
 *   message box or directly), its card goes into the chat (`postChatCards`), and the row is marked
 *   `carded`. A card that can't go yet stays due: it's tried again when asked to, and whenever
 *   Messages opens. So a payment that was paid always gets its card, and a paid request stops
 *   showing Pay.
 */
import type { ChatPaymentRef, OutgoingPayment } from '../../pages/Dashboard/Payments/messageBoxPayments'
import { commandLine } from './commands'
import { CHAT_ID } from './shelf'

/** A payment started by a chat command (BRC-218): what its card carries, and how its line reads. */
export interface PayCommand {
  verb: 'pay' | 'tip'
  /** a /tip: the message it tips */
  bound?: string
  /** paying a payment request: the request message's id */
  for?: string
  memo?: string
  /** the recipient as the line shows them ("@Alice") */
  label: string
}

/** How long an opened Pay screen stays tied to its chat. */
const ARMED_MS = 30 * 60_000

let armed: { chat: string; recipient: string; until: number; ctx: string; command?: PayCommand } | null = null

/**
 * Arms a chat payment: the Pay screen opened with this nonce (`&ctx=`) ties the next payment it
 * saves to that person, in the next half hour, to `chat`. Returns the nonce.
 */
export function payInChat (chat: string, recipient: string, command?: PayCommand, random: (n: number) => Uint8Array = n => crypto.getRandomValues(new Uint8Array(n)), now = Date.now()): string {
  const ctx = Array.from(random(12), b => b.toString(16).padStart(2, '0')).join('')
  armed = { chat, recipient: recipient.toLowerCase(), until: now + ARMED_MS, ctx, ...(command ? { command } : {}) }
  return ctx
}

/** Messages is open again and nothing was saved: the Pay screen was left, so no later payment belongs to the chat. */
export function abandonPayInChat () { armed = null }

/**
 * The chat a payment being saved belongs to: only the one the Pay screen with nonce `ctx` was armed
 * for, to the same person, in time. Taken: one arming, one payment.
 */
export function takeChatPayment (ctx: string, recipient: string, now = Date.now()): ChatPaymentRef | undefined {
  const a = armed
  if (!a || !ctx || a.ctx !== ctx || a.until < now || a.recipient !== recipient.toLowerCase()) return undefined
  armed = null
  const c = a.command
  return { chat: a.chat, ctx, ...(c ? { verb: c.verb, label: c.label, ...(c.bound ? { bound: c.bound } : {}), ...(c.for ? { for: c.for } : {}), ...(c.memo ? { memo: c.memo } : {}) } : {}) }
}

/** The request an armed Pay screen would pay (its chat and message), checked again just before paying. */
export function armedRequest (ctx: string, now = Date.now()): { chat: string; for: string } | undefined {
  const a = armed
  return a && ctx && a.ctx === ctx && a.until >= now && a.command?.for ? { chat: a.chat, for: a.command.for } : undefined
}

const REF = /^[0-9A-Za-z_-]{1,200}$/

/** A row's chat, as kept: a chat id, a known verb, ids that are ids. Anything else isn't a chat payment. */
export function chatOf (row: Pick<OutgoingPayment, 'chat'>): ChatPaymentRef | undefined {
  const c = row.chat
  if (!c || typeof c !== 'object' || typeof c.chat !== 'string' || !CHAT_ID.test(c.chat)) return undefined
  if (c.verb !== undefined && c.verb !== 'pay' && c.verb !== 'tip') return undefined
  if ((c.bound !== undefined && !REF.test(String(c.bound))) || (c.for !== undefined && !REF.test(String(c.for)))) return undefined
  return c
}

/** Delivered payments made from a chat whose card isn't in the chat yet. */
export const cardsDue = (rows: readonly OutgoingPayment[] | null): OutgoingPayment[] =>
  (rows ?? []).filter(row => row.delivered && !chatOf(row)?.carded && !!chatOf(row))

/** The card's text: a command's line ("/pay @Alice 1,000 sats lunch"), else `plain` (the app's "Paid 1,000 sats"). */
export function cardBody (row: Pick<OutgoingPayment, 'amount' | 'chat'>, plain: string): string {
  const c = chatOf(row)
  return c?.verb ? commandLine(c.verb, [c.label, `${row.amount.toLocaleString('en-US')} ${row.amount === 1 ? 'sat' : 'sats'}`, c.memo]) : plain
}

export interface CardDeps {
  /** the outbox as stored now */
  rows: readonly OutgoingPayment[] | null
  /** where the chat stands on this device (undefined: not here) */
  chatState: (chat: string) => string | undefined
  send: (chat: string, card: { sats: number; txid: string; to: string; verb?: 'pay' | 'tip'; bound?: string; for?: string; memo?: string }, body: string) => Promise<void>
  bodyOf: (row: OutgoingPayment) => string
  /** the card is in the chat (or can never go: the chat was left): stop trying */
  markCarded: (txid: string) => void
  failed: (row: OutgoingPayment, error: unknown) => void
  /** txids being posted now (shared between calls, so two calls never post one twice) */
  posting: Set<string>
}

/** Posts the cards that are due. Returns how many went. */
export async function postChatCards (d: CardDeps): Promise<number> {
  let sent = 0
  for (const row of cardsDue(d.rows)) {
    const c = chatOf(row)!
    if (d.posting.has(row.txid)) continue
    const state = d.chatState(c.chat)
    // Left or turned down: there's no chat to put it in any more.
    if (state === 'left' || state === 'declined') { d.markCarded(row.txid); continue }
    d.posting.add(row.txid)
    try {
      await d.send(c.chat, { sats: row.amount, txid: row.txid, to: row.recipient, ...(c.verb ? { verb: c.verb } : {}), ...(c.bound ? { bound: c.bound } : {}), ...(c.for ? { for: c.for } : {}), ...(c.memo ? { memo: c.memo } : {}) }, d.bodyOf(row))
      d.markCarded(row.txid)
      sent++
    } catch (error) {
      d.failed(row, error)
    } finally {
      d.posting.delete(row.txid)
    }
  }
  return sent
}
