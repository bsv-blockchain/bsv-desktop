/**
 * Every permission every app holds, on one page (after Rabby's approvals and 1Password's
 * Watchtower). Pure: rows, filters, search, grouping, the summary line and the revoke plan, so
 * they run in tests without a wallet.
 *
 * Where the rows come from: WalletPermissionsManager's four list methods, called with no
 * originator, which list every token of that kind for every app:
 *   listSpendingAuthorizations({})   monthly spending limits (no expiry)
 *   listCertificateAccess()          which of your certificate fields an app may see
 *   listProtocolPermissions()        keys an app may use, including the counterparty grants
 *                                    (CounterpartyPermissionHandler mints protocol tokens)
 *   listBasketAccess()               baskets an app may keep items in
 *
 * Renew: the toolbox only renews a grant through its own prompt, and only once it has expired
 * (ensure*Permission with seekPermission finds the expired token and asks with renewal: true; an
 * unexpired one is simply accepted). Spending limits never expire, so they're never renewed here:
 * their limit is changed on the app's Manage access page.
 *
 * Revoke: spends the token in a wallet transaction, so it can't be undone (re-granting needs the
 * app's own prompt again). Batched per app through revokePermissions when the manager has it, as
 * Apps/disconnectApps.ts does.
 */
import type { PermissionToken } from '@bsv/wallet-toolbox-client'
import type { PermissionsRevoker } from '../Apps/disconnectApps'

export type PermissionKind = 'spending' | 'certificate' | 'protocol' | 'basket'
export type PermissionFilter = 'all' | 'spending' | 'identity' | 'data' | 'expiring'
export const PERMISSION_FILTERS: readonly PermissionFilter[] = ['all', 'spending', 'identity', 'data', 'expiring']

/** A grant counts as "expiring soon" this many days ahead (an expired one counts too). */
export const SOON_DAYS = 14
const DAY_MS = 86_400_000

export interface PermissionRow {
  /** the token's outpoint: unique, and what a revoke spends */
  id: string
  kind: PermissionKind
  /** the app, as a bare domain (no scheme, lower case): what rows are grouped by */
  app: string
  token: PermissionToken
}

export interface PermissionLists {
  spending?: PermissionToken[]
  certificate?: PermissionToken[]
  protocol?: PermissionToken[]
  basket?: PermissionToken[]
}

export const outpointOf = (token: Pick<PermissionToken, 'txid' | 'outputIndex'>) => `${token.txid}.${token.outputIndex}`
export const appOf = (originator = '') => originator.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

const KIND_ORDER: Record<PermissionKind, number> = { spending: 0, certificate: 1, protocol: 2, basket: 3 }

/** The four lists as rows, each token once (the first list that has it wins). */
export function toRows(lists: PermissionLists): PermissionRow[] {
  const seen = new Set<string>()
  const rows: PermissionRow[] = []
  for (const kind of ['spending', 'certificate', 'protocol', 'basket'] as const) {
    for (const token of lists[kind] ?? []) {
      if (!token || typeof token.txid !== 'string') continue
      const id = outpointOf(token)
      if (seen.has(id)) continue
      seen.add(id)
      rows.push({ id, kind, app: appOf(token.originator), token })
    }
  }
  return rows
}

// ---------------------------------------------------------------------------
// Expiry
// ---------------------------------------------------------------------------

export type ExpiryState =
  | { state: 'never' }
  | { state: 'expired'; at: number }
  | { state: 'soon'; at: number }
  | { state: 'later'; at: number }

/** Where a grant's expiry (UNIX seconds; 0 means never, as the toolbox has it) stands at `now` (ms). */
export function expiryState(expiry: number | undefined, now: number): ExpiryState {
  const seconds = Number(expiry)
  if (!Number.isFinite(seconds) || seconds <= 0) return { state: 'never' }
  const at = seconds * 1000
  if (at < now) return { state: 'expired', at }
  if (at - now <= SOON_DAYS * DAY_MS) return { state: 'soon', at }
  return { state: 'later', at }
}

export const needsAttention = (row: PermissionRow, now: number) => {
  const { state } = expiryState(row.token.expiry, now)
  return state === 'expired' || state === 'soon'
}

/**
 * The toolbox can renew this grant: it has an expiry, it has passed, and it isn't a spending
 * limit (those have none). Renewing asks through the usual approval, as the app would.
 */
export function canRenew(row: PermissionRow, now: number): boolean {
  return row.kind !== 'spending' && expiryState(row.token.expiry, now).state === 'expired'
}

/** "in 12 days", "3 hours ago": the unit that reads naturally for how far away `at` is. */
export function relativeWhen(at: number, now: number, locale = 'en'): string {
  let format: Intl.RelativeTimeFormat
  try { format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }) }
  catch { format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) }
  const diff = at - now
  const abs = Math.abs(diff)
  const sign = diff < 0 ? -1 : 1
  if (abs < 3_600_000) return format.format(sign * Math.max(1, Math.round(abs / 60_000)), 'minute')
  if (abs < DAY_MS) return format.format(sign * Math.round(abs / 3_600_000), 'hour')
  if (abs < 60 * DAY_MS) return format.format(sign * Math.round(abs / DAY_MS), 'day')
  if (abs < 730 * DAY_MS) return format.format(sign * Math.round(abs / (30 * DAY_MS)), 'month')
  return format.format(sign * Math.round(abs / (365 * DAY_MS)), 'year')
}

