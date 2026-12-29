/**
 * What the Activity screen knows about a wallet action, kept pure so it can be tested.
 *
 * A BRC-100 `WalletAction` carries no timestamp of its own (txid, satoshis, status, isOutgoing,
 * description, labels, version, lockTime and, when asked for, inputs and outputs). The wallet
 * says when each was made only when asked through a BRC-114 time label (`actionTimeOf`, read
 * by activity/useActionTimes.ts): then the list is grouped by day. Without one it stays a single
 * run. Either way it keeps the wallet's own order, newest first, and is sorted into what people
 * ask of it most: what came in, what went out, and what still needs attention.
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

/** The saved filter key 'confirmed' means recorded here. It implies no recipient receipt. */
export function activityState(status: ActionStatus | string): ActivityState {
  if (status === 'completed' || status === 'unproven') return 'confirmed'
  if (status === 'failed') return 'failed'
  return 'pending'
}

/** Translation keys for each status: the short label on the row and the line in the details. */
export const STATUS_KEYS: Record<ActionStatus, { label: string; explain: string }> = {
  completed: { label: 'activity_v2_status_completed', explain: 'activity_v2_status_completed_explain' },
  unproven: { label: 'activity_v2_status_completed', explain: 'activity_v2_status_completed_explain' },
  sending: { label: 'activity_v2_status_sending', explain: 'activity_v2_status_sending_explain' },
  unsigned: { label: 'activity_v2_status_unsigned', explain: 'activity_v2_status_unsigned_explain' },
  unprocessed: { label: 'activity_v2_status_unprocessed', explain: 'activity_v2_status_unprocessed_explain' },
  nosend: { label: 'activity_v2_status_nosend', explain: 'activity_v2_status_nosend_explain' },
  nonfinal: { label: 'activity_v2_status_nonfinal', explain: 'activity_v2_status_nonfinal_explain' },
  failed: { label: 'activity_v2_status_failed', explain: 'activity_v2_status_failed_explain' },
}

/** The keys for a status, or null for one this version doesn't know (shown as it comes). */
export function statusKeys(status: string, action?: Pick<WalletAction, 'satoshis' | 'labels'>): { label: string; explain: string } | null {
  if (action && activityState(status) === 'confirmed') {
    if (action.satoshis > 0) return { label: 'activity_v2_direction_in', explain: 'activity_v2_status_received_explain' }
    if (action.satoshis < 0 && activityKind(action) === 'identity') return { label: 'activity_v2_status_submitted', explain: 'activity_v2_status_submitted_explain' }
  }
  return Object.prototype.hasOwnProperty.call(STATUS_KEYS, status) ? STATUS_KEYS[status as ActionStatus] : null
}

// Follow the same transaction through a refresh, even when it moves out of a filter.
// An unsigned row without an ID can only be identified within its original snapshot.
export function selectedActivity(selected: WalletAction | null, actions: readonly WalletAction[]): WalletAction | null {
  if (!selected || actions.includes(selected)) return selected
  if (!selected.txid) return null
  const matches = actions.filter(action => action.txid === selected.txid)
  return matches.length === 1 ? matches[0] : null
}

export function matchesFilter(action: Pick<WalletAction, 'satoshis' | 'status'>, filter: ActivityFilter): boolean {
  switch (filter) {
    case 'received': return activityDirection(action) === 'in'
    case 'sent': return activityDirection(action) === 'out'
    case 'pending': return activityState(action.status) === 'pending'
    default: return true
  }
}

