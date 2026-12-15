/**
 * Chat commands in the desktop composer (BRC-218; the grammar is in services/messaging/commands.ts):
 * what the composer suggests as you type, how a typed recipient becomes a person (never a guess),
 * what an error says, /help's sections, fiat rates, and the local responses that only you see.
 * Pure, so it's tested on its own (test/messagesUi.test.ts).
 */
import { VERBS, readAmount, readInput, suggestVerbs, verbInfo, type CommandError, type VerbInfo } from '../../../services/messaging/commands'

const PERSON = /^0[23][0-9a-f]{64}$/i
const TOKEN = /^<@(0[23][0-9a-fA-F]{64})>$/

// ── What the composer shows while a command is typed ────────────────────────

export type CommandAssist =
  /** "/" and part of a verb: the list of verbs */
  | { kind: 'verbs'; prefix: string; verbs: VerbInfo[] }
  /** a known verb, then its arguments: what comes next (`<recipient>`, `<amount>`, `[memo]`), and whether the recipient is being typed */
  | { kind: 'args'; verb: VerbInfo; next?: string; recipient?: { from: number; query: string } }

/** The command being typed, if any. `caret`: suggestions only follow the end of what's typed. */
export function commandAssist (draft: string, caret: number): CommandAssist | undefined {
  if (!draft.startsWith('/') || draft.startsWith('//') || caret !== draft.length) return undefined
  const verbOnly = /^\/([A-Za-z0-9-]*)$/.exec(draft)
  if (verbOnly) return { kind: 'verbs', prefix: verbOnly[1], verbs: suggestVerbs(verbOnly[1]) }
  const input = readInput(draft)
  if (input.kind !== 'command') return undefined
  const verb = verbInfo(input.verb)
  if (!verb || verb.status !== 'run') return undefined
  const after = draft.slice(draft.indexOf(' ') + 1)
  return { kind: 'args', verb, ...nextArg(verb, after, draft.length - after.length) }
}

