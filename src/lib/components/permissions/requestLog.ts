import { groupedIdentifier, isIdentifier } from '../sigil/identityDisplay'
/**
 * The request log: what apps asked this wallet for and how each request was answered (after
 * Rabby's signature history and 1Password's activity log). Shown as "Recent requests" on an
 * app's page and on All app permissions.
 *
 * Kept on this computer, per wallet (identity key) and network, in localStorage:
 *   request-log-v1:<identityKey>:<chain> → { v: 1, entries: RequestLogEntry[] } (newest first)
 *
 * Capped at MAX_ENTRIES entries and MAX_AGE_MS of age, whichever is hit first. It is a record for
 * the person, never a security decision: nothing is granted or refused because of it.
 *
 * Written from PermissionQueueManager (the one place every request and answer passes through):
 * the request is noted when it arrives (`draftFromRequest`), the answer when the permissions
 * manager is told it (`grantOutcome`), or at once for blocked apps and "Until I lock" repeats.
 *
 * Pure: every function takes the storage it works on, so it runs in tests without a DOM.
 */
import { normalizeOrigin } from './approvalHistory'
import { blockHost } from './blockedApps'

export interface LogStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
  removeItem? (key: string): void
}

export type RequestKind = 'spend' | 'protocol' | 'basket' | 'certificate' | 'counterparty' | 'group'

/**
 * - `approved`: allowed this once ("Just this time", or a single payment)
 * - `remembered`: allowed and kept (`duration` says for how long)
 * - `session`: allowed "Until I lock"
 * - `auto`: allowed without a prompt, by an earlier "Until I lock" answer (or a rule the wallet keeps)
 * - `autopaid`: a small payment paid without a prompt, by auto-pay (services/autoPay)
 * - `denied`: the person said no
 * - `blocked`: refused without a prompt, because the app is blocked
 * - `cancelled`: the app stopped waiting before it was answered
 */
export type RequestOutcome = 'approved' | 'remembered' | 'session' | 'auto' | 'autopaid' | 'denied' | 'blocked' | 'cancelled'

/** How long a remembered approval lasts. */
export type RememberedFor = 'days30' | 'always'

export interface RequestDraft {
  kind: RequestKind
  /** the site as it asked: lower case, no scheme or path (approvalHistory's normalizeOrigin) */
  origin: string
  /** a payment's amount, or a spending limit's ceiling, in sats */
  sats?: number
  /** the app's own words for why it asks */
  description?: string
  /** which protocol, basket, certificate type or key it is about */
  detail?: string
  /** asked again because an earlier approval ran out */
  renewal?: boolean
}

export interface RequestLogEntry extends RequestDraft {
  id: string
  /** ms since epoch */
  at: number
  outcome: RequestOutcome
  duration?: RememberedFor
}

type Store = { v: 1; entries: RequestLogEntry[] }

export const REQUEST_LOG_KEY_PREFIX = 'request-log-v1'
/** Fired on window after the log changes, so open lists can re-read. */
export const REQUEST_LOG_CHANGED_EVENT = 'request-log-changed'
/** Entries kept per wallet and network; the oldest go past this. */
export const MAX_ENTRIES = 1000
/** Entries older than this are dropped. */
export const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000
const MAX_TEXT = 200

export const KINDS: readonly RequestKind[] = ['spend', 'protocol', 'basket', 'certificate', 'counterparty', 'group']
export const OUTCOMES: readonly RequestOutcome[] = ['approved', 'remembered', 'session', 'auto', 'autopaid', 'denied', 'blocked', 'cancelled']

export interface LogScope { identityKey: string; chain: string }

export const requestLogKey = (scope: LogScope): string => `${REQUEST_LOG_KEY_PREFIX}:${scope.identityKey}:${scope.chain}`
const validScope = (scope: LogScope | null | undefined): scope is LogScope => !!scope?.identityKey && !!scope?.chain

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return undefined
  return trimmed.length > MAX_TEXT ? `${trimmed.slice(0, MAX_TEXT - 1)}…` : trimmed
}
const sats = (value: unknown): number | undefined => {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined
}

function clean (value: any): RequestLogEntry | null {
  if (!value || typeof value !== 'object') return null
  if (typeof value.id !== 'string' || !value.id) return null
  if (!Number.isFinite(value.at)) return null
  if (!KINDS.includes(value.kind) || !OUTCOMES.includes(value.outcome)) return null
  const origin = normalizeOrigin(value.origin)
  if (!origin) return null
  const entry: RequestLogEntry = { id: value.id, at: value.at, kind: value.kind, outcome: value.outcome, origin }
  const amount = sats(value.sats)
  if (amount !== undefined) entry.sats = amount
  const description = text(value.description)
  if (description) entry.description = description
  const detail = text(value.detail)
  if (detail) entry.detail = detail
  if (value.renewal === true) entry.renewal = true
  if (value.outcome === 'remembered' && (value.duration === 'days30' || value.duration === 'always')) entry.duration = value.duration
  return entry
}

