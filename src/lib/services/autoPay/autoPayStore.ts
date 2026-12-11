/**
 * Auto-pay for the open wallet: which profile is open, whether apps are paused, one policy
 * (autoApprovePolicy.ts) per profile with its ledger in localStorage (autoPaySettings.ts), and
 * the event the app shows a quiet toast for (components/autoPay/AutoPayToasts.tsx).
 *
 * PermissionQueueManager.spendingAuthorizationCallback asks `tryAutoPay` before it queues a
 * payment prompt; a yes is recorded here first, then granted there as "Just this payment".
 */
import { Utils } from '@bsv/sdk'
import { createAutoApprovePolicy, sumLedgerByOriginator, type AutoApprovePolicy } from './autoApprovePolicy'
import {
  AUTO_PAY_CHANGED_EVENT, AUTO_PAY_COOLDOWN_MS, AUTO_PAY_DAILY_CAP_SATS, autoPayHost, autoPayThreshold,
  readAutoPay, saveLedger, setAutoPayThreshold, setSiteLimit, siteLimit, type AutoPayStorage,
} from './autoPaySettings'
import { decideAutoPay, isFirstPayment, paymentWarns, type AutoPayReason } from './autoPayDecision'
import { approvedSites, getSiteHistory } from '../../components/permissions/approvalHistory'
import { findLookalikeSite, knownSiteHosts } from '../../components/permissions/lookalikeSite'
import { isBlockedNow } from '../../components/permissions/blockedApps'
import { isInsecureOrigin } from '../../components/permissions/site'
import { readPaymentAuth, requiresPaymentAuth } from '../paymentAuth/paymentAuth'

/** Fired on window for each payment that went out on its own: detail { originator, satoshis }. */
export const AUTO_PAID_EVENT = 'auto-paid'

export interface AutoPayProfile { identityKey?: string; id?: number[] }

let profileProvider: () => AutoPayProfile | null | undefined = () => null

/** Where the open profile comes from; read on every request, so a profile switch is followed at once. */
export function setAutoPayProfile (provider: () => AutoPayProfile | null | undefined): void {
  profileProvider = provider
  watchBridgePaused()
}

function profile (): AutoPayProfile | null {
  try { return profileProvider() || null } catch { return null }
}

export function storage (): AutoPayStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function announce (): void {
  try { window.dispatchEvent(new CustomEvent(AUTO_PAY_CHANGED_EVENT)) } catch { /* no window (tests) */ }
}

// ---- Pause apps (electron/bridgeControl.ts) ----------------------------------------------------

let bridgePaused: boolean | null = null
let watching = false

/** Follows Pause apps from main. Until its first answer, nothing is auto-paid. */
export function watchBridgePaused (): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  const bridge = (window as any).electronAPI?.bridge as { onPausedChange: (cb: (paused: boolean) => void) => void; getPaused: () => Promise<boolean> } | undefined
  // Outside the desktop app there is no bridge to pause.
  if (!bridge) { bridgePaused = false; return }
  try { bridge.onPausedChange(value => { bridgePaused = value === true }) } catch { /* stays unknown */ }
  void bridge.getPaused().then(value => { bridgePaused = value === true }).catch(() => { /* unknown: asks */ })
}

// ---- Policies, per profile ---------------------------------------------------------------------

const policies = new Map<string, AutoApprovePolicy>()

function policyFor (identityKey: string): AutoApprovePolicy {
  let policy = policies.get(identityKey)
  if (!policy) {
    policy = createAutoApprovePolicy({
      now: () => Date.now(),
      threshold: () => autoPayThreshold(readAutoPay(storage(), identityKey)),
      thresholdFor: originator => siteLimit(readAutoPay(storage(), identityKey), originator),
      cooldownMs: AUTO_PAY_COOLDOWN_MS,
      dailyCapSats: AUTO_PAY_DAILY_CAP_SATS,
    })
    policy.loadLedger(readAutoPay(storage(), identityKey).ledger)
    policies.set(identityKey, policy)
  }
  return policy
}

