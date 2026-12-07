/**
 * What the Activity screen knows about a wallet action, kept pure so it can be tested.
 *
 * A BRC-100 `WalletAction` carries no timestamp (txid, satoshis, status, isOutgoing,
 * description, labels, version, lockTime and, when asked for, inputs and outputs), so the
 * list is never grouped by day: it stays in the wallet's own order, newest first, and is
 * sorted into what people ask of it most: what came in, what went out, and what is still
 * waiting to confirm.
 */
import type { ActionStatus, WalletAction } from '@bsv/sdk'

/** Money in, money out, or nothing moved (a token or item changed hands, an app's record). */
export type ActivityDirection = 'in' | 'out' | 'neutral'

/** Where an action stands, as people think of it. */
export type ActivityState = 'confirmed' | 'pending' | 'failed'

export const ACTIVITY_FILTERS = ['all', 'received', 'sent', 'pending'] as const
export type ActivityFilter = typeof ACTIVITY_FILTERS[number]

export function activityDirection(action: Pick<WalletAction, 'satoshis'>): ActivityDirection {
  return action.satoshis > 0 ? 'in' : action.satoshis < 0 ? 'out' : 'neutral'
}

/**
 * Confirmed once mined, failed when it didn't go through; everything else (accepted and
 * waiting for a block, being sent, waiting for a signature, held back, not final) is pending.
 */
export function activityState(status: ActionStatus | string): ActivityState {
  if (status === 'completed') return 'confirmed'
  if (status === 'failed') return 'failed'
  return 'pending'
}

/** Translation keys for each status: the short label on the row and the line in the details. */
export const STATUS_KEYS: Record<ActionStatus, { label: string; explain: string }> = {
  completed: { label: 'activity_v2_status_completed', explain: 'activity_v2_status_completed_explain' },
  unproven: { label: 'activity_v2_status_unproven', explain: 'activity_v2_status_unproven_explain' },
  sending: { label: 'activity_v2_status_sending', explain: 'activity_v2_status_sending_explain' },
  unsigned: { label: 'activity_v2_status_unsigned', explain: 'activity_v2_status_unsigned_explain' },
  unprocessed: { label: 'activity_v2_status_unprocessed', explain: 'activity_v2_status_unprocessed_explain' },
  nosend: { label: 'activity_v2_status_nosend', explain: 'activity_v2_status_nosend_explain' },
  nonfinal: { label: 'activity_v2_status_nonfinal', explain: 'activity_v2_status_nonfinal_explain' },
  failed: { label: 'activity_v2_status_failed', explain: 'activity_v2_status_failed_explain' },
}

/** The keys for a status, or null for one this version doesn't know (shown as it comes). */
export function statusKeys(status: string): { label: string; explain: string } | null {
  return Object.prototype.hasOwnProperty.call(STATUS_KEYS, status) ? STATUS_KEYS[status as ActionStatus] : null
}

export function matchesFilter(action: Pick<WalletAction, 'satoshis' | 'status'>, filter: ActivityFilter): boolean {
  switch (filter) {
    case 'received': return activityDirection(action) === 'in'
    case 'sent': return activityDirection(action) === 'out'
    case 'pending': return activityState(action.status) === 'pending'
    default: return true
  }
}

/**
 * Whether an action matches what was typed: its description, transaction ID (any part, so a
 * pasted prefix finds it), status (raw and as shown), labels, and amount in satoshis
 * ("1500" finds +1,500 and −1,500; separators and a sign are ignored).
 */
