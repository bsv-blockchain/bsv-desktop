/**
 * People this wallet paid from this device, for "Pay again" on Send (after Revolut's recents).
 *
 * Kept in localStorage per wallet identity and network, never sent anywhere: names come from
 * what the user chose when paying (no identity lookups are made to fill them in), and each
 * entry can be forgotten. Picking one only fills in the Send form; every payment still goes
 * through the review.
 *
 * Saved payments (outbox.ts) already list identity payments made here, so recipients found
 * there are folded in too: a wallet that paid people before this list existed has recents.
 */
import type { OutgoingPayment } from './messageBoxPayments'
import { validAmount } from './paymentProtocol'

export interface RecentRecipient {
  /** identity key (hex) or BSV address, as parsePaymentTarget reads it */
  recipient: string
  kind: 'identity' | 'address'
  /** the name the user picked them by, or '' (the page then shows the short key) */
  name: string
  lastAmount: number
  lastPaidAt: number
}

type Store = Pick<Storage, 'getItem' | 'setItem'>

export const RECENT_LIMIT = 8
const CHANGED_EVENT = 'payments-recents-changed'
const IDENTITY = /^(02|03)[0-9a-f]{64}$/i
const ADDRESS = /^[1mn][1-9A-HJ-NP-Za-km-z]{24,40}$/

export const recentsStorageKey = (identity: string, chain: string) => `payments-recent-v1:${identity}:${chain}`

function isRecent(row: any): row is RecentRecipient {
  if (!row || typeof row !== 'object') return false
  if (row.kind !== 'identity' && row.kind !== 'address') return false
  if (typeof row.recipient !== 'string' || !(row.kind === 'identity' ? IDENTITY : ADDRESS).test(row.recipient)) return false
  return typeof row.name === 'string' && row.name.length <= 120 && validAmount(row.lastAmount) && Number.isFinite(row.lastPaidAt)
}

/** The stored list, newest first. Anything unreadable is dropped rather than shown. */
export function parseRecents(raw: string | null): RecentRecipient[] {
  if (!raw) return []
  try {
    const rows: unknown = JSON.parse(raw)
    return Array.isArray(rows) ? rows.filter(isRecent).sort((a, b) => b.lastPaidAt - a.lastPaidAt).slice(0, RECENT_LIMIT) : []
  } catch { return [] }
}

const sameRecipient = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** `list` with `entry` at the front (replacing an earlier entry for them), capped. */
export function rememberRecipient(list: RecentRecipient[], entry: RecentRecipient): RecentRecipient[] {
  if (!isRecent(entry)) return list
  const earlier = list.find(row => sameRecipient(row.recipient, entry.recipient))
  // A payment made by pasting a key keeps the name chosen for them before.
  const named = { ...entry, name: entry.name || earlier?.name || '' }
  return [named, ...list.filter(row => !sameRecipient(row.recipient, entry.recipient))].slice(0, RECENT_LIMIT)
}

export function forgetRecipient(list: RecentRecipient[], recipient: string): RecentRecipient[] {
  return list.filter(row => !sameRecipient(row.recipient, recipient))
}

/**
 * The list with saved payments' recipients folded in (newest payment wins), without the
 * wallet's own identity and without anyone in `forgotten`.
 */
export function withSavedPayments(list: RecentRecipient[], saved: Pick<OutgoingPayment, 'recipient' | 'amount' | 'createdAt'>[], own: string, forgotten: ReadonlySet<string> = new Set()): RecentRecipient[] {
  const byKey = new Map<string, RecentRecipient>()
  for (const row of list) byKey.set(row.recipient.toLowerCase(), row)
  for (const row of saved) {
    const key = row.recipient.toLowerCase()
    if (!IDENTITY.test(row.recipient) || forgotten.has(key) || !validAmount(row.amount) || !Number.isFinite(row.createdAt)) continue
    const known = byKey.get(key)
    if (!known || known.lastPaidAt < row.createdAt) byKey.set(key, { recipient: row.recipient, kind: 'identity', name: known?.name || '', lastAmount: row.amount, lastPaidAt: row.createdAt })
  }
  return [...byKey.values()]
    .filter(row => !own || !sameRecipient(row.recipient, own))
    .sort((a, b) => b.lastPaidAt - a.lastPaidAt)
    .slice(0, RECENT_LIMIT)
}

/** Forgotten recipients are remembered as forgotten, so saved payments don't bring them back. */
export const forgottenStorageKey = (identity: string, chain: string) => `payments-recent-forgotten-v1:${identity}:${chain}`

export function readForgotten(key: string, store: Store | null = safeStorage()): Set<string> {
  try {
    const rows: unknown = JSON.parse(store?.getItem(key) || '[]')
    return new Set(Array.isArray(rows) ? rows.filter((row): row is string => typeof row === 'string').map(row => row.toLowerCase()) : [])
  } catch { return new Set() }
}

export function readRecents(key: string, store: Store | null = safeStorage()): RecentRecipient[] {
  try { return parseRecents(store?.getItem(key) ?? null) } catch { return [] }
}

/** Applies `change` to the stored list and the forgotten set; never throws (recents are a convenience). */
export function updateRecents(keys: { recents: string; forgotten: string }, change: (list: RecentRecipient[], forgotten: Set<string>) => RecentRecipient[], store: Store | null = safeStorage()): void {
  if (!store) return
  try {
    const forgotten = readForgotten(keys.forgotten, store)
    const before = forgotten.size
    const next = change(readRecents(keys.recents, store), forgotten)
    store.setItem(keys.recents, JSON.stringify(next))
    if (forgotten.size !== before || store.getItem(keys.forgotten) !== null) store.setItem(keys.forgotten, JSON.stringify([...forgotten]))
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { key: keys.recents } }))
  } catch { /* storage full or blocked: the payment itself is unaffected */ }
}

export function subscribeRecents(fn: (key: string) => void): () => void {
  const listener = (event: Event) => fn((event as CustomEvent<{ key: string }>).detail.key)
  window.addEventListener(CHANGED_EVENT, listener)
  return () => window.removeEventListener(CHANGED_EVENT, listener)
}

/** Two letters for an avatar: the name's initials, or the key's first characters after the prefix. */
export function recipientInitials(row: Pick<RecentRecipient, 'name' | 'recipient' | 'kind'>): string {
  const words = row.name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase()
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
  return (row.kind === 'identity' ? row.recipient.slice(2, 4) : row.recipient.slice(0, 2)).toUpperCase()
}

function safeStorage(): Store | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}