// ---------------------------------------------------------------------------
// Filters, search, groups, summary
// ---------------------------------------------------------------------------

export function matchesFilter(row: PermissionRow, filter: PermissionFilter, now: number): boolean {
  switch (filter) {
    case 'spending': return row.kind === 'spending'
    case 'identity': return row.kind === 'certificate'
    case 'data': return row.kind === 'protocol' || row.kind === 'basket'
    case 'expiring': return needsAttention(row, now)
    default: return true
  }
}

/** The raw words a row can be found by, besides its app: protocol, basket, certificate type and fields. */
export function rowSearchText(row: PermissionRow): string {
  const token = row.token
  return [row.app, token.protocol, token.basketName, token.certType, ...(token.certFields ?? []), token.counterparty].filter(Boolean).join(' ')
}

/**
 * Does the row match what was typed? Every word must appear somewhere: in the app's domain or
 * name (`appName`), the raw IDs (rowSearchText), or the row's own words (`words`, as shown).
 */
export function matchesSearch(row: PermissionRow, query: string, appName = '', words = ''): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const haystack = `${appName} ${rowSearchText(row)} ${words}`.toLowerCase()
  return terms.every(term => haystack.includes(term))
}

export function countByFilter(rows: PermissionRow[], now: number): Record<PermissionFilter, number> {
  const counts = { all: 0, spending: 0, identity: 0, data: 0, expiring: 0 } as Record<PermissionFilter, number>
  for (const row of rows) for (const filter of PERMISSION_FILTERS) if (matchesFilter(row, filter, now)) counts[filter] += 1
  return counts
}

export interface AppGroup {
  app: string
  name: string
  rows: PermissionRow[]
}

/**
 * Rows by app: apps by name (as the user sees them), and within an app spending first, then
 * certificates, keys and baskets, the earliest expiry first within a kind.
 */
export function groupByApp(rows: PermissionRow[], nameOf: (app: string) => string = app => app, locale = 'en'): AppGroup[] {
  const groups = new Map<string, AppGroup>()
  for (const row of rows) {
    const group = groups.get(row.app) ?? { app: row.app, name: nameOf(row.app) || row.app, rows: [] }
    group.rows.push(row)
    groups.set(row.app, group)
  }
  const expirySort = (row: PermissionRow) => (Number(row.token.expiry) > 0 ? Number(row.token.expiry) : Number.MAX_SAFE_INTEGER)
  const list = [...groups.values()]
  for (const group of list) {
    group.rows.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || expirySort(a) - expirySort(b) || a.id.localeCompare(b.id))
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: 'base' }) || a.app.localeCompare(b.app))
}

export interface PermissionSummary {
  permissions: number
  apps: number
  /** expired or expiring within SOON_DAYS */
  expiringSoon: number
}

export function summarize(rows: PermissionRow[], now: number): PermissionSummary {
  return {
    permissions: rows.length,
    apps: new Set(rows.map(row => row.app)).size,
    expiringSoon: rows.filter(row => needsAttention(row, now)).length,
  }
}

// ---------------------------------------------------------------------------
// Revoking
// ---------------------------------------------------------------------------

export interface RevokePlan {
  /** one batch per app, in the order shown */
  batches: { app: string; rows: PermissionRow[] }[]
  total: number
}

/** The chosen rows as batches, one per app (each batch is one revokePermissions call). */
export function planRevoke(rows: PermissionRow[]): RevokePlan {
  const byApp = new Map<string, PermissionRow[]>()
  const seen = new Set<string>()
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    byApp.set(row.app, [...(byApp.get(row.app) ?? []), row])
  }
  const batches = [...byApp.entries()].map(([app, list]) => ({ app, rows: list }))
  return { batches, total: seen.size }
}

export interface RevokeResult {
  /** outpoints revoked */
  revoked: Set<string>
  /** rows still in place */
  failed: PermissionRow[]
  /** the first error, for a plain message */
  error?: unknown
}

/**
 * Revokes the plan, app by app. Best effort, never throws: what failed stays listed.
 * Progress counts permissions finished (revoked or not).
 */
export async function revokePlan(
  manager: Pick<PermissionsRevoker, 'revokePermission' | 'revokePermissions'>,
  plan: RevokePlan,
  onProgress?: (finished: number, total: number) => void,
): Promise<RevokeResult> {
  const revoked = new Set<string>()
  let error: unknown
  let finished = 0
  for (const batch of plan.batches) {
    const tokens = batch.rows.map(row => row.token)
    if (typeof manager.revokePermissions === 'function') {
      try { for (const token of (await manager.revokePermissions(tokens)) ?? []) revoked.add(outpointOf(token)) }
      catch (problem) { error ??= problem }
      finished += tokens.length
      onProgress?.(finished, plan.total)
    } else {
      for (const token of tokens) {
        try { await manager.revokePermission(token); revoked.add(outpointOf(token)) }
        catch (problem) { error ??= problem }
        finished += 1
        onProgress?.(finished, plan.total)
      }
    }
  }
  const failed = plan.batches.flatMap(batch => batch.rows).filter(row => !revoked.has(row.id))
  return { revoked, failed, error: failed.length ? error : undefined }
}

/** The apps (bare domains) at least one permission was revoked for. */
export function appsRevoked(plan: RevokePlan, revoked: ReadonlySet<string>): string[] {
  return plan.batches.filter(batch => batch.rows.some(row => revoked.has(row.id))).map(batch => batch.app)
}
