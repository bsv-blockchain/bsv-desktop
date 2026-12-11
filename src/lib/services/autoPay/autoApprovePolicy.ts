/**
 * Auto-pay accounting, ported nearly verbatim from BSV Browser mobile
 * (@bsv/expo-wallet-toolbox core/services/autoApprovePolicy.ts).
 *
 * A per-originator cooldown (so apps don't throttle each other) plus a global
 * rolling 24h cap across every originator (so no app, or set of apps, can
 * auto-pay an unbounded total). A ledger entry records every payment that was
 * actually auto-paid, so the cap can be computed and pruned.
 *
 * Pure and dependency-injected (no storage, no Date.now()) so it is unit tested
 * deterministically (test/autoApprovePolicy.test.ts); autoPayStore.ts wires the
 * ledger to localStorage, per profile.
 */

const DAY_MS = 24 * 60 * 60 * 1000

export type AutoApproveReason = 'over-threshold' | 'cooldown' | 'daily-cap' | null

export interface AutoApproveDecision {
  approve: boolean
  reason: AutoApproveReason
}

export interface AutoApproveLedgerEntry {
  originator: string
  satoshis: number
  at: number
}

export interface AutoApprovePolicyDeps {
  /** Current time, ms since epoch. Injected so tests can control the clock. */
  now: () => number
  /** Read fresh on every decision, matching the existing threshold-read-per-request behaviour. */
  threshold: () => number
  /**
   * Optional per-originator override of `threshold`, read fresh on every
   * decision. A number replaces the global threshold for that originator
   * (0 = never auto-approve, always ask); `undefined` falls back to
   * `threshold()`. The per-originator cooldown and the global daily cap still
   * apply on top of an override, so a site limit can never raise the total.
   */
  thresholdFor?: (originator: string) => number | undefined
  /** Minimum ms between two auto-approvals for the SAME originator. */
  cooldownMs: number
  /** Global rolling-24h cumulative cap on auto-approved satoshis, across every originator. */
  dailyCapSats: number
}

export interface AutoApprovePolicy {
  /** Decide whether to auto-approve, WITHOUT recording anything. */
  shouldAutoApprove(args: { originator: string; satoshis: number }): AutoApproveDecision
  /** Record an approval that was actually granted (call only when `shouldAutoApprove` said yes). */
  record(args: { originator: string; satoshis: number; at: number }): void
  /** Snapshot of the current (already-pruned as of last access) ledger, for persistence. */
  getLedger(): AutoApproveLedgerEntry[]
  /** Restore a ledger previously returned by `getLedger`, e.g. from localStorage at startup. */
  loadLedger(entries: AutoApproveLedgerEntry[]): void
  /** Satoshis auto-approved per originator within the rolling 24h window, as of `deps.now()`. */
  spentByOriginator(): Map<string, number>
}

/**
 * Satoshis auto-approved per originator within the rolling 24h window ending
 * at `now`. Pure: tolerates malformed entries (e.g. a hand-edited persisted
 * ledger) by skipping them.
 */
export function sumLedgerByOriginator(entries: readonly AutoApproveLedgerEntry[], now: number): Map<string, number> {
  const totals = new Map<string, number>()
  for (const entry of entries) {
    if (!entry || typeof entry.originator !== 'string' || !(entry.satoshis > 0)) continue
    if (!(now - entry.at < DAY_MS)) continue
    totals.set(entry.originator, (totals.get(entry.originator) ?? 0) + entry.satoshis)
  }
  return totals
}

export function createAutoApprovePolicy(deps: AutoApprovePolicyDeps): AutoApprovePolicy {
  const lastApproveAtByOriginator = new Map<string, number>()
  let ledger: AutoApproveLedgerEntry[] = []

  function pruneLedger(now: number): void {
    ledger = ledger.filter(entry => now - entry.at < DAY_MS)
  }

  function dailyTotal(now: number): number {
    pruneLedger(now)
    return ledger.reduce((sum, entry) => sum + entry.satoshis, 0)
  }

  return {
    shouldAutoApprove({ originator, satoshis }) {
      const override = deps.thresholdFor?.(originator)
      const threshold = override !== undefined ? override : deps.threshold()
      if (!(threshold > 0) || satoshis > threshold) {
        return { approve: false, reason: 'over-threshold' }
      }

      const now = deps.now()
      const lastApproveAt = lastApproveAtByOriginator.get(originator) ?? 0
      if (now - lastApproveAt < deps.cooldownMs) {
        return { approve: false, reason: 'cooldown' }
      }

      if (dailyTotal(now) + satoshis > deps.dailyCapSats) {
        return { approve: false, reason: 'daily-cap' }
      }

      return { approve: true, reason: null }
    },

    record({ originator, satoshis, at }) {
      lastApproveAtByOriginator.set(originator, at)
      ledger.push({ originator, satoshis, at })
      pruneLedger(at)
    },

    getLedger() {
      return ledger.slice()
    },

    loadLedger(entries) {
      ledger = entries.slice()
      // The cooldown follows the ledger, so a reload (locking reloads the window) can't reset it.
      for (const entry of ledger) {
        if (!entry || typeof entry.originator !== 'string' || !Number.isFinite(entry.at)) continue
        const last = lastApproveAtByOriginator.get(entry.originator)
        if (last === undefined || entry.at > last) lastApproveAtByOriginator.set(entry.originator, entry.at)
      }
    },

    spentByOriginator() {
      return sumLedgerByOriginator(ledger, deps.now())
    }
  }
}
