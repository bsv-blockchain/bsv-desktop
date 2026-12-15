/**
 * Paying a wallet identity: live (direct) first, the message box second. The user never picks
 * a route; when the live attempt stopped before anything was made (a {@link NotSentError}
 * whose dial failed because the recipient is offline, not receiving, or the link did not come
 * up), the page asks before sending it to their message box instead. One payment is always
 * one transaction: a failure after the payment was made is never offered the fallback, since
 * that would build a second one (it stays in Saved payments for a retry).
 */
import { NotSentError } from './directPayments'

/** Why the live attempt stopped before anything was made, so the message box is offered. */
export type FallbackReason = 'offline' | 'link_failed' | 'too_large'

export const NETWORK_FAILED = "Couldn't reach the payment network. Check your connection."

export type PayOutcome =
  | { kind: 'paid_live'; ackStatus: string }
  | { kind: 'paid_messagebox' }
  | { kind: 'ask_fallback'; reason: FallbackReason }
  | { kind: 'failed'; message: string }

export const INSUFFICIENT_FUNDS = 'Not enough in your wallet for this payment and its fee.'

/**
 * The wallet could not fund the payment: WERR_INSUFFICIENT_FUNDS, by its code or name, or by
 * its message, since only the message crosses IPC from local storage ("Storage method
 * createAction failed: Insufficient funds in the available inputs…").
 */
export function isInsufficientFunds(error: unknown): boolean {
  const e = error as { code?: unknown; name?: unknown; message?: unknown } | null
  if (!e || typeof e !== 'object') return false
  if (e.code === 'WERR_INSUFFICIENT_FUNDS' || e.name === 'WERR_INSUFFICIENT_FUNDS') return true
  return typeof e.message === 'string' && /WERR_INSUFFICIENT_FUNDS|insufficient funds/i.test(e.message)
}

/**
 * What the page says when sending failed: plain copy for a known cause (the library's detail
 * goes to the console), else the error's own message.
 */
export function sendErrorMessage(error: unknown): string {
  if (isInsufficientFunds(error)) {
    console.error('[Payments] Payment failed for lack of funds:', error)
    return INSUFFICIENT_FUNDS
  }
  return (error instanceof Error && error.message) || 'Couldn\'t send the payment.'
}

const messageOf = sendErrorMessage

/**
 * Runs `direct` when given, else `messageBox`. A direct attempt that could not reach the
 * recipient asks for the message box fallback when `messageBox` is given; the caller runs it
 * after the user agrees (call again without `direct`).
 */
export async function payIdentity(o: {
  direct?: () => Promise<{ ackStatus: string }>
  messageBox?: () => Promise<void>
  /** Who is being paid, for the message when there is no message box to fall back to. */
  name?: string
}): Promise<PayOutcome> {
  if (o.direct) {
    try {
      const { ackStatus } = await o.direct()
      return { kind: 'paid_live', ackStatus }
    } catch (error) {
      if (!(error instanceof NotSentError)) return { kind: 'failed', message: messageOf(error) }
      switch (error.failure) {
        case 'offline':
        case 'not_receiving':
          if (o.messageBox) return { kind: 'ask_fallback', reason: 'offline' }
          return { kind: 'failed', message: `${o.name || 'The recipient'} isn't online right now. Nothing was spent. To pay people who are offline, set it up in Wallet settings.` }
        case 'link_failed':
          if (o.messageBox) return { kind: 'ask_fallback', reason: 'link_failed' }
          return { kind: 'failed', message: `Couldn't connect to ${o.name || 'the recipient'} directly. Nothing was spent.` }
        case 'too_large':
          if (o.messageBox) return { kind: 'ask_fallback', reason: 'too_large' }
          return { kind: 'failed', message: messageOf(error) }
        case 'network':
          return { kind: 'failed', message: NETWORK_FAILED }
        default:
          return { kind: 'failed', message: messageOf(error) }
      }
    }
  }
  if (!o.messageBox) return { kind: 'failed', message: 'To pay someone by name, set it up in Wallet settings first. You can still pay a BSV address.' }
  try {
    await o.messageBox()
    return { kind: 'paid_messagebox' }
  } catch (error) {
    return { kind: 'failed', message: messageOf(error) }
  }
}

/** The fallback prompt for `reason`, naming the recipient. */
export function fallbackPrompt(reason: FallbackReason, name: string): string {
  switch (reason) {
    case 'offline': return `${name} isn't online right now. Send it for later? They'll get it next time they open their wallet.`
    case 'too_large': return `This payment is too large to send live (over 1 MB). Send it for later instead? ${name} gets it next time they open their wallet. Nothing has been spent yet.`
    default: return `Couldn't connect to ${name} directly. Send it for later instead? They'll get it next time they open their wallet.`
  }
}