export function matchesSearch(action: Pick<WalletAction, 'description' | 'txid' | 'status' | 'satoshis' | 'labels'>, query: string, statusLabel = ''): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const haystack = [action.description, action.txid, action.status, statusLabel, ...(action.labels ?? [])].filter(Boolean).join(' ').toLowerCase()
  if (needle.split(/\s+/).every(word => haystack.includes(word))) return true
  const digits = needle.replace(/[\s,._'+\-−]/g, '')
  return /^\d+$/.test(digits) && String(Math.abs(action.satoshis)).includes(digits)
}

export type ActivityCounts = Record<ActivityFilter, number>

/** How many loaded actions each filter would show, for the counts on the filter chips. */
export function countByFilter(actions: Pick<WalletAction, 'satoshis' | 'status'>[]): ActivityCounts {
  const counts: ActivityCounts = { all: actions.length, received: 0, sent: 0, pending: 0 }
  for (const action of actions) {
    const direction = activityDirection(action)
    if (direction === 'in') counts.received++
    else if (direction === 'out') counts.sent++
    if (activityState(action.status) === 'pending') counts.pending++
  }
  return counts
}

/** Filter, then search: what the list shows. */
export function visibleActivity<T extends Pick<WalletAction, 'description' | 'txid' | 'status' | 'satoshis' | 'labels'>>(actions: T[], filter: ActivityFilter, query: string, statusLabel: (status: string) => string = () => '', advanced?: AdvancedFilter): T[] {
  return actions.filter(action => matchesFilter(action, filter) && (!advanced || matchesAdvanced(action, advanced)) && matchesSearch(action, query, statusLabel(action.status)))
}

/** A filter remembered for the session, when it is one this version knows. */
export function parseFilter(value: string | null | undefined): ActivityFilter {
  return (ACTIVITY_FILTERS as readonly string[]).includes(value ?? '') ? value as ActivityFilter : 'all'
}

/** What a row is called when the action has no description of its own (a translation key). */
export function fallbackTitleKey(action: Pick<WalletAction, 'satoshis'>): string {
  const direction = activityDirection(action)
  return direction === 'in' ? 'activity_v2_title_received' : direction === 'out' ? 'activity_v2_title_sent' : 'activity_v2_title_neutral'
}

/** "3f2a9c…8d41e0": enough of a transaction ID to recognise it at a glance. */
export function shortTxid(txid: string | undefined, head = 6, tail = 6): string {
  if (!txid) return ''
  return txid.length <= head + tail + 1 ? txid : `${txid.slice(0, head)}…${txid.slice(-tail)}`
}

/** ⌘C on macOS, Ctrl+C elsewhere, with no other modifier. */
export function isCopyShortcut(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean {
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c'
}

/** sessionStorage key for the chosen filter (scoped per wallet and network like the search). */
export const ACTIVITY_FILTER_VIEW_KEY = 'view.activity.filter'

/* ------------------------------------------------------------------------------------------- *
 * Advanced filters (the Filters side sheet). They read the labels the wallet and apps put on
 * each action, so the list must be read with `includeLabels` (readRecentActions does):
 *   legacy                  paid to or from a BSV address (Payments → address)
 *   peerpay                 paid to someone's identity (Payments → identity)
 *   wallet-funding,
 *   p2pkh-funding           money brought into the wallet from outside
 *   admin originator <app>  added by the permissions manager to every action an app makes
 * Whatever else an app adds ("advent calendar card") is a tag. Bookkeeping labels (direction,
 * timestamps, addresses, keys, random IDs) are never shown.
 * There is no date to filter by: a WalletAction carries none.
 * ------------------------------------------------------------------------------------------- */

export const ACTIVITY_KINDS = ['address', 'identity', 'funding', 'app', 'other'] as const
export type ActivityKind = typeof ACTIVITY_KINDS[number]
export const ACTIVITY_STATES = ['confirmed', 'pending', 'failed'] as const

export interface AdvancedFilter {
  states: ActivityState[]
  kinds: ActivityKind[]
  /** app domains, as in their "admin originator" label */
  apps: string[]
  tags: string[]
  /** bounds on the amount moved, in satoshis either way; null = open */
  min: number | null
  max: number | null
}

export const NO_ADVANCED_FILTER: AdvancedFilter = { states: [], kinds: [], apps: [], tags: [], min: null, max: null }

const APP_LABEL = 'admin originator '
const BOOKKEEPING = new Set(['inbound', 'outbound', 'legacy', 'peerpay', 'wallet-funding', 'p2pkh-funding'])

/** The app that made an action (its domain), from the permissions manager's label. */
export function activityApp(action: Pick<WalletAction, 'labels'>): string | null {
  const label = action.labels?.find(value => value.startsWith(APP_LABEL))
  return label ? label.slice(APP_LABEL.length).trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '') || null : null
}

export function activityKind(action: Pick<WalletAction, 'labels'>): ActivityKind {
  const labels = action.labels ?? []
  if (labels.includes('wallet-funding') || labels.includes('p2pkh-funding')) return 'funding'
  if (labels.includes('legacy')) return 'address'
  if (labels.includes('peerpay')) return 'identity'
  if (activityApp(action)) return 'app'
  return 'other'
}

/** A label people would recognise: not the wallet's bookkeeping, an address, a key or a random ID. */
export function isTagLabel(label: string): boolean {
  const value = label.trim()
  if (!value || BOOKKEEPING.has(value.toLowerCase())) return false
  if (/^(admin |ts:|to-address:)/i.test(value)) return false
  if (/^[13mn][1-9a-hj-np-z]{25,34}$/i.test(value)) return false // a BSV address
  if (/^0[23][0-9a-f]{64}$/i.test(value) || /^[0-9a-f]{64}$/i.test(value)) return false // a key or txid
  if (/^[a-z0-9_-]{24,}$/i.test(value) && /\d/.test(value)) return false // a random ID
  if (value.split(/\s+/).some(word => /^[0-9a-f]{8,}$/i.test(word) && /\d/.test(word))) return false // carries a reference ("reference 56ad6796a7521e")
  return true
}

export function activityTags(action: Pick<WalletAction, 'labels'>): string[] {
  return [...new Set((action.labels ?? []).filter(isTagLabel).map(label => label.trim()))]
}

export interface FilterOptions {
  states: Record<ActivityState, number>
  kinds: Record<ActivityKind, number>
  /** apps and tags seen in what is loaded, most used first */
  apps: { value: string; count: number }[]
  tags: { value: string; count: number }[]
}

/** What the sheet can offer, with how many loaded actions each choice has. */
export function filterOptions(actions: Pick<WalletAction, 'labels' | 'status'>[]): FilterOptions {
  const states: Record<ActivityState, number> = { confirmed: 0, pending: 0, failed: 0 }
  const kinds: Record<ActivityKind, number> = { address: 0, identity: 0, funding: 0, app: 0, other: 0 }
  const apps = new Map<string, number>(), tags = new Map<string, number>()
  for (const action of actions) {
    states[activityState(action.status)]++
    kinds[activityKind(action)]++
    const app = activityApp(action)
    if (app) apps.set(app, (apps.get(app) ?? 0) + 1)
    for (const tag of activityTags(action)) tags.set(tag, (tags.get(tag) ?? 0) + 1)
  }
  const ranked = (map: Map<string, number>) => [...map].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
  return { states, kinds, apps: ranked(apps), tags: ranked(tags) }
}

/** How many filters are on (each chosen value, and each amount bound). */
export function advancedCount(filter: AdvancedFilter): number {
  return filter.states.length + filter.kinds.length + filter.apps.length + filter.tags.length + (filter.min !== null ? 1 : 0) + (filter.max !== null ? 1 : 0)
}

/** Within a group any choice matches; across groups all must. */
export function matchesAdvanced(action: Pick<WalletAction, 'labels' | 'status' | 'satoshis'>, filter: AdvancedFilter): boolean {
  if (filter.states.length && !filter.states.includes(activityState(action.status))) return false
  if (filter.kinds.length && !filter.kinds.includes(activityKind(action))) return false
  if (filter.apps.length) { const app = activityApp(action); if (!app || !filter.apps.includes(app)) return false }
  if (filter.tags.length) { const tags = activityTags(action); if (!filter.tags.some(tag => tags.includes(tag))) return false }
  const amount = Math.abs(action.satoshis)
  if (filter.min !== null && amount < filter.min) return false
  if (filter.max !== null && amount > filter.max) return false
  return true
}

/** Flip one value in one of the list groups. */
export function toggleAdvanced<K extends 'states' | 'kinds' | 'apps' | 'tags'>(filter: AdvancedFilter, group: K, value: AdvancedFilter[K][number]): AdvancedFilter {
  const list = filter[group] as string[]
  return { ...filter, [group]: list.includes(value as string) ? list.filter(item => item !== value) : [...list, value] }
}

/** A filter remembered for the session (JSON), keeping only what this version knows. */
export function parseAdvanced(value: string | null | undefined): AdvancedFilter {
  try {
    const raw = JSON.parse(value || '{}') ?? {}
    const strings = (list: unknown) => Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []
    const bound = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
    return {
      states: strings(raw.states).filter((s): s is ActivityState => (ACTIVITY_STATES as readonly string[]).includes(s)),
      kinds: strings(raw.kinds).filter((k): k is ActivityKind => (ACTIVITY_KINDS as readonly string[]).includes(k)),
      apps: strings(raw.apps), tags: strings(raw.tags), min: bound(raw.min), max: bound(raw.max),
    }
  } catch { return NO_ADVANCED_FILTER }
}

/** sessionStorage key for the sheet's filters (scoped per wallet and network). */
export const ACTIVITY_ADVANCED_VIEW_KEY = 'view.activity.advanced'

/**
 * Plain names for the transactions libraries make on the wallet's behalf, whose descriptions are
 * written for developers ("Anoint host for overlay routing"). A translation key, or null to show
 * the description as it is. The original stays in the row's tooltip.
 */
const KNOWN_DESCRIPTIONS: [RegExp, string][] = [
  [/^anoint host for overlay routing$/i, 'activity_known_findable_on'],
  [/^revoke messagebox host advertisement$/i, 'activity_known_findable_off'],
  [/^add contact$/i, 'activity_known_contact_added'],
  [/^update contact$/i, 'activity_known_contact_updated'],
  [/^delete contact$/i, 'activity_known_contact_removed'],
  [/^peerpay payment$/i, 'activity_known_identity_payment'],
  [/^create a new identity token$/i, 'activity_known_identity_published'],
  [/^grant (\d+ permissions|\S+ permission)$/i, 'activity_known_permission_granted'],
  [/^renew (\d+ permissions|\S+ permission)$/i, 'activity_known_permission_renewed'],
  [/^revoke (\d+ permissions|permission)$/i, 'activity_known_permission_revoked'],
  [/^coalesce \S+ permission tokens$/i, 'activity_known_permission_tidied'],
  [/^storage service charge$/i, 'activity_known_storage_fee'],
]

export function knownDescriptionKey(description: string | undefined | null): string | null {
  const text = (description ?? '').trim()
  return KNOWN_DESCRIPTIONS.find(([pattern]) => pattern.test(text))?.[1] ?? null
}
