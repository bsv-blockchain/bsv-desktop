/**
 * People's names in Messages: their contact name, else their name on the identity overlay
 * (looked up once and cached), else a short key. Chats are titled by their name, else the other
 * people's names.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import type { WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { useContacts } from '../Contacts/useContacts'
import { findContact } from '../Contacts/contactsModel'
import { identityName } from '../../../utils/identityNames'

const overlay = new Map<string, string>()
const pending = new Set<string>()
const listeners = new Set<() => void>()

export const shortKey = (key: string) => (key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-4)}` : key)

/**
 * A date through a formatter made once (the same text as toLocaleDateString / toLocaleTimeString
 * with its options), and "Invalid Date" for a bad one as they give, where `format` would throw.
 */
export const formatWith = (format: Intl.DateTimeFormat, date: Date): string => (Number.isNaN(date.getTime()) ? 'Invalid Date' : format.format(date))

/**
 * A function from identity key to display name, refreshed as overlay names arrive. The same
 * function until contacts change or a name arrives, so rows that take it can skip rendering again.
 */
export function usePersonNames (): (key: string) => string {
  const { managers, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const { contacts } = useContacts()
  const [tick, setTick] = useState(0)
  useEffect(() => { const l = () => setTick(n => n + 1); listeners.add(l); return () => { listeners.delete(l) } }, [])
  return useCallback((key: string) => {
    const contact = findContact(contacts, key)
    if (contact?.name?.trim()) return contact.name.trim()
    const known = overlay.get(key)
    if (known) return known
    if (wallet && !pending.has(key)) {
      pending.add(key)
      void identityName(wallet, adminOriginator, key, 4000).then(name => {
        if (name?.trim()) { overlay.set(key, name.trim()); listeners.forEach(l => l()) }
      }).catch(() => {})
    }
    return shortKey(key)
  }, [contacts, wallet, adminOriginator, tick]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Whether a person is saved in Contacts (the same lookup the names use). */
export function useIsContact (): (key: string) => boolean {
  const { contacts } = useContacts()
  return useCallback((key: string) => !!findContact(contacts, key), [contacts])
}

/**
 * Contacts' Add sheet, filled in: their identifier, and their name when one is known (not the
 * short key the names fall back to).
 */
export function addContactPath (key: string, name: string): string {
  const named = name && name !== shortKey(key) ? `&name=${encodeURIComponent(name)}` : ''
  return `/dashboard/contacts?add=${encodeURIComponent(key)}${named}`
}

/**
 * A chat in state `waiting` that another of this profile's devices will add this one to (it
 * started the chat, or the chat came from a backup or a linked device), not one waiting for the
 * other people to accept.
 */
export function waitingForOtherDevice (chat: { state: string; inviter?: string }, thisDevice: string | undefined): boolean {
  return chat.state === 'waiting' && !!thisDevice && chat.inviter !== thisDevice
}

export function chatTitle (chat: { name?: string; others: string[] }, nameOf: (key: string) => string, youOnly: string): string {
  if (chat.name) return chat.name
  if (!chat.others.length) return youOnly
  const names = chat.others.map(nameOf)
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`
}
