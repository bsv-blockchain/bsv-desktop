/**
 * The address book, kept pure so it can be tested.
 *
 * Two kinds of contact, stored where each belongs:
 *   identity  a person's identity key. Saved in the wallet's own encrypted contacts basket
 *             (@bsv/sdk ContactsManager, the Metanet standard), so it follows the wallet to other
 *             devices and other BRC-100 apps show the name. Each save or removal is a small
 *             transaction.
 *   address   a BSV address. The standard can't hold one, so these stay on this device, per
 *             wallet identity and network (an address is only good on one network).
 *
 * Our own fields ride in the SDK record's metadata: favourite, how they were added, when, and the
 * certified name they had when saved (what the key check compares against before paying).
 */
import type { DisplayableIdentity } from '@bsv/sdk'

export type ContactKind = 'identity' | 'address'
export type ContactSource = 'manual' | 'scan' | 'pay' | 'search' | 'suggested'

export interface Contact {
  kind: ContactKind
  /** identity key (hex) or BSV address */
  recipient: string
  /** what the user calls them */
  name: string
  favourite: boolean
  source: ContactSource
  addedAt: number
  /** the name their identity certificate gave when they were saved; the key check compares to it */
  certifiedName?: string
  avatarURL?: string
  /** the certifier's label ("Phone", "Email"…), from the certificate */
  badgeLabel?: string
  /** a person kept on this device only, because the wallet couldn't pay for the save; synced later */
  localOnly?: boolean
}

export const IDENTITY_KEY = /^(02|03)[0-9a-f]{64}$/i
export const BSV_ADDRESS = /^[1mn][1-9A-HJ-NP-Za-km-z]{24,40}$/
export const NAME_MAX = 60
const SOURCES: readonly ContactSource[] = ['manual', 'scan', 'pay', 'search', 'suggested']

export const contactId = (contact: Pick<Contact, 'recipient'>) => contact.recipient.toLowerCase()
export const sameRecipient = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const shortRecipient = (value: string) => value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value
export const contactLabel = (contact: Pick<Contact, 'name' | 'recipient'>) => contact.name.trim() || shortRecipient(contact.recipient)

/** A name to keep: trimmed, no control characters, not too long. Blank stays blank (the label then falls back). */
export function cleanName(name: string): string {
  return Array.from(name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, NAME_MAX).join('')
}

export function kindOf(recipient: string): ContactKind | null {
  const value = recipient.trim()
  return IDENTITY_KEY.test(value) ? 'identity' : BSV_ADDRESS.test(value) ? 'address' : null
}

/* ----------------------------- the SDK record (identity contacts) ----------------------------- */

/** The record the SDK stores: a displayable identity and our metadata. */
export function toStored(contact: Contact): { identity: DisplayableIdentity; metadata: Record<string, unknown> } {
  const key = contact.recipient.toLowerCase()
  return {
    identity: { name: contactLabel(contact), avatarURL: contact.avatarURL ?? '', abbreviatedKey: `${key.slice(0, 10)}...`, identityKey: key, badgeIconURL: '', badgeLabel: contact.badgeLabel ?? '', badgeClickURL: '' },
    metadata: { favourite: contact.favourite, source: contact.source, addedAt: contact.addedAt, ...(contact.certifiedName ? { certifiedName: contact.certifiedName } : {}) },
  }
}

/** A stored SDK contact as ours; another app's record (no metadata) reads as a manual contact. */
export function fromStored(row: DisplayableIdentity & { metadata?: Record<string, any> }): Contact | null {
  if (!row || typeof row.identityKey !== 'string' || !IDENTITY_KEY.test(row.identityKey)) return null
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  return {
    kind: 'identity',
    recipient: row.identityKey.toLowerCase(),
    name: cleanName(typeof row.name === 'string' ? row.name : ''),
    favourite: meta.favourite === true,
    source: SOURCES.includes(meta.source) ? meta.source : 'manual',
    addedAt: Number.isFinite(meta.addedAt) ? meta.addedAt : 0,
    ...(typeof meta.certifiedName === 'string' && meta.certifiedName ? { certifiedName: meta.certifiedName } : {}),
    ...(row.avatarURL ? { avatarURL: row.avatarURL } : {}),
    ...(row.badgeLabel ? { badgeLabel: row.badgeLabel } : {}),
  }
}

