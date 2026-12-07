/**
 * What can be done about a payment that hasn't gone through, from the payment itself (as Phantom
 * and Rabby do): send it to the network again, or cancel it. Pure, so Activity's details sheet and
 * Settings → Wallet diagnosis agree on which payments get which button (test/stuckPayment.test.ts).
 *
 * The wallet's statuses (wallet-toolbox), and what each allows:
 *   unsigned     made but never signed                       → Cancel
 *   nosend       signed, kept back on purpose (not sent)     → Cancel
 *   unprocessed  signed, waiting to be sent                  → Cancel; Send again once it has waited
 *   sending      being sent (a broadcast that didn't get     → Send again once it has waited
 *                through is retried in this state)
 *   unproven     accepted by the network, not in a block yet → Send again once it has waited long
 *   completed    in a block                                  → nothing
 *   failed       refused, or cancelled: the money is back    → nothing
 *
 * Cancel is abortAction, which takes exactly unsigned, nosend and unprocessed (it refuses sending,
 * unproven, completed and failed: once a payment may have reached the network, cancelling it here
 * could leave the wallet believing it has money it has spent). Send again posts the same signed
 * payment again (electron/storage.ts, `rebroadcastAction`), so it never pays twice. A failed
 * payment is not offered either: the wallet has already put its money back, and if the network
 * had refused it (spent twice, invalid) sending it again would be refused the same way.
 *
 * Only for the user's own outgoing payments, and only with a transaction ID to name it by.
 */

/** Statuses abortAction accepts: never signed, kept back, or signed but not yet sent. */
export const CANCELLABLE_STATUSES: readonly string[] = ['unsigned', 'nosend', 'unprocessed']

/** Signed payments that may not have reached the network (or a block) yet, and how long each waits first. */
export const RESEND_AFTER_MS: Readonly<Record<string, number>> = {
  unprocessed: 2 * 60_000,
  sending: 2 * 60_000,
  // Accepted, so give it a few blocks' time before suggesting it got lost.
  unproven: 30 * 60_000,
}

/** The statuses Settings → Wallet diagnosis lists as needing attention. */
export const PROBLEM_STATUSES: readonly string[] = ['failed', 'unsigned', 'unprocessed', 'nosend']

/** Whether abortAction would take a payment in this status. */
export function canCancelStatus(status: string | undefined): boolean {
  return !!status && CANCELLABLE_STATUSES.includes(status)
}

export type StuckPaymentInput = {
  status?: string
  isOutgoing?: boolean
  txid?: string
  /** When it was made (ms since 1970), if known. Unknown counts as old enough. */
  time?: number
}

export type StuckPaymentActions = { resend: boolean; cancel: boolean }

/** Which of Send again and Cancel payment to offer for this action, at `now`. */
export function stuckPaymentActions(action: StuckPaymentInput, now: number = Date.now()): StuckPaymentActions {
  const none = { resend: false, cancel: false }
  if (!action.isOutgoing || !action.txid || !action.status) return none
  const wait = RESEND_AFTER_MS[action.status]
  const age = typeof action.time === 'number' && Number.isFinite(action.time) ? now - action.time : Infinity
  return {
    resend: wait !== undefined && age >= wait,
    cancel: canCancelStatus(action.status),
  }
}

/** What the main process reports after sending a payment again (electron/storage.ts). */
export type ResendOutcome = 'sent' | 'doubleSpend' | 'refused' | 'offline' | 'unavailable'

/** The translation key telling people how sending again went. */
export function resendOutcomeKey(outcome: unknown): string {
  switch (outcome) {
    case 'sent': return 'stuck_resend_sent'
    case 'doubleSpend': return 'stuck_resend_double_spend'
    case 'refused': return 'stuck_resend_refused'
    case 'offline': return 'stuck_resend_offline'
    default: return 'stuck_resend_unavailable'
  }
}

/** What abortAction answered, in the sheet's terms (the BRC-177 answers come back as `__abortAction`). */
export type CancelOutcome = 'cancelled' | 'pending' | 'too-late'

export function cancelOutcome(result: unknown): CancelOutcome {
  const r = (result ?? {}) as { aborted?: unknown; __abortAction?: unknown }
  if (r.aborted === true || r.__abortAction === 'brc177-cancelled') return 'cancelled'
  if (r.__abortAction === 'brc177-target-protected') return 'too-late'
  if (typeof r.__abortAction === 'string') return 'pending'
  return 'cancelled'
}
