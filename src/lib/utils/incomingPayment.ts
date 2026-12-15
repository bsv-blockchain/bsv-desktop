/**
 * Whether this wallet received a payment from a given person, from its own records (no network
 * guesses): a chat's payment card from someone else is believed only once this says yes
 * (Messages' `verifyPayment`, and the CLI).
 *
 * Two of the wallet's own records have to agree:
 * - the action: an incoming transaction with that txid, settled or on its way to being proven,
 *   that added at least the amount to this wallet. listActions can't ask for one transaction by
 *   ID, so the most recent actions are read in pages, newest first (`recentActions`). Wallets list
 *   in different orders (the toolbox oldest first, others newest first), so the order is read from
 *   the actions' times where the wallet gives them.
 * - who paid: when the wallet takes in a BRC-29 payment (internalizeAction, "wallet payment") it
 *   keeps the payer's identity key on each output it adds (wallet-toolbox `senderIdentityKey`,
 *   storage/methods/internalizeActionCore). That field isn't in listActions or listOutputs, so
 *   it's read with the wallet's own storage lookup (`records.outputsOf`, the toolbox's
 *   WalletStorageManager.findOutputs, scoped to this wallet's user). The outputs paid by `from`
 *   must add up to at least the amount.
 *
 * Anything else is a no: no payer given, no records to read, outputs with no payer recorded (a
 * basket insertion, a payment to a legacy address, whose "sender" is a placeholder key anyone
 * could claim), a payer that isn't `from`, or no answer in time. A no leaves the card "says they
 * paid", and it's checked again later.
 *
 * `after` (ISO): the card pays a payment request made then. Only outputs the wallet took in after
 * it count (with a few minutes' leeway for clocks), so an older payment from the same person, made
 * for something else, can't settle a newer request. An output with no time recorded doesn't count.
 */
import type { WalletInterface, WalletAction } from '@bsv/sdk'

const TXID = /^[0-9a-f]{64}$/i
const PERSON = /^0[23][0-9a-f]{64}$/i
/** States of a received transaction that count: it's in the wallet and isn't failing. */
const SETTLED = new Set<WalletAction['status']>(['completed', 'unproven'])
/**
 * The public key of private key 1. Payments to a legacy address are taken in with it as their
 * "sender" (Payments/AddressReceive), and anyone can hold it, so it never confirms a payer.
 */
export const PLACEHOLDER_SENDER = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'

/** The action pays this wallet at least `sats`. */
export const pays = (action: Pick<ActionLike, 'isOutgoing' | 'satoshis' | 'status'>, sats: number): boolean =>
  !action.isOutgoing && Number.isSafeInteger(action.satoshis) && action.satoshis >= sats && SETTLED.has(action.status)

/** One stored output: who paid it, how much, and when the wallet took it in (the toolbox's `created_at`). */
export interface PaymentOutput { senderIdentityKey?: string | null; satoshis?: number | null; created_at?: Date | string | number | null }

/** This wallet's stored outputs of a transaction, with who paid each (the toolbox's findOutputs rows). */
export interface PaymentRecords {
  outputsOf: (txid: string) => Promise<PaymentOutput[]>
}

/** How far the wallet's clock may be behind the one that stamped the request (a remote wallet's server). */
export const AFTER_LEEWAY_MS = 10 * 60_000

const takenInAt = (o: PaymentOutput): number => {
  const raw = o.created_at
  if (raw === undefined || raw === null) return NaN
  return raw instanceof Date ? raw.getTime() : new Date(raw).getTime()
}

/**
 * What `from` paid this wallet in those outputs, by the wallet's own records (0 when it can't say).
 * `afterMs`: only outputs taken in at or after this time count.
 */
export function paidBy (outputs: PaymentOutput[], from: string, afterMs?: number): number {
  const who = from.toLowerCase()
  if (!PERSON.test(who) || who === PLACEHOLDER_SENDER) return 0
  let sum = 0
  for (const o of outputs) {
    if (typeof o.senderIdentityKey !== 'string' || o.senderIdentityKey.toLowerCase() !== who) continue
    if (afterMs !== undefined && !(takenInAt(o) >= afterMs)) continue
    if (Number.isSafeInteger(o.satoshis) && (o.satoshis as number) > 0) sum += o.satoshis as number
  }
  return sum
}