function load (storage: LogStorage, scope: LogScope): Store {
  try {
    const parsed = JSON.parse(storage.getItem(requestLogKey(scope)) || 'null')
    if (parsed?.v === 1 && Array.isArray(parsed.entries)) {
      return { v: 1, entries: parsed.entries.map(clean).filter(Boolean) as RequestLogEntry[] }
    }
  } catch { /* unreadable: start over */ }
  return { v: 1, entries: [] }
}

/** Newest first, nothing older than MAX_AGE_MS, at most MAX_ENTRIES. */
export function prune (entries: RequestLogEntry[], now: number): RequestLogEntry[] {
  return [...entries]
    .filter(e => e.at >= now - MAX_AGE_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_ENTRIES)
}

function save (storage: LogStorage, scope: LogScope, entries: RequestLogEntry[]): void {
  try { storage.setItem(requestLogKey(scope), JSON.stringify({ v: 1, entries })) } catch { /* full or blocked: a record, so drop it */ }
}

let counter = 0
const newId = (now: number) => `${now.toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** Adds one answered request to the log. Returns the entry, or null when there is no wallet or site. */
export function appendRequestLog (
  storage: LogStorage, scope: LogScope | null | undefined,
  draft: RequestDraft, outcome: RequestOutcome,
  opts: { duration?: RememberedFor; now?: number } = {}
): RequestLogEntry | null {
  if (!validScope(scope)) return null
  const now = opts.now ?? Date.now()
  const entry = clean({ ...draft, id: newId(now), at: now, outcome, duration: opts.duration })
  if (!entry) return null
  const store = load(storage, scope)
  save(storage, scope, prune([entry, ...store.entries], now))
  return entry
}

/** The log, newest first, limited to one app (matched by host, as blocks and grants are) when `origin` is given. */
export function listRequestLog (
  storage: LogStorage, scope: LogScope | null | undefined,
  opts: { origin?: string; now?: number } = {}
): RequestLogEntry[] {
  if (!validScope(scope)) return []
  const entries = prune(load(storage, scope).entries, opts.now ?? Date.now())
  if (!opts.origin) return entries
  const host = blockHost(opts.origin)
  return host ? entries.filter(e => blockHost(e.origin) === host) : []
}

/** Clears the log, or only one app's entries when `origin` is given. */
export function clearRequestLog (storage: LogStorage, scope: LogScope | null | undefined, opts: { origin?: string } = {}): void {
  if (!validScope(scope)) return
  if (!opts.origin) {
    try {
      if (storage.removeItem) storage.removeItem(requestLogKey(scope))
      else save(storage, scope, [])
    } catch { /* blocked */ }
    return
  }
  const host = blockHost(opts.origin)
  const store = load(storage, scope)
  const kept = store.entries.filter(e => blockHost(e.origin) !== host)
  if (kept.length !== store.entries.length) save(storage, scope, kept)
}

// ---------------------------------------------------------------------------
// Filters and words
// ---------------------------------------------------------------------------

export type LogFilter = 'all' | 'approved' | 'denied'
export const LOG_FILTERS: readonly LogFilter[] = ['all', 'approved', 'denied']

/** Approved covers every way a request went ahead; denied every way it didn't (cancelled is neither). */
export function outcomeGroup (outcome: RequestOutcome): 'approved' | 'denied' | 'other' {
  if (outcome === 'approved' || outcome === 'remembered' || outcome === 'session' || outcome === 'auto' || outcome === 'autopaid') return 'approved'
  if (outcome === 'denied' || outcome === 'blocked') return 'denied'
  return 'other'
}

export function filterRequestLog (entries: RequestLogEntry[], filter: LogFilter): RequestLogEntry[] {
  return filter === 'all' ? entries : entries.filter(e => outcomeGroup(e.outcome) === filter)
}

export function countByFilter (entries: RequestLogEntry[]): Record<LogFilter, number> {
  const counts: Record<LogFilter, number> = { all: entries.length, approved: 0, denied: 0 }
  for (const e of entries) {
    const group = outcomeGroup(e.outcome)
    if (group !== 'other') counts[group] += 1
  }
  return counts
}

/** The translation key of what was asked (`reqlog_kind_*`); a spend with an amount uses `reqlog_kind_spend_amount`. */
export function kindLabelKey (entry: Pick<RequestLogEntry, 'kind' | 'sats'>): string {
  if (entry.kind === 'spend' && typeof entry.sats === 'number') return 'reqlog_kind_spend_amount'
  return `reqlog_kind_${entry.kind}`
}

/** The translation key of how it was answered (`reqlog_outcome_*`). */
export function outcomeLabelKey (entry: Pick<RequestLogEntry, 'outcome' | 'duration'>): string {
  if (entry.outcome === 'remembered') return entry.duration === 'days30' ? 'reqlog_outcome_remembered_30_days' : 'reqlog_outcome_remembered_always'
  if (entry.outcome === 'autopaid') return 'autopay_reqlog_outcome'
  return `reqlog_outcome_${entry.outcome}`
}

/** "2 hours ago", "yesterday", in the given language (Intl.RelativeTimeFormat). */
export function relativeTime (at: number, now: number, locale = 'en'): string {
  let format: Intl.RelativeTimeFormat
  try { format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }) }
  catch { format = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' }) }
  const ago = Math.max(0, now - at)
  const minute = 60_000; const hour = 60 * minute; const day = 24 * hour
  if (ago < minute) return format.format(0, 'second')
  if (ago < hour) return format.format(-Math.floor(ago / minute), 'minute')
  if (ago < day) return format.format(-Math.floor(ago / hour), 'hour')
  if (ago < 7 * day) return format.format(-Math.floor(ago / day), 'day')
  if (ago < 30 * day) return format.format(-Math.floor(ago / (7 * day)), 'week')
  return format.format(-Math.max(1, Math.floor(ago / (30 * day))), 'month')
}

// ---------------------------------------------------------------------------
// From the permissions manager's requests and answers
// ---------------------------------------------------------------------------

/** The gate kinds PermissionQueueManager uses, mapped to log kinds. */
export type QueueKind = 'spending' | 'protocol' | 'basket' | 'certificate' | 'counterparty' | 'group'

const shortKey = (key: string) => key && isIdentifier(key) ? groupedIdentifier(key) : (key.length <= 14 ? key : `${key.slice(0, 8)}…${key.slice(-4)}`)

/** What the log keeps of a request as the permission callback receives it. */
export function draftFromRequest (kind: QueueKind, request: any): RequestDraft | null {
  const origin = normalizeOrigin(request?.originator)
  if (!origin) return null
  const renewal = request?.renewal === true ? { renewal: true } : {}
  const description = text(request?.reason ?? request?.description)
  const base = { origin, ...(description ? { description } : {}), ...renewal }
  switch (kind) {
    case 'spending':
      return { kind: 'spend', ...base, ...(sats(request?.spending?.satoshis) !== undefined ? { sats: sats(request.spending.satoshis) } : {}) }
    case 'protocol': {
      const id = request?.protocolID
      const name = Array.isArray(id) ? id[1] : id
      return { kind: 'protocol', ...base, ...(text(name) ? { detail: text(name) } : {}) }
    }
    case 'basket':
      return { kind: 'basket', ...base, ...(text(request?.basket) ? { detail: text(request.basket) } : {}) }
    case 'certificate': {
      const type = text(request?.certificate?.certType)
      return { kind: 'certificate', ...base, ...(type ? { detail: shortKey(type) } : {}) }
    }
    case 'counterparty': {
      let party = request?.counterparty
      if (!party && typeof request?.requestID === 'string' && request.requestID.startsWith('group-peer:')) {
        party = request.requestID.split(':').pop()
      }
      return { kind: 'counterparty', ...base, ...(text(party) ? { detail: shortKey(text(party)!) } : {}) }
    }
    case 'group': {
      const limit = sats(request?.permissions?.spendingAuthorization?.amount)
      return { kind: 'group', ...base, ...(limit ? { sats: limit } : {}) }
    }
  }
  return null
}

export type AnswerMethod = 'grant' | 'deny' | 'grantGrouped' | 'denyGrouped' | 'dismissGrouped' | 'grantCounterparty' | 'denyCounterparty'

/**
 * How an answer to the permissions manager reads in the log.
 * - `grant` ({ ephemeral, expiry }): ephemeral is once (or "Until I lock" when `session`), else remembered.
 *   A toolbox session grant (`sessionDurationMs`, grouped or single) is "Until I lock".
 * - grouped / counterparty grants with nothing granted are how those prompts say no.
 * - dismissing a grouped request is the counterparty prompt's no.
 */
export function grantOutcome (
  method: AnswerMethod, params: any, opts: { session?: boolean; nowMs?: number } = {}
): { outcome: RequestOutcome; duration?: RememberedFor } {
  const remembered = (expiry: unknown): { outcome: RequestOutcome; duration: RememberedFor } =>
    ({ outcome: 'remembered', duration: typeof expiry === 'number' && expiry > 0 ? 'days30' : 'always' })
  switch (method) {
    case 'grant':
      if (params?.ephemeral) return { outcome: opts.session ? 'session' : 'approved' }
      if (params?.sessionDurationMs !== undefined) return { outcome: 'session' }
      return remembered(params?.expiry)
    case 'grantGrouped': {
      const g = params?.granted ?? {}
      const any = ['protocolPermissions', 'basketAccess', 'certificateAccess'].some(k => Array.isArray(g[k]) && g[k].length > 0) || !!g.spendingAuthorization
      if (!any) return { outcome: 'denied' }
      return params?.sessionDurationMs !== undefined ? { outcome: 'session' } : remembered(params?.expiry)
    }
    case 'grantCounterparty': {
      const protocols = params?.granted?.protocols
      return Array.isArray(protocols) && protocols.length > 0 ? remembered(params?.expiry) : { outcome: 'denied' }
    }
    default:
      return { outcome: 'denied' }
  }
}