/** A typed number with its separators and sign taken out ("1,500", "1 500", "-2500"), or null. */
export function amountDigits(text: string): string | null {
  const digits = text.replace(/[\s,._'’+\-−]/g, '')
  return /^\d+$/.test(digits) ? digits : null
}

/**
 * Whether an action matches what was typed: its description, transaction ID (any part, so a
 * pasted prefix finds it), status (raw and as shown), labels, `extra` words the screen knows
 * (who it was with, the description in plain words), and amount in satoshis ("1500" finds
 * +1,500 and −1,500; separators and a sign are ignored). Every word typed must match.
 */
export function matchesSearch(action: Pick<WalletAction, 'description' | 'txid' | 'status' | 'satoshis' | 'labels'>, query: string, statusLabel = '', extra: (string | null | undefined)[] = []): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const amount = String(Math.abs(action.satoshis))
  const haystack = [action.description, action.txid, action.status, statusLabel, ...(action.labels ?? []), ...extra].filter(Boolean).join(' ').toLowerCase()
  const whole = amountDigits(needle)
  if (whole && amount.includes(whole)) return true
  return needle.split(/\s+/).every(word => {
    if (haystack.includes(word)) return true
    const digits = amountDigits(word)
    return !!digits && amount.includes(digits)
  })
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

/**
 * Filter, then search: what the list shows. `searchText`: more words each action answers to.
 * `dates`: when each action was made and what "now" is, for the When filter (see ActivityDates).
 */
export function visibleActivity<T extends Pick<WalletAction, 'description' | 'txid' | 'status' | 'satoshis' | 'labels'>>(actions: T[], filter: ActivityFilter, query: string, statusLabel: (status: string, action: T) => string = () => '', advanced?: AdvancedFilter, searchText?: (action: T) => (string | null | undefined)[], dates?: ActivityDates<T>): T[] {
  const searching = !!query.trim()
  return actions.filter(action => matchesFilter(action, filter) && (!advanced || matchesAdvanced(action, advanced, dates)) && matchesSearch(action, query, statusLabel(action.status, action), searching && searchText ? searchText(action) : []))
}

/** A filter remembered for the session, when it is one this version knows. */
export function parseFilter(value: string | null | undefined): ActivityFilter {
  return (ACTIVITY_FILTERS as readonly string[]).includes(value ?? '') ? value as ActivityFilter : 'all'
}

/** What a row is called when the action has no description of its own (a translation key). */
export function fallbackTitleKey(action: Pick<WalletAction, 'satoshis' | 'status'>): string {
  if (activityState(action.status) !== 'confirmed') return 'activity_v2_title_neutral'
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

/** sessionStorage key for the chosen tab (scoped per wallet and network like the search). */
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
 * When (the date) reads each action's time from a second read (useActionTimes) or its own time
 * label. Older actions can have none: they show only with "Any time" (see matchesWhen).
 * ------------------------------------------------------------------------------------------- */

export const ACTIVITY_KINDS = ['address', 'identity', 'funding', 'app', 'other'] as const
export type ActivityKind = typeof ACTIVITY_KINDS[number]
export const ACTIVITY_STATES = ['confirmed', 'pending', 'failed'] as const
/** Any time, today, the last 7 or 30 days (counting today), or a range of local days. */
export const ACTIVITY_WHEN = ['any', 'today', '7d', '30d', 'custom'] as const
export type ActivityWhen = typeof ACTIVITY_WHEN[number]

export interface AdvancedFilter {
  states: ActivityState[]
  kinds: ActivityKind[]
  /** app domains, as in their "admin originator" label */
  apps: string[]
  tags: string[]
  /** bounds on the amount moved, in satoshis either way; null = open */
  min: number | null
  max: number | null
  /** when it was made */
  when: ActivityWhen
  /** with `when: 'custom'`: the first and last local day ("2026-03-12"); null = open */
  from: string | null
  to: string | null
}

export const NO_ADVANCED_FILTER: AdvancedFilter = { states: [], kinds: [], apps: [], tags: [], min: null, max: null, when: 'any', from: null, to: null }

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
  if (/^(admin |ts:|to-address:|from-address:|action time )/i.test(value)) return false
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

/** How many filters are on (each chosen value, each amount bound, and the date). */
export function advancedCount(filter: AdvancedFilter): number {
  return filter.states.length + filter.kinds.length + filter.apps.length + filter.tags.length + (filter.min !== null ? 1 : 0) + (filter.max !== null ? 1 : 0) + (dateFilterOn(filter) ? 1 : 0)
}

/** When each action was made (ms, or undefined when the wallet has no time for it) and the time now. */
export interface ActivityDates<T> {
  timeOf: (action: T) => number | undefined
  now: number
}

/** "2026-03-12" as a local day (see localDay), or null when it isn't a real date. */
export function dayOfDate(text: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const ms = Date.UTC(year, month - 1, day)
  const back = new Date(ms)
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null
  return Math.round(ms / 86_400_000)
}

/** A local day (see localDay) as "2026-03-12", the value a date field takes. */
export function dateOfDay(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10)
}

/** Whether the When filter narrows anything (a custom range needs at least one end). */
export function dateFilterOn(filter: Pick<AdvancedFilter, 'when' | 'from' | 'to'>): boolean {
  if (filter.when === 'custom') return dayOfDate(filter.from) !== null || dayOfDate(filter.to) !== null
  return filter.when === 'today' || filter.when === '7d' || filter.when === '30d'
}

/** A custom range that ends before it starts. */
export function dateRangeBad(filter: Pick<AdvancedFilter, 'when' | 'from' | 'to'>): boolean {
  const from = dayOfDate(filter.from), to = dayOfDate(filter.to)
  return filter.when === 'custom' && from !== null && to !== null && from > to
}

/** The local days the When filter keeps, both ends included (null = open), or null when it is off. */
export function whenRange(filter: Pick<AdvancedFilter, 'when' | 'from' | 'to'>, now: number): { start: number | null; end: number | null } | null {
  if (!dateFilterOn(filter)) return null
  const today = localDay(now)
  switch (filter.when) {
    case 'today': return { start: today, end: today }
    case '7d': return { start: today - 6, end: today }
    case '30d': return { start: today - 29, end: today }
    default: return { start: dayOfDate(filter.from), end: dayOfDate(filter.to) }
  }
}

/**
 * Whether a moment falls in the When filter, by local calendar day. An action with no known time
 * shows only when the filter is off ("Any time"): it can't be placed in any range.
 */
export function matchesWhen(time: number | undefined, filter: Pick<AdvancedFilter, 'when' | 'from' | 'to'>, now: number): boolean {
  const range = whenRange(filter, now)
  if (!range) return true
  if (time === undefined || !Number.isFinite(time)) return false
  const day = localDay(time)
  return (range.start === null || day >= range.start) && (range.end === null || day <= range.end)
}

/** Within a group any choice matches; across groups all must. Times default to the action's own label. */
export function matchesAdvanced<T extends Pick<WalletAction, 'labels' | 'status' | 'satoshis'>>(action: T, filter: AdvancedFilter, dates?: ActivityDates<T>): boolean {
  if (filter.states.length && !filter.states.includes(activityState(action.status))) return false
  if (filter.kinds.length && !filter.kinds.includes(activityKind(action))) return false
  if (filter.apps.length) { const app = activityApp(action); if (!app || !filter.apps.includes(app)) return false }
  if (filter.tags.length) { const tags = activityTags(action); if (!filter.tags.some(tag => tags.includes(tag))) return false }
  const amount = Math.abs(action.satoshis)
  if (filter.min !== null && amount < filter.min) return false
  if (filter.max !== null && amount > filter.max) return false
  if (dateFilterOn(filter) && !matchesWhen(dates ? dates.timeOf(action) : actionTimeOf(action), filter, dates?.now ?? Date.now())) return false
  return true
}

/** Flip one value in one of the list groups. */
export function toggleAdvanced<K extends 'states' | 'kinds' | 'apps' | 'tags'>(filter: AdvancedFilter, group: K, value: AdvancedFilter[K][number]): AdvancedFilter {
  const list = filter[group] as string[]
  return { ...filter, [group]: list.includes(value as string) ? list.filter(item => item !== value) : [...list, value] }
}

/** The sheet's filters as remembered (JSON), keeping only what this version knows. */
export function parseAdvanced(value: string | null | undefined): AdvancedFilter {
  try {
    const raw = JSON.parse(value || '{}') ?? {}
    const strings = (list: unknown) => Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []
    const bound = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
    return {
      states: strings(raw.states).filter((s): s is ActivityState => (ACTIVITY_STATES as readonly string[]).includes(s)),
      kinds: strings(raw.kinds).filter((k): k is ActivityKind => (ACTIVITY_KINDS as readonly string[]).includes(k)),
      apps: strings(raw.apps), tags: strings(raw.tags), min: bound(raw.min), max: bound(raw.max),
      when: (ACTIVITY_WHEN as readonly unknown[]).includes(raw.when) ? raw.when : 'any',
      from: dayOfDate(raw.from) !== null ? raw.from : null,
      to: dayOfDate(raw.to) !== null ? raw.to : null,
    }
  } catch { return NO_ADVANCED_FILTER }
}

/**
 * localStorage key for the sheet's filters (scoped per wallet and network): they are kept between
 * visits on this computer, until Clear. A relative date ("Last 7 days") is kept as that, so it
 * moves with the calendar.
 */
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

/* ------------------------------------------------------------------------------------------- *
 * Days. The wallet tells when an action was made only when listActions is asked with a BRC-114
 * time label ("action time from 0"): each action then carries "action time <ms>". Address
 * payments received here also carry "ts:<ms>" (Payments/AddressReceive.tsx).
 * ------------------------------------------------------------------------------------------- */

/** The label that asks listActions for every action with its time (BRC-114: from the epoch). */
export const ACTION_TIME_QUERY_LABEL = 'action time from 0'

const TIME_LABEL = /^(?:action time |ts:)(\d{1,15})$/

/** When an action was made (ms since the epoch), from its labels, or undefined. */
export function actionTimeOf(action: Pick<WalletAction, 'labels'>): number | undefined {
  for (const label of action.labels ?? []) {
    const match = TIME_LABEL.exec(label.trim())
    if (match) { const ms = Number(match[1]); if (ms > 0 && Number.isSafeInteger(ms)) return ms }
  }
  return undefined
}

/** The calendar day of a moment in local time, as a whole number (DST never splits a day). */
export function localDay(ms: number): number {
  const date = new Date(ms)
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
}

export interface DayGroup<T> {
  /** the local day (see localDay), or null when nothing in the list is dated */
  day: number | null
  /** a moment on that day, for its heading */
  time: number | null
  /** where the group's first item sits in the whole list */
  start: number
  items: T[]
}

/**
 * The list cut into days, keeping its order: each run of one day is a group. An undated item
 * (one the wallet has no time for) stays with the item above it; any at the top join the first
 * dated group. When nothing is dated the whole list is one group with no day, so no headings.
 */
export function groupByDay<T>(items: T[], timeOf: (item: T) => number | undefined): DayGroup<T>[] {
  const firstDated = items.findIndex(item => timeOf(item) !== undefined)
  if (firstDated < 0) return items.length ? [{ day: null, time: null, start: 0, items: [...items] }] : []
  const groups: DayGroup<T>[] = []
  let current: DayGroup<T> | null = null
  items.forEach((item, index) => {
    const time = timeOf(index < firstDated ? items[firstDated] : item)
    const day = time === undefined ? null : localDay(time)
    if (!current || (day !== null && day !== current.day)) {
      current = { day, time: time ?? null, start: index, items: [] }
      groups.push(current)
    }
    current.items.push(item)
  })
  return groups
}

const format = (locale: string | undefined, options: Intl.DateTimeFormatOptions, date: Date) => {
  try { return new Intl.DateTimeFormat(locale, options).format(date) } catch { return new Intl.DateTimeFormat(undefined, options).format(date) }
}
const capitalized = (text: string, locale: string | undefined) => {
  try { return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) } catch { return text.charAt(0).toUpperCase() + text.slice(1) }
}

/**
 * A day's heading, as Rainbow and Phantom put them: "Today", "Yesterday", the weekday for the
 * rest of the past week ("Tuesday"), then the date ("12 March", or "March 12" as the language
 * writes it), with the year when it isn't this year. `words` are the translated Today and Yesterday.
 */
export function dayHeading(time: number, now: number, locale: string | undefined, words: { today: string; yesterday: string }): string {
  const ago = localDay(now) - localDay(time)
  if (ago <= 0) return words.today // a clock a little ahead still reads as today
  if (ago === 1) return words.yesterday
  const date = new Date(time)
  if (ago < 7) return capitalized(format(locale, { weekday: 'long' }, date), locale)
  const withYear = date.getFullYear() !== new Date(now).getFullYear()
  return capitalized(format(locale, { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }, date), locale)
}
