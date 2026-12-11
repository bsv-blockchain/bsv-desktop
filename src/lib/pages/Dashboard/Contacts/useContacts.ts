/**
 * The address book for the open wallet and network, shared by every screen that shows it
 * (Contacts, Pay's recipient field, the sheets): one load, and every screen hears each change.
 *
 * People (identity keys) live in the wallet's encrypted contacts basket through the SDK's
 * IdentityClient; addresses in localStorage on this device (contactsModel.ts says why). Changes
 * show at once and are put back if the wallet refuses them.
 *
 * Saving a person is a tiny transaction. When the wallet has no money for it, the person is kept
 * on this device instead (`localOnly`) and the save is tried again each time the list loads, so it
 * syncs once there are funds.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { IdentityClient, type WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { addressBookKey, localBookKey, parseAddressBook, parseLocalBook, removeContact as without, sameRecipient, serializeAddressBook, serializeLocalBook, toStored, fromStored, upsertContact, type Contact } from './contactsModel'
import { isInsufficientFunds } from '../../../utils/walletErrors'

interface Book { contacts: Contact[]; loaded: boolean; error: string; loading?: Promise<void> }

const books = new Map<string, Book>()
const listeners = new Set<() => void>()
const syncing = new Set<string>()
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

function readLocal(key: string): Contact[] {
  try { return parseLocalBook(localStorage.getItem(key)) } catch { return [] }
}
function writeLocal(key: string, contacts: Contact[]): void {
  try { contacts.length ? localStorage.setItem(key, serializeLocalBook(contacts)) : localStorage.removeItem(key) } catch { /* storage full or blocked: kept for this session */ }
}

/** Where a save ended up: in the wallet (follows it to other devices), or on this device only. */
export type SaveResult = 'synced' | 'local'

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
  const localKey = identity ? localBookKey(identity, chain) : ''

  const load = useCallback(async (force = false) => {
    if (!wallet || !scope) return
    const book = books.get(scope) ?? { contacts: [], loaded: false, error: '' }
    books.set(scope, book)
    if (book.loading && !force) return book.loading
    book.loading = (async () => {
      const addresses = readAddresses(addressKey)
      let local = readLocal(localKey)
      try {
        const stored = (await managerFor(wallet, adminOriginator).getContacts(undefined, force)).map(row => fromStored(row as any)).filter((row): row is Contact => !!row)
        // Someone kept here who has since reached the wallet (another try, another device) is the wallet's now.
        const waiting = local.filter(row => !stored.some(saved => sameRecipient(saved.recipient, row.recipient)))
        if (waiting.length !== local.length) { local = waiting; writeLocal(localKey, local) }
        book.contacts = [...stored, ...local, ...addresses]
        book.error = ''
      } catch (error) {
        // The wallet's people couldn't be read: show the addresses, and say why the rest are missing.
        book.contacts = [...book.contacts.filter(row => row.kind === 'identity' && !row.localOnly), ...local, ...addresses]
        book.error = (error as Error)?.message || "Couldn't load your contacts."
      } finally { book.loaded = true; book.loading = undefined; notify() }
      if (local.length) void syncLocal(book)
    })()
    return book.loading
  }, [wallet, scope, addressKey, localKey, adminOriginator])

  /** Tries to put the people kept on this device into the wallet; quiet, and stops at the first refusal. */
  const syncLocal = async (book: Book) => {
    if (!wallet || syncing.has(scope)) return
    syncing.add(scope)
    try {
      for (const contact of readLocal(localKey)) {
        const release = beginUserWalletOperation()
        try {
          const { identity: record, metadata } = toStored(contact)
          await managerFor(wallet, adminOriginator).saveContact(record, metadata)
        } catch { return } finally { release() }
        writeLocal(localKey, without(readLocal(localKey), contact.recipient))
        book.contacts = book.contacts.map(row => sameRecipient(row.recipient, contact.recipient) ? { ...row, localOnly: undefined } : row)
        notify()
      }
    } finally { syncing.delete(scope) }
  }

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

  const persistOne = useCallback(async (contact: Contact): Promise<SaveResult> => {
    if (contact.kind === 'address') { writeAddresses(addressKey, upsertContact(readAddresses(addressKey), contact)); return 'synced' }
    const release = beginUserWalletOperation()
    try {
      const { identity: record, metadata } = toStored(contact)
      await managerFor(wallet!, adminOriginator).saveContact(record, metadata)
    } catch (error) {
      // No money for the save: keep them on this device and try again later.
      if (!isInsufficientFunds((error as Error)?.message || '')) throw error
      writeLocal(localKey, upsertContact(readLocal(localKey), { ...contact, localOnly: true }))
      return 'local'
    } finally { release() }
    writeLocal(localKey, without(readLocal(localKey), contact.recipient))
    return 'synced'
  }, [addressKey, localKey, wallet, adminOriginator])

  const dropOne = useCallback(async (contact: Contact) => {
    if (contact.kind === 'address') { writeAddresses(addressKey, without(readAddresses(addressKey), contact.recipient)); return }
    writeLocal(localKey, without(readLocal(localKey), contact.recipient))
    if (contact.localOnly) return // never reached the wallet
    const release = beginUserWalletOperation()
    try { await managerFor(wallet!, adminOriginator).removeContact(contact.recipient.toLowerCase()) } finally { release() }
  }, [addressKey, localKey, wallet, adminOriginator])

  /** Save a new contact or changes to one. `previous` when the key or address itself changed. */
  const save = useCallback(async (contact: Contact, previous?: Contact): Promise<SaveResult> => {
    const moved = previous && !sameRecipient(previous.recipient, contact.recipient)
    let result: SaveResult = 'synced'
    await change(list => upsertContact(moved ? without(list, previous!.recipient) : list, contact), async () => {
      result = await persistOne(contact)
      if (moved) await dropOne(previous!)
    })
    const book = books.get(scope)
    if (book) { book.contacts = book.contacts.map(row => sameRecipient(row.recipient, contact.recipient) ? { ...row, localOnly: result === 'local' || undefined } : row); notify() }
    return result
  }, [change, persistOne, dropOne, scope])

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
