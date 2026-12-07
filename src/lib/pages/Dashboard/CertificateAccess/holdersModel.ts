/**
 * Which apps can see a certificate type, from the wallet's certificate access grants
 * (permissionsManager.listCertificateAccess): one entry per app, with every field any of its
 * grants covers and when its access ends. Kept apart from the page so it can be tested.
 */

/** The parts of a certificate access grant (a PermissionToken) this page reads. */
export interface CertificateGrant {
  originator: string
  certType?: string
  certFields?: string[]
  /** epoch seconds; 0 or missing: doesn't expire */
  expiry?: number
  txid?: string
  outputIndex?: number
}

export interface CertificateHolder<G extends CertificateGrant = CertificateGrant> {
  originator: string
  /** every field the app's grants cover, in the order first seen */
  fields: string[]
  /** epoch seconds of the latest-lasting grant; 0 when one of them doesn't expire */
  expiry: number
  /** all the grants, revoked together */
  grants: G[]
}

/** The originator as a site: no scheme, case or trailing slash (one app may be saved both ways). */
const siteKey = (originator: string) => originator.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

/**
 * The apps holding grants for `certType`, one entry per app, sorted by site. Grants for other
 * types are left out (listCertificateAccess filters by type already; this makes sure).
 */
export function certificateHolders<G extends CertificateGrant>(grants: G[], certType: string): CertificateHolder<G>[] {
  const bySite = new Map<string, CertificateHolder<G>>()
  for (const grant of grants) {
    if (!grant?.originator || grant.certType !== certType) continue
    const key = siteKey(grant.originator)
    let holder = bySite.get(key)
    if (!holder) {
      holder = { originator: grant.originator, fields: [], expiry: grant.expiry || 0, grants: [] }
      bySite.set(key, holder)
    } else {
      holder.expiry = !holder.expiry || !grant.expiry ? 0 : Math.max(holder.expiry, grant.expiry)
    }
    holder.grants.push(grant)
    for (const field of grant.certFields ?? []) if (field && !holder.fields.includes(field)) holder.fields.push(field)
  }
  return [...bySite.values()].sort((a, b) => siteKey(a.originator).localeCompare(siteKey(b.originator)))
}

/** The fields' friendly names where the certificate type describes them, else their own names. */
export function fieldNames(fields: string[], described: Record<string, { friendlyName?: string }> = {}): string[] {
  return fields.map(field => described[field]?.friendlyName?.trim() || field)
}

/** When access ends, as the row says it. */
export type HolderExpiry = { kind: 'never' } | { kind: 'expired' } | { kind: 'expires'; at: Date }
export function holderExpiry(expiry: number, now = Date.now()): HolderExpiry {
  if (!expiry) return { kind: 'never' }
  const at = new Date(expiry * 1000)
  return at.getTime() <= now ? { kind: 'expired' } : { kind: 'expires', at }
}
