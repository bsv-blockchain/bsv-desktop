/**
 * Copy from phone, the desktop side (docs/copy-to-phone.md §3.2):
 * - what the phone offers must be what its phrase derives (`checkOffer`);
 * - the phone's profiles land at their own indices, with their names (`adoptProfiles`);
 * - the phone's settings become this computer's (`desktopBundleFromPhone`, `applyPhoneBundle`):
 *   notes, blocked apps, Hide balance, colour, and bookmarks as pinned apps, merged, never wiping;
 * - end to end with the real wallet toolbox: a "phone" storage sends its records over the real
 *   protocol (the phone scans this computer's `push` code and sends), and this computer's storage
 *   ends up with all of them.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, describe, expect, it } from 'vitest'
import { KnexMigrations, StorageKnex, WalletStorageManager } from '@bsv/wallet-toolbox'
import { deriveMnemonicWallet } from '../src/lib/utils/mnemonicRecovery'
import { checkOffer, type CopyOffer } from '../src/lib/services/walletCopy/desktopReceiver'
import { MnemonicProfileWalletManager } from '../src/lib/services/MnemonicProfileWalletManager'
import { applyPhoneBundle, desktopBundleFromPhone, profileIdOf } from '../src/lib/services/walletCopy/phoneBundle'
import { secp256k1Suite, webCryptoAead } from '../src/lib/services/walletCopy/suite'
import { acceptAsResponder, connectAsInitiator, encodeInvite, makeInvite, parseInvite, type FramePipe } from '../src/lib/services/walletCopy/protocol'
import { runReceiver, runSender } from '../src/lib/services/walletCopy/session'
import { createTestDb } from './helpers/create-test-db'
import { seedBaskets, seedOutputs, seedTransactions } from './helpers/seed-data'

const require = createRequire(import.meta.url)
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const key = (index: number) => deriveMnemonicWallet(PHRASE, index).identityKey
const offerOf = (indices: number[], over: Partial<CopyOffer> = {}): CopyOffer => ({
  t: 'offer', identityKey: key(0), chain: 'main', includes: ['records'],
  profiles: indices.map(index => ({ index, name: `p${index}`, identityKey: key(index), settings: {} })), ...over,
})

describe('copy from phone: the offer must be this phrase', () => {
  it('accepts profiles the phrase derives, at their indices', () => {
    expect(() => checkOffer(PHRASE, offerOf([0, 2]))).not.toThrow()
  })
  it('refuses a profile under another index, another identity, a repeat, or an unknown network', () => {
    const swapped = offerOf([0, 1]); swapped.profiles[1].index = 3
    expect(() => checkOffer(PHRASE, swapped)).toThrow('mismatch')
    expect(() => checkOffer(PHRASE, offerOf([0], { identityKey: key(1) }))).toThrow('mismatch')
    const twice = offerOf([0]); twice.profiles.push({ ...twice.profiles[0] })
    expect(() => checkOffer(PHRASE, twice)).toThrow('mismatch')
    expect(() => checkOffer(PHRASE, offerOf([0], { chain: 'regtest' }))).toThrow()
  })
})

describe('copy from phone: the profiles', () => {
  it('land at their own indices with their names; a gap gets a default profile', () => {
    const manager = new MnemonicProfileWalletManager('admin', async () => null, () => PHRASE)
    manager.adoptProfiles([{ index: 0, name: 'Everyday' }, { index: 2, name: 'Savings' }])
    expect(manager.profileRecords().map(p => [p.index, p.name, p.label, p.identityKey === key(p.index)])).toEqual([[0, 'Everyday', 'Everyday', true], [1, '', 'Profile 2', true], [2, 'Savings', 'Savings', true]])
    expect(manager.activeProfileIndex).toBe(0)
  })
  it('keeps names unique', () => {
    const manager = new MnemonicProfileWalletManager('admin', async () => null, () => PHRASE)
    manager.adoptProfiles([{ index: 0, name: 'Work' }, { index: 1, name: 'work' }])
    expect(manager.profileRecords().map(p => p.name)).toEqual(['Work', 'work (2)'])
  })
})

describe('copy from phone: the settings', () => {
  const phone = {
    format: 'bsv-browser-local', v: 1,
    profiles: {
      0: { txNotes: { ['ab'.repeat(32)]: 'lunch', nope: 'x' }, blockedApps: [{ origin: 'https://spam.example', blockedAt: 5 }], hideBalance: true, profileColor: 'teal' },
      1: { profileColor: 'not-a-colour' },
    },
    bookmarks: [{ url: 'https://peck.shop/x?y', title: 'Peck' }, { url: 'javascript:alert(1)' }, { url: 'https://peck.shop/other' }],
  }

  it('maps each part to this computer\'s items', () => {
    const bundle = desktopBundleFromPhone(phone, { index: 0, identityKey: key(0) }, 'main', 1)!
    expect(JSON.parse(bundle.items.notes.main)).toEqual({ ['ab'.repeat(32)]: 'lunch' })
    expect(JSON.parse(bundle.items.blockedApps[''])).toEqual({ v: 1, apps: [{ origin: 'https://spam.example', blockedAt: 5 }] })
    expect(bundle.items.display).toEqual({ hideBalance: '1' })
    expect(bundle.items.walletLook).toEqual({ color: 'teal' })
    expect(JSON.parse(bundle.items.apps['']).apps).toEqual([{ domain: 'peck.shop', name: 'Peck', timestamp: 1, isPinned: true }])
    expect(bundle.profileId).toBe(profileIdOf(key(0)))
    expect(desktopBundleFromPhone({ format: 'other' }, { index: 0, identityKey: key(0) }, 'main')).toBeNull()
  })

  it('merges into this computer without wiping what is here', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) }, key: (i: number) => [...store.keys()][i] ?? null, get length () { return store.size } }
    store.set(`walletColor:${key(0).toLowerCase()}`, 'purple') // chosen on this computer: stays
    const applied = applyPhoneBundle(phone, [{ index: 0, identityKey: key(0) }, { index: 1, identityKey: key(1) }], 'main', storage as any)
    expect(applied).toBeGreaterThan(0)
    expect(store.get(`walletColor:${key(0).toLowerCase()}`)).toBe('purple')
    const written = [...store.entries()]
    expect(written.some(([k, v]) => k.includes(key(0)) && v.includes('lunch'))).toBe(true)
    expect(written.some(([k, v]) => k === `brc100_recent_apps_${profileIdOf(key(1))}` && v.includes('peck.shop'))).toBe(true)
    expect(store.get('hideBalance')).toBe('1')
  })
})

async function sqliteWorks (): Promise<boolean> {
  try {
    const probe = require('knex')({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
    await probe.raw('SELECT 1'); await probe.destroy(); return true
  } catch (error) {
    if (process.env.CI) throw error
    return false
  }
}

/** two connected pipes, like a TCP connection */
function pipePair (): [FramePipe, FramePipe] {
  const make = (inbox: Uint8Array[], waiters: Array<(f: Uint8Array) => void>, peer: { inbox: Uint8Array[], waiters: Array<(f: Uint8Array) => void> }): FramePipe => ({
    async send (f) { const w = peer.waiters.shift(); if (w) w(f); else peer.inbox.push(f) },
    next: async () => inbox.shift() ?? await new Promise(resolve => waiters.push(resolve)),
    close () {},
  })
  const a = { inbox: [] as Uint8Array[], waiters: [] as Array<(f: Uint8Array) => void> }
  const b = { inbox: [] as Uint8Array[], waiters: [] as Array<(f: Uint8Array) => void> }
  return [make(a.inbox, a.waiters, b), make(b.inbox, b.waiters, a)]
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bsv-copy-from-phone-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe.skipIf(!(await sqliteWorks()))('copy from phone: the records, over the protocol, through the wallet toolbox', () => {
  it('this computer\'s storage ends up with everything the phone\'s has', async () => {
    const phone = await createTestDb()
    const knex = require('knex')({ client: 'better-sqlite3', connection: { filename: path.join(tmp, 'desktop.db') }, useNullAsDefault: true })
    try {
      const baskets = await seedBaskets(phone.storage, phone.userId, ['default', 'tokens'])
      const txs = await seedTransactions(phone.storage, phone.userId, 33)
      await seedOutputs(phone.storage, phone.userId, 50, baskets, txs)
      await knex.migrate.latest({ migrationSource: new KnexMigrations('test', 'desktop', '03'.padEnd(66, 'd'), 10000) })
      const desktop = new StorageKnex({ knex, chain: 'test', feeModel: { model: 'sat/kb', value: 100 }, commissionSatoshis: 0 })
      await desktop.makeAvailable()

      // the computer shows a `push` code; the phone scans it, connects and sends
      const suite = secp256k1Suite(webCryptoAead)
      const { invite, staticKeyPair } = makeInvite(suite, 'push', 'MacBook Pro')
      const scanned = parseInvite(encodeInvite(invite))
      if (scanned.kind !== 'live') throw new Error('not live')
      expect(scanned.invite.direction).toBe('push')
      const [phonePipe, desktopPipe] = pipePair()
      const [phoneChannel, desktopChannel] = await Promise.all([
        connectAsInitiator(suite, phonePipe, scanned.invite, { name: 'iPhone', platform: 'ios' }),
        acceptAsResponder(suite, desktopPipe, invite, staticKeyPair, { name: 'MacBook Pro', platform: 'macos' }),
      ])
      const phoneSettings = phone.storage.getSettings()
      let codeOnDesktop = ''
      const [sent, received] = await Promise.all([
        runSender(phoneChannel, {
          approve: async code => code === phoneChannel.code,
          offer: async () => ({ identityKey: phone.identityKey, chain: 'test', profiles: [{ index: 0, name: 'main', identityKey: phone.identityKey, settings: phoneSettings }], includes: ['records'] }),
          mnemonic: async () => PHRASE,
          syncChunk: async (_p, args) => await phone.storage.getSyncChunk(args as any),
          localBundle: async () => ({ format: 'bsv-browser-local', v: 1, profiles: {}, bookmarks: [] }),
        }),
        runReceiver(desktopChannel, {
          showCode: code => { codeOnDesktop = code },
          confirmWallet: async () => true,
          createWallet: async () => {},
          syncProfile: async (profile, reader) => {
            const manager = new WalletStorageManager(profile.identityKey, desktop)
            await manager.makeAvailable()
            const { inserts, updates } = await manager.syncFromReader(profile.identityKey, reader as any)
            return { inserts, updates }
          },
          applyLocal: async () => {},
        }),
      ])
      expect(codeOnDesktop).toBe(phoneChannel.code)
      expect(received.profiles[0].inserts).toBeGreaterThan(0)
      expect(sent.profiles).toEqual(received.profiles)
      const count = async (db: any, table: string) => Number((await db(table).count({ n: '*' }))[0].n)
      for (const table of ['output_baskets', 'transactions', 'outputs']) expect([table, await count(knex, table)]).toEqual([table, await count(phone.db, table)])
    } finally { await knex.destroy(); await phone.cleanup() }
  }, 60_000)
})
