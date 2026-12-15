import { describe, expect, it } from 'vitest'
import {
  cleanName, contactInitials, contactLabel, findContact, fromStored, judgeKeyCheck, kindOf, matchesContact, parseAddressBook,
  removeContact, serializeAddressBook, sortContacts, suggestedPeople, toStored, upsertContact, type Contact,
} from '../src/lib/pages/Dashboard/Contacts/contactsModel'

const key = (c: string) => '02' + c.repeat(64)
const person = (name: string, c: string, extra: Partial<Contact> = {}): Contact => ({ kind: 'identity', recipient: key(c), name, favourite: false, source: 'manual', addedAt: 1, ...extra })
const ADDRESS = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
const shop: Contact = { kind: 'address', recipient: ADDRESS, name: 'Coffee shop', favourite: true, source: 'scan', addedAt: 2 }

describe('contacts: kinds and names', () => {
  it('tells an identity key from an address', () => {
    expect(kindOf(key('a'))).toBe('identity')
    expect(kindOf(ADDRESS)).toBe('address')
    expect(kindOf('alice')).toBeNull()
  })
  it('keeps names tidy and falls back to the short key', () => {
    expect(cleanName('  Rosa \n  Parks\u0000 ')).toBe('Rosa Parks')
    expect(cleanName('x'.repeat(80))).toHaveLength(60)
    expect(contactLabel(person('', 'b'))).toBe(`${key('b').slice(0, 8)}…${key('b').slice(-6)}`)
    expect(contactInitials(person('Rosa Parks', 'c'))).toBe('RP')
    expect(contactInitials({ ...shop, name: '' })).toBe('1B')
  })
})

describe('contacts: the wallet record (identity contacts)', () => {
  it('round-trips through the SDK record with our metadata', () => {
    const rosa = person('Rosa', 'a', { favourite: true, source: 'pay', addedAt: 42, certifiedName: 'Rosa Parks', badgeLabel: 'Email' })
    const { identity, metadata } = toStored(rosa)
    expect(identity.identityKey).toBe(rosa.recipient)
    expect(fromStored({ ...identity, metadata })).toEqual(rosa)
  })
  it("reads another app's contact (no metadata) as a manual one, and refuses a bad key", () => {
    expect(fromStored({ name: 'Bob', avatarURL: '', abbreviatedKey: '', identityKey: key('d').toUpperCase(), badgeIconURL: '', badgeLabel: '', badgeClickURL: '' })).toMatchObject({ name: 'Bob', recipient: key('d'), favourite: false, source: 'manual' })
    expect(fromStored({ name: 'x', identityKey: 'nope' } as any)).toBeNull()
  })
})

describe('contacts: addresses on this device', () => {
  it('stores only address contacts and reads back only valid ones', () => {
    const raw = serializeAddressBook([shop, person('Rosa', 'a')])
    expect(parseAddressBook(raw)).toEqual([shop])
    expect(parseAddressBook('[{"recipient":"bogus"},{"recipient":"' + ADDRESS + '"},{"recipient":"' + ADDRESS + '"}]')).toHaveLength(1)
    expect(parseAddressBook('not json')).toEqual([])
  })
  it('replaces the contact for the same recipient, and removes by recipient', () => {
    const list = upsertContact([shop], { ...shop, name: 'Café' })
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('Café')
    expect(removeContact(list, ADDRESS.toLowerCase())).toEqual([])
    expect(findContact([person('Rosa', 'a')], key('a').toUpperCase())?.name).toBe('Rosa')
  })
})

describe('contacts: reading the list', () => {
  it('puts favourites first, then names alphabetically, unnamed last', () => {
    const list = sortContacts([person('', 'e'), person('bob', 'b'), person('Alice', 'a'), { ...person('Zed', 'z'), favourite: true }])
    expect(list.map(c => c.name)).toEqual(['Zed', 'Alice', 'bob', ''])
  })
  it('matches names, certified names and any part of the key', () => {
    const rosa = person('Mum', 'a', { certifiedName: 'Rosa Parks' })
    expect(matchesContact(rosa, 'mum')).toBe(true)
    expect(matchesContact(rosa, '@rosa')).toBe(true)
    expect(matchesContact(rosa, key('a').slice(10, 20))).toBe(true)
    expect(matchesContact(rosa, 'bob')).toBe(false)
  })
  it('suggests people paid but not saved, never the wallet itself', () => {
    const recents = [
      { recipient: key('a'), kind: 'identity' as const, name: 'Rosa', lastPaidAt: 3 },
      { recipient: key('b'), kind: 'identity' as const, name: '', lastPaidAt: 5 },
      { recipient: key('c'), kind: 'identity' as const, name: '', lastPaidAt: 9 },
    ]
    expect(suggestedPeople(recents, [person('Rosa', 'a')], key('c')).map(r => r.recipient)).toEqual([key('b')])
  })
})

