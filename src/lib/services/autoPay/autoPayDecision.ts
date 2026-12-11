/**
 * Whether an app's payment request goes out on its own (auto-pay) or shows the payment prompt.
 *
 * Auto-pay only ever answers a request that would otherwise show the prompt, and only the way
 * "Just this payment" does (an ephemeral grant): it never sets or raises a monthly limit. It
 * asks instead when any of these hold, in this order:
 *
 *   not-payment   a request to set or raise a monthly limit, not a payment
 *   renewal       the app's monthly limit ran out: the person chose that ceiling, so ask
 *   blocked       the app is blocked (requestGate denies it before this runs, checked again here)
 *   paused        apps are paused (or whether they are isn't known yet)
 *   first-payment the person never approved a payment for this site (or its history can't be
 *                 read): the first payment to a site is always their own choice
 *   warning       the prompt would warn: an unusually large payment for the app (approvalHistory),
 *                 an insecure http:// page, a look-alike address (lookalikeSite.ts), or money
 *                 the request doesn't explain (WhereItGoes)
 *   payment-auth  Touch ID for payments covers this amount: the check wins over auto-pay
 *   then the policy (autoApprovePolicy.ts): over-threshold, cooldown, daily-cap
 *
 * Pure: everything is passed in, so the order is tested directly (test/autoPayDecision.test.ts).
 */
import { spendRiskNote, type SiteHistory } from '../../components/permissions/approvalHistory'
import { buildSpendingBreakdown } from '../../components/SpendingAuthorizationHandler/spendingBreakdown'
import type { AutoApproveReason } from './autoApprovePolicy'

/** The descriptions SpendingAuthorizationList gives its limit requests (SpendingAuthorizationHandler reads the same). */
export const LIMIT_REQUEST_DESCRIPTIONS: readonly string[] = ['Increase spending limit', 'Create a spending limit']

export type AutoPayReason = 'not-payment' | 'renewal' | 'blocked' | 'paused' | 'first-payment' | 'warning' | 'payment-auth' | Exclude<AutoApproveReason, null>

export interface AutoPayInput {
  satoshis: number
  description?: string
  renewal?: boolean
  blocked: boolean
  /** apps are paused; null when not known yet (asks) */
  paused: boolean | null
  /** no payment for this site was approved before (see isFirstPayment) */
  firstPayment: boolean
  /** the prompt would show a warning (see paymentWarns) */
  warns: boolean
  /** Touch ID for payments covers this amount */
  paymentAuthRequired: boolean
  /** the policy's answer, asked only when everything above lets it through */
  policy: () => { approve: boolean; reason: AutoApproveReason }
}

export function decideAutoPay (input: AutoPayInput): { pay: boolean; reason: AutoPayReason | null } {
  const no = (reason: AutoPayReason) => ({ pay: false, reason })
  if (!(Number.isSafeInteger(input.satoshis) && input.satoshis > 0)) return no('over-threshold')
  if (input.description && LIMIT_REQUEST_DESCRIPTIONS.includes(input.description)) return no('not-payment')
  if (input.renewal) return no('renewal')
  if (input.blocked) return no('blocked')
  if (input.paused !== false) return no('paused')
  if (input.firstPayment) return no('first-payment')
  if (input.warns) return no('warning')
  if (input.paymentAuthRequired) return no('payment-auth')
  const decision = input.policy()
  return decision.approve ? { pay: true, reason: null } : no(decision.reason ?? 'over-threshold')
}

/**
 * Whether this would be the first payment the person approves for the site. Unknown history
 * counts as a first payment. A site that was among the apps before counting began
 * (`knownBefore`) counts too: its earlier answers are unknown.
 */
export function isFirstPayment (history: SiteHistory | null): boolean {
  return !history || !(history.spendApprovals > 0)
}

/**
 * Whether the payment prompt would warn: the risk note approvalHistory gives it (a large first
 * payment, or much larger than the app's largest), a plain http:// page, an address that looks
 * like another site's (LookalikeSiteWarning), or part of the total the request doesn't explain.
 */
export function paymentWarns (opts: { history: SiteHistory | null; satoshis: number; insecure: boolean; lookalike?: boolean; lineItems?: unknown }): boolean {
  if (opts.insecure || opts.lookalike) return true
  // No history to compare with (storage unreadable): ask.
  if (!opts.history) return true
  if (spendRiskNote(opts.history, opts.satoshis)?.tone === 'warning') return true
  try {
    // WhereItGoes draws nothing for a request without items, so there is nothing to flag then.
    const { rows, fee, unexplained } = buildSpendingBreakdown(opts.lineItems ?? [], opts.satoshis)
    if ((rows.length > 0 || fee != null) && unexplained > 0) return true
  } catch { return true }
  return false
}
