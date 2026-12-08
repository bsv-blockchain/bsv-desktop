/**
 * A small per-site memory of permission prompts, so a prompt can say "First time this site
 * asks" or "You've approved this site 4 times", and warn when a payment is much larger than
 * the site's earlier ones.
 *
 * Kept in localStorage, one record per site (normalized origin), per wallet profile. It is a
 * hint for the user, never a security decision: nothing is granted or refused because of it.
 *
 * Pure: every function takes the storage it works on, so it runs in tests without a DOM.
 */

export interface HistoryStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
}

export interface SiteHistory {
  /** prompts shown for this site (counted once per request) */
  asks: number
  /** requests from this site the user approved */
  approvals: number
  /** payments from this site the user approved */
  spendApprovals: number
  /** the largest payment (sats) the user approved for this site */
  largestSpend: number
  /** the site was already among the user's apps when counting began, so earlier answers are unknown */
  knownBefore?: boolean
  /** ms since epoch of the last change, to drop the oldest sites when the list is full */
  updatedAt: number
}

type Store = { v: 1; sites: Record<string, SiteHistory> }

export const HISTORY_KEY_PREFIX = 'approval-history-v1'
/** Sites kept; the least recently changed are dropped past this. */
export const MAX_SITES = 500
/** A first payment above this many sats gets a warning. */
export const FIRST_SPEND_WARN_SATS = 10_000
/** A payment more than this many times the site's largest approved payment gets a warning. */
export const SPEND_RATIO_WARN = 5
/** ...unless it is this small: a jump from 10 to 60 sats is not worth a warning. */
export const SPEND_RATIO_MIN_SATS = 1_000

const empty = (): SiteHistory => ({ asks: 0, approvals: 0, spendApprovals: 0, largestSpend: 0, updatedAt: 0 })

/**
 * The site as one key: lower case, no scheme, no path, no trailing dot; the port is kept.
 * "https://Example.com/pay" and "example.com" are the same site.
 */
export function normalizeOrigin (originator: string | undefined | null): string {
  let value = String(originator ?? '').trim().toLowerCase()
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  value = value.split(/[/?#]/)[0]
  value = value.replace(/^[^@]*@/, '') // user info, if any
  value = value.replace(/\.(?=:|$)/, '')
  return value
}

export const historyKey = (scope = ''): string => (scope ? `${HISTORY_KEY_PREFIX}:${scope}` : HISTORY_KEY_PREFIX)
const recentAppsKey = (scope = ''): string => (scope ? `brc100_recent_apps_${scope}` : 'brc100_recent_apps')

/** The sites in the user's recent apps list (see Apps/getApps.ts), normalized. */
export function readRecentDomains (storage: HistoryStorage, scope = ''): string[] {
  try {
    const raw = storage.getItem(recentAppsKey(scope))
    const apps = raw ? JSON.parse(raw)?.apps : null
    if (!Array.isArray(apps)) return []
    return apps.map((a: any) => normalizeOrigin(a?.domain)).filter(Boolean)
  } catch {
    return []
  }
}

const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

function clean (value: any): SiteHistory {
  return {
    asks: count(value?.asks),
    approvals: count(value?.approvals),
    spendApprovals: count(value?.spendApprovals),
    largestSpend: count(value?.largestSpend),
    ...(value?.knownBefore === true ? { knownBefore: true } : {}),
    updatedAt: count(value?.updatedAt),
  }
}

/**
 * The saved history. The first time it is read for a profile there is none yet: the sites
 * already in that profile's recent apps are then marked `knownBefore`, so they are not
 * called "first time" just because counting started today.
 */
function load (storage: HistoryStorage, scope: string, now: number): Store {
  let raw: string | null = null
  try { raw = storage.getItem(historyKey(scope)) } catch { /* unreadable: start over */ }
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && parsed.sites && typeof parsed.sites === 'object') {
        const sites: Record<string, SiteHistory> = {}
        for (const [site, value] of Object.entries(parsed.sites)) {
          if (site) sites[site] = clean(value)
        }
        return { v: 1, sites }
      }
    } catch { /* corrupt: start over, without seeding (we can't tell what was known) */ }
    return { v: 1, sites: {} }
  }
  const sites: Record<string, SiteHistory> = {}
  for (const site of readRecentDomains(storage, scope)) {
    sites[site] = { ...empty(), knownBefore: true, updatedAt: now }
  }
  const store: Store = { v: 1, sites }
  save(storage, scope, store)
  return store
}

function save (storage: HistoryStorage, scope: string, store: Store): void {
  const entries = Object.entries(store.sites)
  if (entries.length > MAX_SITES) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    store.sites = Object.fromEntries(entries.slice(0, MAX_SITES))
  }
  try { storage.setItem(historyKey(scope), JSON.stringify(store)) } catch { /* full or blocked: a hint, so drop it */ }
}