/** The usage line's arguments: "/pay <recipient> <amount> [memo]" → ['<recipient>', '<amount>', '[memo]']. */
export const usageArgs = (verb: VerbInfo): string[] => verb.usage.split(/\s+/).slice(1).filter(a => /^[<[]/.test(a))

/**
 * Which argument the person is on: the first not yet given. While the recipient is the one being
 * typed, `recipient` says where it starts and what's typed of it (for the people picker).
 */
export function nextArg (verb: VerbInfo, rest: string, offset: number): { next?: string; recipient?: { from: number; query: string } } {
  const args = usageArgs(verb)
  const tokens = rest.split(/\s+/).filter(Boolean)
  const typing = !/\s$/.test(rest) && tokens.length > 0
  const done = typing ? tokens.slice(0, -1) : tokens
  let at = 0
  for (const arg of args) {
    if (/recipient|agent/.test(arg)) {
      if (at < done.length) { at++; continue }
      if (typing && at === done.length) {
        const current = tokens[tokens.length - 1]
        return { next: arg, recipient: { from: offset + rest.length - current.length, query: current.replace(/^@/, '') } }
      }
      return { next: arg, recipient: { from: offset + rest.length, query: '' } }
    }
    if (/amount/.test(arg)) {
      const read = readAmount(done.slice(at))
      if (read && !('error' in read)) { at += read.used; continue }
      return { next: arg }
    }
    // A free-text argument (memo, command): hinted until something's typed there.
    return at < tokens.length ? {} : { next: arg }
  }
  return {}
}

// ── Recipients ──────────────────────────────────────────────────────────────

export interface Resolver {
  /** people picked from the suggestions (as with mentions): "@Name" → them */
  picked: Array<{ name: string; who: string }>
  /** the chat's people */
  people: string[]
  nameOf: (who: string) => string
  /** saved people: their identifier and name */
  contacts: Array<{ recipient: string; name?: string }>
}

/**
 * A recipient token to a person: a picked "@Name" (already a mention token by then), a pasted
 * identifier, or a name that exactly one person has among the chat's people and your contacts
 * together. A member's name is their own choice, so one who calls themselves "Mum" never wins over
 * your contact Mum: two people with the name is refused. Nothing else: no near matches, no
 * guessing between two (BRC-218 4.4).
 */
export function resolveRecipient (token: string, r: Resolver): string | undefined {
  const mention = TOKEN.exec(token)
  if (mention) return mention[1].toLowerCase()
  if (PERSON.test(token)) return token.toLowerCase()
  const name = token.replace(/^@/, '').trim().toLocaleLowerCase()
  if (!name) return undefined
  const one = (list: Set<string>) => (list.size === 1 ? [...list][0] : undefined)
  const picked = new Set(r.picked.filter(p => p.name.toLocaleLowerCase() === name).map(p => p.who.toLowerCase()))
  if (picked.size) return one(picked)
  const matches = new Set<string>()
  for (const p of r.people) if (r.nameOf(p).trim().toLocaleLowerCase() === name) matches.add(p.toLowerCase())
  for (const c of r.contacts) if (PERSON.test(c.recipient) && (c.name ?? '').trim().toLocaleLowerCase() === name) matches.add(c.recipient.toLowerCase())
  return one(matches)
}

// ── Errors, in plain words ──────────────────────────────────────────────────

export type RunError = CommandError | { error: 'rate'; currency: string } | { error: 'self' } | { error: 'notHere'; name: string } | { error: 'notYourRequest' } | { error: 'whichRequest' }

/** The translation key and values for an error (local response). */
export function errorText (e: RunError): { key: string; values?: Record<string, string> } {
  switch (e.error) {
    case 'unsupported':
      return e.status === 'declined' ? { key: 'msg_cmd_err_declined', values: { verb: e.verb } }
        : e.status === 'reserved' ? { key: 'msg_cmd_err_reserved', values: { verb: e.verb } }
        : { key: 'msg_cmd_err_unknown', values: { verb: e.verb } }
    case 'recipient': return e.typed ? { key: 'msg_cmd_err_who', values: { typed: e.typed } } : { key: 'msg_cmd_err_who_missing' }
    case 'amount': return { key: 'msg_cmd_err_amount' }
    case 'decimals': return { key: 'msg_cmd_err_decimals' }
    case 'bind': return { key: 'msg_cmd_err_bind' }
    case 'extra': return { key: 'msg_cmd_err_extra', values: { verb: e.verb } }
    case 'rate': return { key: 'msg_cmd_err_rate', values: { currency: e.currency } }
    case 'self': return { key: 'msg_cmd_err_self' }
    case 'notHere': return { key: 'msg_cmd_err_not_here', values: { name: e.name } }
    case 'notYourRequest': return { key: 'msg_cmd_err_not_request' }
    case 'whichRequest': return { key: 'msg_cmd_err_which_request' }
  }
}

// ── /help ───────────────────────────────────────────────────────────────────

/** /help's sections, or one command (`/help pay`); unknown topics fall back to all. */
export function helpSections (topic?: string): { one?: VerbInfo; run: VerbInfo[]; declined: VerbInfo[]; reserved: VerbInfo[] } {
  const one = topic ? verbInfo(topic) : undefined
  return { ...(one ? { one } : {}), run: VERBS.filter(v => v.status === 'run'), declined: VERBS.filter(v => v.status === 'declined'), reserved: VERBS.filter(v => v.status === 'reserved') }
}

// ── Amounts ─────────────────────────────────────────────────────────────────

/** How old the app's bitcoin rate may be for a command to use it (it refreshes every 5 minutes; older means refreshing failed). */
export const RATE_MAX_AGE_MS = 15 * 60_000

/**
 * How old a rate between two currencies (dollars to yen, say) may be. They're published about
 * once a working day, so a few days covers a weekend; an older one means fetching failed and only
 * an old copy (or the wallet's built-in fallback) is left, so the command is refused.
 */
export const FIAT_MAX_AGE_MS = 4 * 24 * 60 * 60_000

/** Units of a currency per US dollar, and when the rate source published it. */
export interface FiatRate { perUSD: number; at: Date | number | string }

const time = (when: unknown): number => when instanceof Date ? when.getTime() : typeof when === 'number' ? when : typeof when === 'string' ? Date.parse(when) : NaN
const fresh = (when: unknown, maxAge: number, now: number): boolean => { const at = time(when); return Number.isFinite(at) && now - at <= maxAge && at <= now + 60_000 }

/**
 * Satoshis per unit of a currency: US dollars from the app's bitcoin rate (no older than
 * RATE_MAX_AGE_MS), any other currency through its rate to the dollar fetched for the command
 * (`fiat`, no older than FIAT_MAX_AGE_MS). Nothing otherwise: a command is refused rather than
 * priced with an old rate.
 */
export function ratesFrom (rates: { satoshisPerUSD?: number; whenUpdated?: unknown; fiat?: Record<string, FiatRate> }, now = Date.now()): (currency: string) => number | undefined {
  const usd = rates.satoshisPerUSD
  const ok = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
  const usable = ok(usd) && fresh(rates.whenUpdated, RATE_MAX_AGE_MS, now)
  return currency => {
    if (!usable) return undefined
    const code = currency.toUpperCase()
    if (code === 'USD') return usd
    const rate = rates.fiat?.[code]
    return rate && ok(rate.perUSD) && fresh(rate.at, FIAT_MAX_AGE_MS, now) ? usd / rate.perUSD : undefined
  }
}

/**
 * Confirming a /request typed in a currency: its satoshis are worked out again (`fresh`), as the
 * sheet may have been open a while. The same: it's sent. Moved: the sheet shows the new amount and
 * nothing goes until that's confirmed. No usable rate now: refused.
 */
export function recheckRequest (shown: number, fresh: number | RunError): { kind: 'send' } | { kind: 'changed'; sats: number } | { kind: 'refuse'; error: RunError } {
  if (typeof fresh !== 'number') return { kind: 'refuse', error: fresh }
  return fresh === shown ? { kind: 'send' } : { kind: 'changed', sats: fresh }
}

/** "1,000 sats", grouped the way the command line shows it (always English digits: it's what people type). */
export const satsLabel = (sats: number): string => `${sats.toLocaleString('en-US')} ${sats === 1 ? 'sat' : 'sats'}`

/**
 * A fiat figure as money in the app's language ("$2.50", "2,50 €", "¥300"); a code Intl doesn't
 * know reads as the code and the figure ("XYZ 2.5"), never as dollars.
 */
export function fiatLabel (fiat: { currency: string; value: number }, locale?: string): string {
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency: fiat.currency.toUpperCase() }).format(fiat.value) } catch { return `${fiat.currency.toUpperCase()} ${fiat.value}` }
}

