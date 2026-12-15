/**
 * People's names in Messages, in this order: their contact name; else their certified name on
 * the identity overlay (looked up once and cached); else the name they chose for Messages
 * (`chosenNameOf`, which nobody checks); else a name made from their identifier (`generatedName`,
 * the same words as their sigil, "Haczod Sitlet"). Each comes with its kind, so screens can show a
 * generated name quietly and say where a name came from (PersonName.tsx). Names that could pass
 * for someone else's get the start of the identifier (messagesModel `resolvePersonName`). Chats
 * are titled by their name, else the other people's names.
 */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { useContacts } from '../Contacts/useContacts'
import { findContact, type Contact } from '../Contacts/contactsModel'
import { identityName } from '../../../utils/identityNames'
import { getMessenger, useMessagesSelector } from '../../../services/messaging/messagingStore'
import { HIDDEN_CHARS } from '../../../services/messaging/spaces'
import type { MessengerSnapshot } from '../../../services/messaging/messenger'
import { nameContext, resolvePersonName, type NameContext, type NameKind, type PersonName } from './messagesModel'

export type { NameKind, PersonName } from './messagesModel'

const overlay = new Map<string, string>()
/** Certified-name lookups started (each person is looked up once); they resolve when done, found or not. */
const lookups = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
/** Bumped as certified names arrive, so the names worked out from them are worked out again. */
let overlayRev = 0