describe('contacts: key check before paying', () => {
  const rosa = person('Mum', 'a', { certifiedName: 'Rosa Parks' })
  const id = (name: string, c: string) => ({ name, identityKey: key(c) })
  it('is ok while the saved key still carries the certified name', () => {
    expect(judgeKeyCheck(rosa, [id('rosa parks', 'a')], [])).toEqual({ result: 'ok' })
  })
  it('warns only when the saved key lost its certificate and exactly one other key has the name', () => {
    expect(judgeKeyCheck(rosa, [], [id('Rosa Parks', 'f')])).toEqual({ result: 'changed', newKey: key('f'), newName: 'Rosa Parks' })
    expect(judgeKeyCheck(rosa, [], [id('Rosa Parks', 'f'), id('Rosa Parks', '9')])).toEqual({ result: 'unverified' })
    expect(judgeKeyCheck(rosa, [id('Someone Else', 'a')], [id('Rosa Parks', 'f')])).toEqual({ result: 'unverified' })
    expect(judgeKeyCheck(rosa, [], [])).toEqual({ result: 'unverified' })
  })
  it('skips addresses and contacts saved without a certified name', () => {
    expect(judgeKeyCheck(shop, [], [])).toEqual({ result: 'skip' })
    expect(judgeKeyCheck(person('Bob', 'b'), [], [id('Bob', 'f')])).toEqual({ result: 'skip' })
  })
})

import { permissionFor, withPermission } from '../src/lib/pages/Dashboard/Payments/useRequestPermissions'

describe('who can send payment requests', () => {
  it('sets one person allowed or blocked, newest first, matching keys in any case', () => {
    const a = key('a'), b = key('b')
    let rows = withPermission([], a, true)
    rows = withPermission(rows, b.toUpperCase(), false)
    expect(rows).toEqual([{ identityKey: b, allowed: false }, { identityKey: a, allowed: true }])
    rows = withPermission(rows, a, false)
    expect(rows).toHaveLength(2)
    expect(permissionFor(rows, a.toUpperCase())).toEqual({ identityKey: a, allowed: false })
    expect(permissionFor(rows, key('c'))).toBeUndefined()
  })
})

import { readWalletLabel, writeWalletLabel } from '../src/lib/services/walletLabels'

describe('wallet label on this computer', () => {
  it('is kept per identity key, trimmed, and cleared when blank', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    writeWalletLabel(key('a').toUpperCase(), '  Savings ', storage)
    expect(readWalletLabel(key('a'), storage)).toBe('Savings')
    expect(readWalletLabel(key('b'), storage)).toBe('')
    writeWalletLabel(key('a'), ' ', storage)
    expect(readWalletLabel(key('a'), storage)).toBe('')
  })
})

describe('people kept on this device (no money for the save)', () => {
  const key = '02' + 'ab'.repeat(32)
  it('round-trips, marks them localOnly and keeps only valid identity rows', async () => {
    const { parseLocalBook, serializeLocalBook, localBookKey } = await import('../src/lib/pages/Dashboard/Contacts/contactsModel')
    const raw = serializeLocalBook([{ kind: 'identity', recipient: key.toUpperCase().replace(/^02/, '02'), name: ' Alice ', favourite: true, source: 'manual', addedAt: 5 }])
    const rows = parseLocalBook(raw)
    expect(rows).toEqual([{ kind: 'identity', recipient: key, name: 'Alice', favourite: true, source: 'manual', addedAt: 5, localOnly: true }])
    expect(parseLocalBook(JSON.stringify([{ recipient: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' }, { recipient: key }, { recipient: key }, null]))).toHaveLength(1)
    expect(parseLocalBook('not json')).toEqual([])
    expect(localBookKey('02aa', 'main')).toBe('contacts-local-v1:02aa:main')
  })
  it('only a lack of money falls back to this device', async () => {
    const { isInsufficientFunds } = await import('../src/lib/utils/walletErrors')
    expect(isInsufficientFunds('Storage method createAction failed: Insufficient funds in the available inputs')).toBe(true)
    expect(isInsufficientFunds('WERR_INSUFFICIENT_FUNDS')).toBe(true)
    expect(isInsufficientFunds('WERR_UNAUTHORIZED')).toBe(false)
  })
})