/* ------------------------------- address contacts (this device) ------------------------------- */

export const addressBookKey = (identity: string, chain: string) => `contacts-addresses-v1:${identity}:${chain}`

/** Address contacts as stored; anything unreadable is dropped rather than shown. */
export function parseAddressBook(raw: string | null): Contact[] {
  if (!raw) return []
  try {
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows)) return []
    const seen = new Set<string>()
    return rows.flatMap(row => {
      if (!row || typeof row !== 'object' || typeof row.recipient !== 'string' || !BSV_ADDRESS.test(row.recipient) || seen.has(row.recipient)) return []
      seen.add(row.recipient)
      return [{ kind: 'address' as const, recipient: row.recipient, name: cleanName(typeof row.name === 'string' ? row.name : ''), favourite: row.favourite === true, source: SOURCES.includes(row.source) ? row.source : 'manual', addedAt: Number.isFinite(row.addedAt) ? row.addedAt : 0 }]
    })
  } catch { return [] }
}

export const serializeAddressBook = (contacts: Contact[]) => JSON.stringify(contacts.filter(contact => contact.kind === 'address').map(({ kind, recipient, name, favourite, source, addedAt }) => ({ kind, recipient, name, favourite, source, addedAt })))

/** `list` with `contact` saved: replaces the one for the same recipient, or adds it. */
export function upsertContact(list: Contact[], contact: Contact): Contact[] {
  const index = list.findIndex(row => sameRecipient(row.recipient, contact.recipient))
  return index < 0 ? [...list, contact] : list.map((row, at) => at === index ? contact : row)
}

export const removeContact = (list: Contact[], recipient: string) => list.filter(row => !sameRecipient(row.recipient, recipient))

/* ------------------------- people not yet synced (this device, for now) ------------------------ */

/** People saved while the wallet had no money for the save: kept here until a save goes through. */
export const localBookKey = (identity: string, chain: string) => `contacts-local-v1:${identity}:${chain}`

export function parseLocalBook(raw: string | null): Contact[] {
  if (!raw) return []
  try {
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows)) return []
    const seen = new Set<string>()
    return rows.flatMap(row => {
      if (!row || typeof row !== 'object' || typeof row.recipient !== 'string' || !IDENTITY_KEY.test(row.recipient)) return []
      const recipient = row.recipient.toLowerCase()
      if (seen.has(recipient)) return []
      seen.add(recipient)
      return [{
        kind: 'identity' as const, recipient, name: cleanName(typeof row.name === 'string' ? row.name : ''), favourite: row.favourite === true,
        source: SOURCES.includes(row.source) ? row.source : 'manual', addedAt: Number.isFinite(row.addedAt) ? row.addedAt : 0, localOnly: true,
        ...(typeof row.certifiedName === 'string' && row.certifiedName ? { certifiedName: row.certifiedName } : {}),
        ...(typeof row.avatarURL === 'string' && row.avatarURL ? { avatarURL: row.avatarURL } : {}),
        ...(typeof row.badgeLabel === 'string' && row.badgeLabel ? { badgeLabel: row.badgeLabel } : {}),
      }]
    })
  } catch { return [] }
}

export const serializeLocalBook = (contacts: Contact[]) => JSON.stringify(contacts.filter(contact => contact.kind === 'identity').map(({ recipient, name, favourite, source, addedAt, certifiedName, avatarURL, badgeLabel }) => ({ recipient, name, favourite, source, addedAt, certifiedName, avatarURL, badgeLabel })))

/* --------------------------------------- reading the list ------------------------------------- */

/** Favourites first, then by name (people without one after, by when they were added). */
export function sortContacts(list: Contact[], locale?: string): Contact[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return [...list].sort((a, b) => Number(b.favourite) - Number(a.favourite) || Number(!a.name) - Number(!b.name) || collator.compare(a.name, b.name) || b.addedAt - a.addedAt)
}