export const shortKey = (key: string) => (key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-4)}` : key)

/** A name already looked up on the identity overlay (no lookup): for code outside React. */
export const knownOverlayName = (key: string): string | undefined => overlay.get(key)

/** Looks up a person's certified name once, in the background; listeners hear when it arrives. */
function lookUpCertified (wallet: WalletInterface | undefined, originator: string, key: string): Promise<void> {
  if (!wallet || overlay.has(key)) return Promise.resolve()
  let lookup = lookups.get(key)
  if (!lookup) {
    lookup = identityName(wallet, originator, key, 4000).then(name => {
      // A certified name is still someone's own words: nothing that reorders or hides text, one line, 80 characters.
      const clean = (name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(HIDDEN_CHARS, '').trim().slice(0, 80)
      if (clean) { overlay.set(key, clean); overlayRev++; listeners.forEach(l => l()) }
    }).catch(() => {})
    lookups.set(key, lookup)
  }
  return lookup
}

/**
 * Everyone Messages knows and their names, for the look-alike checks: worked out again only when
 * contacts, certified names, chosen names or the people in your chats change.
 */
let known: { contacts: Contact[]; overlayRev: number; namesRev: number; people: string; me: string; context: NameContext } | null = null
/**
 * Who's in your chats, boiled down to a short key that changes when anyone comes or goes: how many,
 * and a sum of a piece of each one's identifier. A count alone stays the same when one person
 * leaves as another joins, and the look-alike checks would go on without the newcomer.
 */
export const peopleKey = (snap: MessengerSnapshot | undefined): string => {
  let count = 0
  let sum = 0
  const add = (person: string | undefined) => { if (!person) return; count++; sum = (sum + (parseInt(person.slice(2, 10), 16) || person.length)) % 0x100000000 }
  for (const c of [...(snap?.chats ?? []), ...(snap?.requests ?? [])]) {
    for (const p of c.persons) add(p)
    add(c.createdBy)
    for (const k of c.knocks ?? []) add(k.person)
  }
  return `${count}:${sum}`
}

function contextFor (contacts: Contact[]): NameContext {
  const m = getMessenger()
  const snap = m?.getSnapshot()
  const namesRev = m?.namesVersion ?? 0
  const people = peopleKey(snap)
  const me = snap?.me?.w ?? ''
  if (known && known.contacts === contacts && known.overlayRev === overlayRev && known.namesRev === namesRev && known.people === people && known.me === me) return known.context
  const chats = [...(snap?.chats ?? []), ...(snap?.requests ?? [])]
  const persons = new Set<string>()
  for (const c of chats) {
    for (const p of c.persons) persons.add(p)
    if (c.createdBy) persons.add(c.createdBy)
    for (const k of c.knocks ?? []) persons.add(k.person)
  }
  const identities = contacts.filter(c => c.kind === 'identity')
  const names = [
    ...contacts.filter(c => c.name?.trim()).map(c => ({ person: c.recipient.toLowerCase(), name: c.name.trim() })),
    ...[...overlay].map(([person, name]) => ({ person, name })),
    ...[...persons].map(person => ({ person, name: m?.chosenNameOf(person)?.trim() ?? '' })).filter(x => x.name),
    ...(me && m?.displayName ? [{ person: me, name: m.displayName }] : []),
  ]
  const context = nameContext(names, [...persons, ...identities.map(c => c.recipient), ...(me ? [me] : [])])
  known = { contacts, overlayRev, namesRev, people, me, context }
  return context
}

/** A person's name and its kind, from what's known now (no lookup). */
function nameNow (contacts: Contact[], key: string): PersonName {
  return resolvePersonName(key, {
    contact: findContact(contacts, key)?.name,
    certified: overlay.get(key),
    chosen: getMessenger()?.chosenNameOf(key),
  }, contextFor(contacts))
}

/**
 * A person's name for code outside React (mentions in plain text): the same name the screens
 * show, from what's known now. Starts the certified-name lookup when `wallet` is given.
 */
export function personNameNow (contacts: Contact[], key: string, wallet?: WalletInterface, originator = ''): PersonName {
  if (!findContact(contacts, key)?.name?.trim()) void lookUpCertified(wallet, originator, key)
  return nameNow(contacts, key)
}

/** The same, waiting up to `waitMs` for a certified name not looked up yet (a notification). */
export async function personNameSoon (contacts: Contact[], key: string, wallet: WalletInterface | undefined, originator: string, waitMs: number): Promise<PersonName> {
  if (!findContact(contacts, key)?.name?.trim()) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([lookUpCertified(wallet, originator, key), new Promise<void>(resolve => { timer = setTimeout(resolve, waitMs) })])
    clearTimeout(timer)
  }
  return nameNow(contacts, key)
}

/**
 * A function from identity key to display name (`nameOf(key)`), with `nameOf.kind(key)` and
 * `nameOf.person(key)` for where it came from.
 */
export type NameOf = ((key: string) => string) & { kind: (key: string) => NameKind; person: (key: string) => PersonName }

/** A name's kind from any `nameOf` (one without kinds, as tests pass, reads as a contact's: shown plainly). */
export const kindOf = (nameOf: (key: string) => string, key: string): NameKind => (nameOf as Partial<NameOf>).kind?.(key) ?? 'contact'

/**
 * A date through a formatter made once (the same text as toLocaleDateString / toLocaleTimeString
 * with its options), and "Invalid Date" for a bad one as they give, where `format` would throw.
 */
export const formatWith = (format: Intl.DateTimeFormat, date: Date): string => (Number.isNaN(date.getTime()) ? 'Invalid Date' : format.format(date))

/**
 * Names, refreshed as certified names arrive. The same function until contacts, names or the
 * people in your chats change, so rows that take it can skip rendering again.
 */
export function usePersonNames (): NameOf {
  const { managers, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const { contacts } = useContacts()
  const [tick, setTick] = useState(0)
  // Chosen names arrive with messages, and people join and knock; either makes a new function, so rows show it.
  const chosenRev = useMessagesSelector((_s, m) => m?.namesVersion ?? 0)
  const people = useMessagesSelector(s => peopleKey(s))
  // Messages opening (or another profile's) changes who's known and who you are.
  const me = useMessagesSelector((s, m) => (m ? s.me?.w ?? '-' : ''))
  useEffect(() => { const l = () => setTick(n => n + 1); listeners.add(l); return () => { listeners.delete(l) } }, [])
  const person = useMemo(() => {
    // Each person worked out once per function (a list asks for the same names many times a render).
    const seen = new Map<string, PersonName>()
    return (key: string): PersonName => {
      let found = seen.get(key)
      if (!found) {
        if (!findContact(contacts, key)?.name?.trim()) void lookUpCertified(wallet, adminOriginator, key)
        found = nameNow(contacts, key)
        seen.set(key, found)
      }
      return found
    }
  }, [contacts, wallet, adminOriginator, tick, chosenRev, people, me]) // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => Object.assign((key: string) => person(key).name, { kind: (key: string) => person(key).kind, person }), [person])
}

/** Where each person's shown name comes from (the kinds above). */
export function useNameKind (): (key: string) => NameKind {
  return usePersonNames().kind
}

/** Whether a person is saved in Contacts (the same lookup the names use). */
export function useIsContact (): (key: string) => boolean {
  const { contacts } = useContacts()
  return useCallback((key: string) => !!findContact(contacts, key), [contacts])
}

/**
 * A chat in state `waiting` that another of this profile's devices will add this one to (it
 * started the chat, or the chat came from a backup or a linked device), not one waiting for the
 * other people to accept.
 */
export function waitingForOtherDevice (chat: { state: string; inviter?: string }, thisDevice: string | undefined): boolean {
  return chat.state === 'waiting' && !!thisDevice && chat.inviter !== thisDevice
}

/** Whether a chat's title is only generated names (a chat without a name, with people nobody named), so it shows quietly too. */
export function titleIsGenerated (chat: { name?: string; others: string[] }, nameOf: (key: string) => string): boolean {
  return !chat.name && chat.others.length > 0 && chat.others.every(p => kindOf(nameOf, p) === 'generated')
}

export function chatTitle (chat: { name?: string; others: string[] }, nameOf: (key: string) => string, youOnly: string): string {
  if (chat.name) return chat.name
  if (!chat.others.length) return youOnly
  const names = chat.others.map(nameOf)
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`
}
