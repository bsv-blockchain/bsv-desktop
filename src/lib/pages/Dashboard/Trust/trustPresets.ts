/**
 * The Trust page's presets, kept pure so they can be tested.
 *
 * The defaults are the certifiers BSV Browser ships with: `DEFAULT_SETTINGS.trustSettings` in
 * src/lib/config.ts (wallet-toolbox's DEFAULT_SETTINGS, Metanet Trust Services and SocialCert,
 * plus Who I Am), with their points and the threshold. The wallet starts from those when it has
 * no saved settings of its own (services/WalletService.ts sets them on the settings manager).
 *
 *   Use recommended certifiers   adds the defaults that are missing (by identity key), with their
 *                                usual points; nothing already listed is touched or removed
 *   Reset to default             replaces the list and the threshold with the defaults
 *
 * Both only change the unsaved list; Save writes it (a transaction: see Trust/index.tsx).
 */
import type { Certifier } from '@bsv/wallet-toolbox-client'

export interface TrustDefaults {
  trustLevel: number
  trustedCertifiers: Certifier[]
}

const sameKey = (a: Pick<Certifier, 'identityKey'>, b: Pick<Certifier, 'identityKey'>) => a.identityKey.toLowerCase() === b.identityKey.toLowerCase()

/** A copy, so editing a certifier's points never changes the shipped defaults. */
const copy = (certifier: Certifier): Certifier => ({ ...certifier })

/** The defaults that aren't in the list yet (fresh copies, in the defaults' order). */
export function missingRecommended(current: Certifier[], defaults: Certifier[]): Certifier[] {
  return defaults.filter(certifier => !current.some(existing => sameKey(existing, certifier))).map(copy)
}

/** The list with the missing defaults added at the end; what was there stays as it was. */
export function addRecommended(current: Certifier[], defaults: Certifier[]): Certifier[] {
  return [...current, ...missingRecommended(current, defaults)]
}

export interface TrustResetPlan {
  /** listed now, not in the defaults: removed */
  removed: Certifier[]
  /** in the defaults, not listed now: added */
  added: Certifier[]
  /** in both, with other points now: put back to the default points */
  changed: { certifier: Certifier; from: number; to: number }[]
  threshold: { from: number; to: number } | null
  /** the list and threshold after the reset (fresh copies of the defaults) */
  next: TrustDefaults
  /** nothing would change (the order of the list doesn't count) */
  same: boolean
}

/** What Reset to default would change, for the confirmation sheet, and what it leaves. */
export function planTrustReset(current: Certifier[], trustLevel: number, defaults: TrustDefaults): TrustResetPlan {
  const removed = current.filter(existing => !defaults.trustedCertifiers.some(certifier => sameKey(existing, certifier)))
  const added = missingRecommended(current, defaults.trustedCertifiers)
  const changed = defaults.trustedCertifiers.flatMap(certifier => {
    const existing = current.find(item => sameKey(item, certifier))
    return existing && existing.trust !== certifier.trust ? [{ certifier: existing, from: existing.trust, to: certifier.trust }] : []
  })
  const threshold = trustLevel !== defaults.trustLevel ? { from: trustLevel, to: defaults.trustLevel } : null
  return {
    removed, added, changed, threshold,
    next: { trustLevel: defaults.trustLevel, trustedCertifiers: defaults.trustedCertifiers.map(copy) },
    same: !removed.length && !added.length && !changed.length && !threshold,
  }
}