/** Whether a contact matches what was typed: name, certified name, or any part of the key or address. */
export function matchesContact(contact: Contact, query: string): boolean {
  const needle = query.trim().toLowerCase().replace(/^@/, '')
  if (!needle) return true
  const haystack = [contact.name, contact.certifiedName, contact.badgeLabel].filter(Boolean).join(' ').toLowerCase()
  return needle.split(/\s+/).every(word => haystack.includes(word)) || contact.recipient.toLowerCase().includes(needle)
}

/**
 * Contacts by lower-cased recipient, built once per list and built again when the list's length
 * changes (an import adds to its own list as it goes). Names and faces in Messages look people up
 * hundreds of times a render (measured: 4.3 ms for 300 lookups in 500 contacts by search, 0.03 ms
 * by index). A list whose rows are replaced in place, at the same length, needs a new array.
 */
const contactIndexes = new WeakMap<Contact[], { length: number; byKey: Map<string, Contact> }>()
export const findContact = (list: Contact[], recipient: string | undefined | null): Contact | undefined => {
  if (!recipient) return undefined
  let index = contactIndexes.get(list)
  if (!index || index.length !== list.length) {
    const byKey = new Map<string, Contact>()
    // The first row wins, as a search from the start would find it.
    for (const row of list) { const key = row.recipient.toLowerCase(); if (!byKey.has(key)) byKey.set(key, row) }
    index = { length: list.length, byKey }
    contactIndexes.set(list, index)
  }
  return index.byKey.get(recipient.toLowerCase())
}

/** Two letters for an avatar: the name's initials, or the key's or address's first characters. */
export function contactInitials(contact: Pick<Contact, 'name' | 'recipient' | 'kind'>): string {
  const words = contact.name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase()
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
  return (contact.kind === 'identity' ? contact.recipient.slice(2, 4) : contact.recipient.slice(0, 2)).toUpperCase()
}

/**
 * People worth saving: paid from this device (Pay again) and not saved yet, newest first, never
 * the wallet itself.
 */
export function suggestedPeople<T extends { recipient: string; kind: ContactKind; name: string; lastPaidAt: number }>(recents: T[], contacts: Contact[], own?: string, limit = 4): T[] {
  return recents
    .filter(row => !findContact(contacts, row.recipient) && !(own && sameRecipient(row.recipient, own)))
    .sort((a, b) => b.lastPaidAt - a.lastPaidAt)
    .slice(0, limit)
}

/* ------------------------------------------ key check ----------------------------------------- */

/**
 * Before paying a saved person: does their certified name still lead to the key we saved?
 *   ok          the saved key still carries the certified name
 *   changed     the saved key lost its certificate and exactly one other key now has the name:
 *               warn, and offer the new key
 *   unverified  nothing to compare (no certificate found either way): pay the saved key quietly
 *   skip        nothing to check (an address, or saved without a certified name)
 * Never blocks: a slow or failed lookup is 'unverified'.
 */
export type KeyCheck = { result: 'ok' | 'unverified' | 'skip' } | { result: 'changed'; newKey: string; newName: string }

const sameName = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

export function judgeKeyCheck(contact: Pick<Contact, 'kind' | 'recipient' | 'certifiedName'>, byKey: Pick<DisplayableIdentity, 'name' | 'identityKey'>[], byName: Pick<DisplayableIdentity, 'name' | 'identityKey'>[]): KeyCheck {
  if (contact.kind !== 'identity' || !contact.certifiedName) return { result: 'skip' }
  if (byKey.some(identity => sameName(identity.name, contact.certifiedName))) return { result: 'ok' }
  // Only when the saved key has lost its certificate and exactly one other key now carries the
  // name: two different people can share a name, so anything less certain is not a warning.
  if (byKey.length) return { result: 'unverified' }
  const others = byName.filter(identity => sameName(identity.name, contact.certifiedName) && IDENTITY_KEY.test(identity.identityKey) && !sameRecipient(identity.identityKey, contact.recipient))
  const keys = new Set(others.map(identity => identity.identityKey.toLowerCase()))
  return keys.size === 1 ? { result: 'changed', newKey: [...keys][0], newName: others[0].name } : { result: 'unverified' }
}

export const KEY_CHECK_TIMEOUT_MS = 3000
