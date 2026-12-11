/**
 * The address book for the open wallet and network, shared by every screen that shows it
 * (Contacts, Pay's recipient field, the sheets): one load, and every screen hears each change.
 *
 * People (identity keys) live in the wallet's encrypted contacts basket through the SDK's
 * IdentityClient; addresses in localStorage on this device (contactsModel.ts says why). Changes
 * show at once and are put back if the wallet refuses them.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { IdentityClient, type WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { addressBookKey, parseAddressBook, removeContact as without, sameRecipient, serializeAddressBook, toStored, fromStored, upsertContact, type Contact } from './contactsModel'

interface Book { contacts: Contact[]; loaded: boolean; error: string; loading?: Promise<void> }

const books = new Map<string, Book>()
const listeners = new Set<() => void>()
const managers = new WeakMap<object, IdentityClient>()
const notify = () => listeners.forEach(listener => listener())

/** The SDK's contacts, through IdentityClient (it holds the ContactsManager, which isn't exported). */
function managerFor(wallet: WalletInterface, originator: string): IdentityClient {
  let manager = managers.get(wallet)
  if (!manager) { manager = new IdentityClient(wallet, undefined, originator); managers.set(wallet, manager) }
  return manager
}

function readAddresses(key: string): Contact[] {
  try { return parseAddressBook(localStorage.getItem(key)) } catch { return [] }
}
function writeAddresses(key: string, contacts: Contact[]): void {
  try { localStorage.setItem(key, serializeAddressBook(contacts)) } catch { /* storage full or blocked: kept for this session */ }
}

const ownKeys = new WeakMap<object, Promise<string>>()
function ownIdentity(wallet: WalletInterface, originator: string): Promise<string> {
  let key = ownKeys.get(wallet)
  if (!key) { key = wallet.getPublicKey({ identityKey: true }, originator).then(result => result.publicKey); ownKeys.set(wallet, key) }
  return key
}

export function useContacts() {
  const { managers: walletManagers, adminOriginator, chain } = useContext(WalletContext)
  const wallet = walletManagers.permissionsManager as WalletInterface | undefined
  const [identity, setIdentity] = useState('')
  const [, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setIdentity('')
    if (wallet) ownIdentity(wallet, adminOriginator).then(key => { if (alive) setIdentity(key) }).catch(() => {})
    return () => { alive = false }
  }, [wallet, adminOriginator])

  useEffect(() => { const listener = () => setTick(n => n + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])

  const scope = wallet && identity ? `${identity}:${chain}` : ''
  const addressKey = identity ? addressBookKey(identity, chain) : ''

  const load = useCallback(async (force = false) => {
    if (!wallet || !scope) return
    const book = books.get(scope) ?? { contacts: [], loaded: false, error: '' }
    books.set(scope, book)
    if (book.loading && !force) return book.loading
    book.loading = (async () => {
      const addresses = readAddresses(addressKey)
      try {
        const stored = await managerFor(wallet, adminOriginator).getContacts(undefined, force)
        book.contacts = [...stored.map(row => fromStored(row as any)).filter((row): row is Contact => !!row), ...addresses]
        book.error = ''
      } catch (error) {
        // The wallet's people couldn't be read: show the addresses, and say why the rest are missing.
        book.contacts = [...book.contacts.filter(row => row.kind === 'identity'), ...addresses]
        book.error = (error as Error)?.message || "Couldn't load your contacts."
      } finally { book.loaded = true; book.loading = undefined; notify() }
    })()
    return book.loading
  }, [wallet, scope, addressKey, adminOriginator])

  useEffect(() => { if (scope && !books.get(scope)?.loaded) void load() }, [scope, load])

  const book = scope ? books.get(scope) : undefined

  /** Applies a change at once; `persist` makes it last, and the list goes back if it throws. */
  const change = useCallback(async (next: (list: Contact[]) => Contact[], persist: () => Promise<void>) => {
    if (!scope) throw new Error('Your wallet is still opening. Try again in a moment.')
    const current = books.get(scope) ?? { contacts: [], loaded: true, error: '' }
    books.set(scope, current)
    const before = current.contacts
    current.contacts = next(before)
    notify()
    try { await persist() } catch (error) { current.contacts = before; notify(); throw error }
  }, [scope])

  const persistOne = useCallback(async (contact: Contact) => {
    if (contact.kind === 'address') { writeAddresses(addressKey, upsertContact(readAddresses(addressKey), contact)); return }
    const release = beginUserWalletOperation()
    try { const { identity: record, metadata } = toStored(contact); await managerFor(wallet!, adminOriginator).saveContact(record, metadata) } finally { release() }
  }, [addressKey, wallet, adminOriginator])

  const dropOne = useCallback(async (contact: Contact) => {
    if (contact.kind === 'address') { writeAddresses(addressKey, without(readAddresses(addressKey), contact.recipient)); return }
    const release = beginUserWalletOperation()
    try { await managerFor(wallet!, adminOriginator).removeContact(contact.recipient.toLowerCase()) } finally { release() }
  }, [addressKey, wallet, adminOriginator])

  /** Save a new contact or changes to one. `previous` when the key or address itself changed. */
  const save = useCallback(async (contact: Contact, previous?: Contact) => {
    const moved = previous && !sameRecipient(previous.recipient, contact.recipient)
    await change(list => upsertContact(moved ? without(list, previous!.recipient) : list, contact), async () => {
      await persistOne(contact)
      if (moved) await dropOne(previous!)
    })
  }, [change, persistOne, dropOne])

  const remove = useCallback((contact: Contact) => change(list => without(list, contact.recipient), () => dropOne(contact)), [change, dropOne])

  return {
    contacts: book?.contacts ?? [],
    loaded: !!book?.loaded,
    error: book?.error ?? '',
    /** the wallet's own identity key (never offered as a contact) */
    identity,
    save,
    remove,
    reload: () => load(true),
  }
}
