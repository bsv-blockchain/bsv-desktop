/**
 * Contacts as a CSV file and back (Export and Import on the Contacts screen). Kept pure so it can
 * be tested; the cells are written and read as Activity's export does (activity/activityCsv.ts:
 * RFC 4180, a byte order mark so Excel reads UTF-8, and text a spreadsheet would run as a formula
 * prefixed with ').
 *
 *   Name        what the user calls them
 *   Recipient   identity key or BSV address
 *   Kind        Person / BSV address, in the app's language (import works it out from the recipient)
 *   Favourite   Yes / No, in the app's language (import reads yes in any of them, and true, 1, x, ★)
 *   Added       ISO 8601 in UTC, empty when unknown
 *
 * Import reads the columns by their headings (in the app's language or English) and otherwise by
 * position, so a file from this app in another language, or a plain list of keys, still imports.
 */
import { parseCsv, toCsv } from '../activity/activityCsv'
import { cleanName, findContact, sameRecipient, type Contact, type ContactKind } from './contactsModel'

export interface ContactsCsvWords {
  headers: [name: string, recipient: string, kind: string, favourite: string, added: string]
  kinds: Record<ContactKind, string>
  yes: string
  no: string
}

/** Largest file read, and most rows taken from it. */
export const CONTACTS_CSV_MAX_BYTES = 1_000_000
export const CONTACTS_CSV_MAX_ROWS = 2000

/** The whole file: a byte order mark, the headings, then one line per contact (people and addresses). */
export function contactsCsv(contacts: Contact[], words: ContactsCsvWords): string {
  return '﻿' + toCsv([
    words.headers,
    ...contacts.map(contact => [
      contact.name,
      contact.recipient,
      words.kinds[contact.kind],
      contact.favourite ? words.yes : words.no,
      contact.addedAt > 0 && Number.isFinite(contact.addedAt) ? new Date(contact.addedAt).toISOString() : '',
    ]),
  ])
}

/** "bsv-contacts-2026-03-12.csv"; on another network its name goes in ("bsv-contacts-test-2026-03-12.csv"). */
export function contactsCsvFileName(chain: string, now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const network = chain && chain !== 'main' ? `${chain.replace(/[^a-z0-9]+/gi, '').toLowerCase()}-` : ''
  return `bsv-contacts-${network}${day}.csv`
}

/** A recipient checked for this wallet's network: its kind and exact form, or null when it isn't valid here. */
export type RecipientCheck = (value: string) => { kind: ContactKind; recipient: string } | null

export interface ImportPlan {
  /** new contacts, in the file's order (addresses and people) */
  add: Contact[]
  /** rows already in the address book (or repeated in the file) */
  already: number
  /** rows whose recipient isn't a valid key or address on this network, or is this wallet itself */
  invalid: number
}

const ENGLISH = { name: ['name', 'contact', 'label'], recipient: ['recipient', 'identity key', 'key', 'address', 'identity key or address', 'identifier', 'identifier or address', 'pubkey', 'public key'], favourite: ['favourite', 'favorite', 'starred', 'star'], added: ['added', 'date', 'added at', 'created'] }
// Yes in English and in each of the app's languages, so a file from this app in any of them keeps its stars.
const TRUE_WORDS = ['yes', 'true', '1', 'y', 'x', '★', '✓', '✔', 'sí', 'si', 'oui', 'sim', '是', 'हाँ', 'হ্যাঁ', 'نعم', 'да', 'ya', 'はい', 'tak']

const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Which column holds what: by heading when the first row is headings we know; else in our own
 * order (name, recipient, …) or by the one column that holds a recipient. A first row with no
 * recipient in it, over rows that have one, is taken as headings in a language we don't read.
 */
function columnsOf(rows: string[][], words: ContactsCsvWords | undefined, check: RecipientCheck) {
  const first = rows[0]
  const headings = first.map(norm)
  const find = (own: string | undefined, english: string[]) => headings.findIndex(cell => cell !== '' && (cell === (own ? norm(own) : undefined) || english.includes(cell)))
  const firstHasRecipient = first.some(cell => check(cell))
  const recipient = find(words?.headers[1], ENGLISH.recipient)
  if (recipient >= 0 && !firstHasRecipient) {
    return { headed: true, recipient, name: find(words?.headers[0], ENGLISH.name), favourite: find(words?.headers[3], ENGLISH.favourite), added: find(words?.headers[4], ENGLISH.added) }
  }
  const sample = firstHasRecipient ? first : rows[1] ?? first
  const headed = !firstHasRecipient && sample !== first && sample.some(cell => check(cell))
  const found = sample.findIndex(cell => check(cell))
  const at = found >= 0 ? found : 1
  return { headed, recipient: at, name: at === 1 ? 0 : at === 0 ? (sample.length > 1 ? 1 : -1) : -1, favourite: at === 1 ? 3 : -1, added: at === 1 ? 4 : -1 }
}

/**
 * What importing `text` would do against the saved `existing` contacts: who to add, how many are
 * already saved, how many can't be used. `own`: this wallet's identity key (never a contact).
 */
export function planContactsImport(text: string, existing: Contact[], check: RecipientCheck, own?: string, words?: ContactsCsvWords, now = Date.now()): ImportPlan {
  const rows = parseCsv(text).slice(0, CONTACTS_CSV_MAX_ROWS + 1)
  const plan: ImportPlan = { add: [], already: 0, invalid: 0 }
  if (!rows.length) return plan
  const columns = columnsOf(rows, words, check)
  const yes = new Set([...TRUE_WORDS, ...(words ? [norm(words.yes)] : [])])
  for (const row of (columns.headed ? rows.slice(1) : rows).slice(0, CONTACTS_CSV_MAX_ROWS)) {
    const raw = (row[columns.recipient] ?? '').trim()
    const target = raw ? check(raw) : null
    if (!target || (own && target.kind === 'identity' && sameRecipient(target.recipient, own))) { plan.invalid++; continue }
    if (findContact(existing, target.recipient) || findContact(plan.add, target.recipient)) { plan.already++; continue }
    const added = columns.added >= 0 ? Date.parse(row[columns.added] ?? '') : NaN
    plan.add.push({
      kind: target.kind,
      recipient: target.recipient,
      name: columns.name >= 0 ? cleanName(row[columns.name] ?? '') : '',
      favourite: columns.favourite >= 0 && yes.has(norm(row[columns.favourite] ?? '')),
      source: 'manual',
      addedAt: Number.isFinite(added) && added > 0 && added <= now ? added : now,
    })
  }
  return plan
}