// ── Requests ────────────────────────────────────────────────────────────────

export type RequestStatus = 'waiting' | 'paid' | 'cancelled'
export const requestStatus = (r: { paid?: unknown; cancelled?: unknown }): RequestStatus => (r.paid ? 'paid' : r.cancelled ? 'cancelled' : 'waiting')

/** Your requests still waiting to be paid, newest first, across chats. */
export function openRequests<M extends { id: string; chat: string; own: boolean; at: string; deleted?: boolean; request?: { paid?: unknown; cancelled?: unknown } }> (messages: Iterable<M>): M[] {
  const out: M[] = []
  for (const m of messages) if (m.own && m.request && !m.deleted && requestStatus(m.request) === 'waiting') out.push(m)
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

// ── Local responses (only you see them) ─────────────────────────────────────

export type LocalResponse =
  | { id: string; kind: 'help'; topic?: string }
  | { id: string; kind: 'whois'; person: string; at: number }
  | { id: string; kind: 'standing'; at: number }
  | { id: string; kind: 'error'; error: RunError }

/** A local response before it has an id (each kind keeps its own fields). */
export type NewResponse = LocalResponse extends infer R ? (R extends LocalResponse ? Omit<R, 'id'> : never) : never

let counter = 0
/** A local response, with an id for this chat view. Never sent, never saved. */
export function localResponse<R extends NewResponse> (r: R): R & { id: string } {
  counter += 1
  return { ...r, id: `local-${counter}` }
}

/** Keeps the newest few: they pile up below the chat, so old ones go. */
export const pushResponse = (list: LocalResponse[], next: LocalResponse, max = 3): LocalResponse[] => [...list, next].slice(-max)