/** What is known about `originator`; an empty history for a new site. */
export function getSiteHistory (storage: HistoryStorage, scope: string, originator: string | undefined, now = Date.now()): SiteHistory {
  const site = normalizeOrigin(originator)
  if (!site) return empty()
  return { ...(load(storage, scope, now).sites[site] ?? empty()) }
}

/**
 * The sites this profile has approved something for (or had among its apps when counting
 * began). A site that has only asked is not here: the look-alike check (lookalikeSite.ts)
 * compares a new site against these, and an ask proves nothing.
 */
export function approvedSites (storage: HistoryStorage, scope: string, now = Date.now()): string[] {
  return Object.entries(load(storage, scope, now).sites)
    .filter(([, h]) => h.approvals > 0 || h.knownBefore)
    .map(([site]) => site)
}

function update (storage: HistoryStorage, scope: string, originator: string | undefined, now: number, change: (h: SiteHistory) => void): SiteHistory {
  const site = normalizeOrigin(originator)
  if (!site) return empty()
  const store = load(storage, scope, now)
  const next = { ...(store.sites[site] ?? empty()) }
  change(next)
  next.updatedAt = now
  store.sites[site] = next
  save(storage, scope, store)
  return { ...next }
}

/** A prompt was shown for this site. Call once per request. */
export function recordAsk (storage: HistoryStorage, scope: string, originator: string | undefined, now = Date.now()): SiteHistory {
  return update(storage, scope, originator, now, h => { h.asks += 1 })
}

/**
 * The user approved a request from this site. `spend` is the payment in sats, for a payment
 * (not for a monthly limit, which is a ceiling rather than an amount paid).
 */
export function recordApproval (
  storage: HistoryStorage, scope: string, originator: string | undefined,
  opts: { spend?: number } = {}, now = Date.now()
): SiteHistory {
  const spend = count(opts.spend)
  return update(storage, scope, originator, now, h => {
    h.approvals += 1
    if (spend > 0) {
      h.spendApprovals += 1
      h.largestSpend = Math.max(h.largestSpend, spend)
    }
  })
}

// ---------------------------------------------------------------------------
// What the prompt says
// ---------------------------------------------------------------------------

export type NoteTone = 'quiet' | 'warning'
export interface ApprovalNote {
  /** a translation key (approval_*) */
  key: string
  /** `count` is a number; `amount` is a sats value the caller formats */
  values?: { count?: number; amount?: number }
  tone: NoteTone
}

/** The one line of context: first time, how often approved, or used before. */
export function siteContextNote (h: SiteHistory): ApprovalNote {
  if (h.approvals > 1) return { key: 'approval_seen_count', values: { count: h.approvals }, tone: 'quiet' }
  if (h.approvals === 1) return { key: 'approval_seen_once', tone: 'quiet' }
  if (h.asks > 0) return { key: 'approval_not_approved_yet', tone: 'quiet' }
  if (h.knownBefore) return { key: 'approval_used_before', tone: 'quiet' }
  return { key: 'approval_first_time', tone: 'quiet' }
}

/** A note about a payment of `amount` sats, or null when there is nothing worth saying. */
export function spendRiskNote (h: SiteHistory, amount: number, opts: { firstTimeShown?: boolean } = {}): ApprovalNote | null {
  const sats = count(amount)
  if (h.spendApprovals === 0) {
    // A site the user had before counting began may well have been paid already: say only
    // what is true, that the amount is large.
    if (h.knownBefore) {
      return sats > FIRST_SPEND_WARN_SATS ? { key: 'approval_risk_large', tone: 'warning' } : null
    }
    if (sats > FIRST_SPEND_WARN_SATS) return { key: 'approval_risk_first_spend_large', tone: 'warning' }
    // "First time this site asks" already says it.
    return opts.firstTimeShown ? null : { key: 'approval_risk_first_spend', tone: 'quiet' }
  }
  if (sats > SPEND_RATIO_WARN * h.largestSpend && sats >= SPEND_RATIO_MIN_SATS) {
    return { key: 'approval_risk_much_larger', values: { amount: h.largestSpend }, tone: 'warning' }
  }
  return null
}

/**
 * Every note for a prompt, in order: the site context, then (for a payment) the risk note.
 * `spend` is the payment in sats; leave it out for anything that is not a payment.
 */
export function approvalNotes (h: SiteHistory, spend?: number): ApprovalNote[] {
  const context = siteContextNote(h)
  const notes: ApprovalNote[] = [context]
  if (typeof spend === 'number') {
    const risk = spendRiskNote(h, spend, { firstTimeShown: context.key === 'approval_first_time' })
    if (risk) notes.push(risk)
  }
  return notes
}