const historyScope = (id: number[] | undefined): string => {
  try { return id?.length ? Utils.toBase64(id) : '' } catch { return '' }
}

export interface AutoPayRequest {
  requestID?: string
  originator?: string
  reason?: string
  renewal?: boolean
  spending?: { satoshis?: number; lineItems?: unknown }
}

/**
 * Whether this payment request goes out on its own. On a yes it is already counted (ledger,
 * cooldown) and announced; the caller grants it as "Just this payment". Never throws.
 */
export function tryAutoPay (request: AutoPayRequest): { pay: boolean; reason: AutoPayReason | 'no-profile' | null } {
  try {
    const open = profile()
    const identityKey = open?.identityKey
    const host = autoPayHost(request.originator)
    if (!identityKey || !host) return { pay: false, reason: 'no-profile' }
    const satoshis = Number(request.spending?.satoshis)
    const store = storage()
    const scope = historyScope(open?.id)
    const history = store ? getSiteHistory(store, scope, request.originator) : null
    // Compared with the sites approved before (the prompt also checks the app directory once it loads).
    const lookalike = !!findLookalikeSite(request.originator || '', knownSiteHosts(store ? approvedSites(store, scope) : [], []))
    const auth = readPaymentAuth(store, identityKey)
    const policy = policyFor(identityKey)
    const decision = decideAutoPay({
      satoshis,
      description: request.reason,
      renewal: request.renewal,
      blocked: isBlockedNow(request.originator),
      paused: bridgePaused,
      firstPayment: isFirstPayment(history),
      warns: paymentWarns({ history, satoshis, insecure: isInsecureOrigin(request.originator), lookalike, lineItems: request.spending?.lineItems }),
      paymentAuthRequired: requiresPaymentAuth({ ...auth, satoshis }),
      policy: () => policy.shouldAutoApprove({ originator: host, satoshis }),
    })
    if (!decision.pay) return decision
    const at = Date.now()
    policy.record({ originator: host, satoshis, at })
    saveLedger(store, identityKey, policy.getLedger(), at)
    announce()
    try { window.dispatchEvent(new CustomEvent(AUTO_PAID_EVENT, { detail: { originator: request.originator, satoshis } })) } catch { /* no window (tests) */ }
    return decision
  } catch (error) {
    console.warn('[autoPay] asking instead:', error)
    return { pay: false, reason: 'no-profile' }
  }
}

// ---- What the settings screens read and write -------------------------------------------------

/** The profile's wallet-wide most per payment (0 = always ask). */
export function readThresholdNow (identityKey: string | undefined): number {
  return autoPayThreshold(readAutoPay(storage(), identityKey || ''))
}

export function writeThresholdNow (identityKey: string | undefined, sats: number): void {
  if (!identityKey) return
  setAutoPayThreshold(storage(), identityKey, sats)
  announce()
}

/** An app's override: undefined follows the wallet-wide choice, 0 always asks. */
export function readSiteLimitNow (identityKey: string | undefined, originator: string | undefined): number | undefined {
  return siteLimit(readAutoPay(storage(), identityKey || ''), originator)
}

export function writeSiteLimitNow (identityKey: string | undefined, originator: string | undefined, limit: number | undefined): void {
  if (!identityKey) return
  setSiteLimit(storage(), identityKey, originator, limit)
  announce()
}

/** Sats auto-paid to the app (by host) in the last 24 hours. */
export function autoPaidLast24h (identityKey: string | undefined, originator: string | undefined, now = Date.now()): number {
  const host = autoPayHost(originator)
  if (!identityKey || !host) return 0
  const policy = policies.get(identityKey)
  const ledger = policy ? policy.getLedger() : readAutoPay(storage(), identityKey, now).ledger
  return sumLedgerByOriginator(ledger, now).get(host) ?? 0
}
