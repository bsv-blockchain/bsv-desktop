import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/services/secrets', () => ({ getSnapshot: () => null, setSnapshot: () => {}, persistSnapshot: async () => {}, getKeyHex: () => null, getMnemonic: () => null, endSession: async () => {}, clearCache: () => {} }))
vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('../src/onWalletReady', () => ({ clearWalletForHttpRoute: vi.fn() }))
vi.mock('../src/lib/utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }))

import { ACTION_NOTES_PREFIX, actionNotesKey, cleanNote, NOTE_MAX, noteFor, parseNotes, readNotes, withNote, writeNote } from '../src/lib/pages/Dashboard/activity/actionNotes'
import { clearLocalWalletStorage } from '../src/lib/services/WalletService'

const identity = `02${'ab'.repeat(32)}`
const txid = 'c'.repeat(64)
const other = 'd'.repeat(64)

function memoryStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed))
  return {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => map.clear(),
  }
}

describe('transaction notes: what is kept', () => {
  it('is keyed per identity and network', () => {
    expect(actionNotesKey(identity, 'main')).toBe(`${ACTION_NOTES_PREFIX}${identity}:main`)
    expect(actionNotesKey(identity, 'test')).not.toBe(actionNotesKey(identity, 'main'))
  })
  it('keeps one tidy line of at most 200 characters', () => {
    expect(cleanNote('  rent\n for   May\u0000 ')).toBe('rent for May')
    expect(cleanNote('x'.repeat(300))).toHaveLength(NOTE_MAX)
    expect(cleanNote('   ')).toBe('')
    // Emoji count as one character each, never cut in half.
    expect(Array.from(cleanNote('🙂'.repeat(250)))).toHaveLength(NOTE_MAX)
  })
  it('drops anything unreadable rather than showing it', () => {
    expect(parseNotes(null)).toEqual({})
    expect(parseNotes('not json')).toEqual({})
    expect(parseNotes('[1,2]')).toEqual({})
    expect(parseNotes(JSON.stringify({ [txid.toUpperCase()]: ' lunch ', nottxid: 'x', [other]: 5 }))).toEqual({ [txid]: 'lunch' })
  })
  it('sets, replaces and removes a note (blank removes)', () => {
    let notes = withNote({}, txid, 'lunch')
    expect(noteFor(notes, txid)).toBe('lunch')
    expect(noteFor(notes, txid.toUpperCase())).toBe('lunch')
    notes = withNote(notes, txid, 'dinner')
    expect(notes).toEqual({ [txid]: 'dinner' })
    expect(withNote(notes, txid, '  ')).toEqual({})
    expect(noteFor(notes, undefined)).toBe('')
  })
  it('saves to storage, and the key goes away with the last note', () => {
    const storage = memoryStorage()
    const key = actionNotesKey(identity, 'main')
    writeNote(storage, key, txid, 'lunch')
    writeNote(storage, key, other, 'rent')
    expect(readNotes(storage, key)).toEqual({ [txid]: 'lunch', [other]: 'rent' })
    writeNote(storage, key, txid, '')
    writeNote(storage, key, other, '')
    expect(storage.getItem(key)).toBeNull()
  })
})

describe('transaction notes: logout', () => {
  it('go with the wallet like address contacts do, while payment requests stay', () => {
    const storage = memoryStorage({
      [actionNotesKey(identity, 'main')]: JSON.stringify({ [txid]: 'lunch' }),
      [`contacts-addresses-v1:${identity}:main`]: '[]',
      [`payReq_${identity}`]: '[]',
    })
    clearLocalWalletStorage({ preservePayments: true }, storage)
    expect(storage.getItem(actionNotesKey(identity, 'main'))).toBeNull()
    expect(storage.getItem(`contacts-addresses-v1:${identity}:main`)).toBeNull()
    expect(storage.getItem(`payReq_${identity}`)).toBe('[]')
  })
})