/** The slice of an action read here; `created_at` only where the wallet adds it (the SDK's WalletAction has none). */
export type ActionLike = Pick<WalletAction, 'txid' | 'satoshis' | 'status' | 'isOutgoing'> & { created_at?: string | number | Date | null }

const actionTime = (a: ActionLike | undefined): number => {
  const raw = a?.created_at
  if (raw === undefined || raw === null) return NaN
  return raw instanceof Date ? raw.getTime() : new Date(raw).getTime()
}

/**
 * The most recent `recent` actions (all labels), read in pages and stopping once `stopWhen` says
 * so. Which end is newest comes from the first and last actions' times. When the wallet gives no
 * times, the end of the list is read first (the toolbox lists oldest first, so that's the newest),
 * then the start (a wallet that lists newest first).
 */
export async function recentActions (
  wallet: Pick<WalletInterface, 'listActions'>,
  originator: string,
  opts: { recent?: number; page?: number; stopWhen?: (action: ActionLike) => boolean } = {},
): Promise<ActionLike[]> {
  const { recent = 500, page = 100, stopWhen } = opts
  const first = await wallet.listActions({ labels: [], limit: 1, offset: 0 }, originator)
  const total = first.totalActions
  const out: ActionLike[] = []
  const seen = new Set<string>()
  /** Reads [from, to) in pages, front to back or back to front; true once `stopWhen` holds. */
  const read = async (from: number, to: number, backwards: boolean): Promise<boolean> => {
    for (let done = 0; done < to - from;) {
      const size = Math.min(page, to - from - done)
      const offset = backwards ? to - done - size : from + done
      const result = await wallet.listActions({ labels: [], limit: size, offset }, originator)
      const actions = result.actions as ActionLike[]
      if (!actions.length) return false
      for (const action of backwards ? [...actions].reverse() : actions) {
        const key = action.txid || `${offset}:${out.length}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(action)
        if (stopWhen?.(action)) return true
      }
      done += size
    }
    return false
  }
  if (total <= 0) return out
  if (total <= recent) { await read(0, total, true); return out }
  const last = (await wallet.listActions({ labels: [], limit: 1, offset: total - 1 }, originator)).actions[0] as ActionLike | undefined
  const head = actionTime(first.actions[0] as ActionLike | undefined)
  const tail = actionTime(last)
  if (head > tail) await read(0, recent, false)
  else if (tail > head) await read(total - recent, total, true)
  else if (!(await read(total - recent, total, true))) await read(0, recent, false)
  return out
}

export async function walletReceived (
  wallet: Pick<WalletInterface, 'listActions'> | undefined,
  originator: string,
  payment: { txid: string; sats: number; from?: string; after?: string },
  opts: { recent?: number; page?: number; timeoutMs?: number; records?: PaymentRecords } = {},
): Promise<boolean> {
  const { recent = 500, page = 100, timeoutMs = 8000, records } = opts
  if (!wallet || !records || !TXID.test(payment.txid) || !Number.isSafeInteger(payment.sats) || payment.sats <= 0) return false
  if (!payment.from || !PERSON.test(payment.from) || payment.from.toLowerCase() === PLACEHOLDER_SENDER) return false
  const afterMs = payment.after === undefined ? undefined : Date.parse(payment.after) - AFTER_LEEWAY_MS
  if (afterMs !== undefined && !Number.isFinite(afterMs)) return false
  const txid = payment.txid.toLowerCase()
  const from = payment.from
  const look = async (): Promise<boolean> => {
    const matches = (a: ActionLike) => a.txid?.toLowerCase() === txid
    const found = (await recentActions(wallet, originator, { recent, page, stopWhen: matches })).find(matches)
    if (!found || !pays(found, payment.sats)) return false
    // Who paid, as the wallet recorded it when it took the payment in.
    return paidBy(await records.outputsOf(txid), from, afterMs) >= payment.sats
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs) })
  try { return await Promise.race([look().catch(() => false), late]) } finally { clearTimeout(timer) }
}
