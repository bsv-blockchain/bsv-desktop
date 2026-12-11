/**
 * Settings and notes that live only on this computer (src/lib/services/localData): collected per
 * wallet, carried in a file locked by the wallet itself, and merged back in without wiping.
 */
import { describe, expect, it } from 'vitest'
import { PrivateKey, ProtoWallet, Utils } from '@bsv/sdk'
import {
  applyLocalData, collectLocalData, dismissMovePrompt, hasLocalDataFor, LOCAL_DATA_FORMAT, LOCAL_DATA_ITEMS, openSettingsFile,
  parseLocalDataBundle, pickLocalData, sealLocalData, SettingsFileError, shouldOfferMove, summarizeLocalData, type LocalDataStorage,
} from '../src/lib/services/localData'

function memory (seed: Record<string, string> = {}): LocalDataStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed))
  return {
    data,
    get length () { return data.size },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, String(value)) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

const ID = `02${'ab'.repeat(32)}`
const OTHER = `03${'cd'.repeat(32)}`
const TX1 = 'a'.repeat(64)
const TX2 = 'b'.repeat(64)
const ADDR1 = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
const ADDR2 = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
const OLD_PROFILE = 'b2xkLXByb2ZpbGU='
const NEW_PROFILE = 'bmV3LXByb2ZpbGU='

const contact = (recipient: string, name: string, addedAt: number) => ({ kind: 'address', recipient, name, favourite: false, source: 'manual', addedAt })

function oldComputer () {
  return memory({
    [`contacts-addresses-v1:${ID}:main`]: JSON.stringify([contact(ADDR1, 'Landlord', 100), contact(ADDR2, 'Shop', 200)]),
    [`contacts-addresses-v1:${ID}:test`]: JSON.stringify([contact('mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn', 'Faucet', 50)]),
    [`activity-notes-v1:${ID}:main`]: JSON.stringify({ [TX1]: 'rent for May', [TX2]: 'coffee' }),
    [`blocked-apps-v1:${ID}`]: JSON.stringify({ v: 1, apps: [{ origin: 'evil.example', blockedAt: 10 }] }),
    [`brc100_recent_apps_${OLD_PROFILE}`]: JSON.stringify({ apps: [{ name: 'Peck', domain: 'peck.shop', timestamp: 5, isPinned: true, iconImageUrl: 'data:image/png;base64,AAAA' }] }),
    [`approval-history-v1:${OLD_PROFILE}`]: JSON.stringify({ v: 1, sites: { 'peck.shop': { asks: 3, approvals: 2, spendApprovals: 1, largestSpend: 500, updatedAt: 7 } } }),
    'prompts-duration-v1:protocol': 'days30',
    'prompts-duration-v1:group': 'once', // not offered for groups: dropped
    userTheme: 'dark',
    'bsv-desktop-currency': 'USD',
    'bsv-desktop-language': 'fr',
    hideBalance: '1',
    autoLockMinutes: '15',
    'bsv-desktop-notifications-v1': 'off',
    'bsv-desktop-direct-pay-v3': JSON.stringify({ receiveEnabled: false, signaling: 'relay', relayUrl: 'wss://r.example', stunUrls: [], shareLocalAddress: true, turn: { urls: 'turn:x', username: 'u', credential: 'secret' } }),
    [`walletColor:${ID}`]: 'teal',
    // never carried: secrets, caches, markers, another wallet's data
    snap: 'SECRET',
    primaryKeyHex: 'SECRET',
    [`walletOverview-v1:${ID}:main`]: '{}',
    tourDone: '1',
    [`activity-notes-v1:${OTHER}:main`]: JSON.stringify({ [TX1]: 'not mine' }),
  })
}

describe('collecting', () => {
  it('collects every portable item for the wallet, by slot, and nothing else', () => {
    const bundle = collectLocalData(ID, 'main', { profileId: OLD_PROFILE, storage: oldComputer(), now: 1234 })
    expect(bundle.format).toBe(LOCAL_DATA_FORMAT)
    expect(bundle.version).toBe(1)
    expect(bundle.createdAt).toBe(1234)
    expect(Object.keys(bundle.items.addressContacts).sort()).toEqual(['main', 'test'])
    expect(Object.keys(bundle.items.notes)).toEqual(['main'])
    const text = JSON.stringify(bundle)
    for (const leak of ['SECRET', 'not mine', 'walletOverview', 'tourDone', 'credential']) expect(text).not.toContain(leak)
    // A cached icon is a cache: only web addresses travel.
    expect(text).not.toContain('data:image')
    expect(bundle.items.approvalChoices).toEqual({ 'prompts-duration-v1:protocol': 'days30' })
  })

  it('summarizes with counts per item', () => {
    const rows = summarizeLocalData(collectLocalData(ID, 'main', { profileId: OLD_PROFILE, storage: oldComputer() }))
    const count = (id: string) => rows.find(row => row.id === id)?.count
    expect(count('addressContacts')).toBe(3)
    expect(count('notes')).toBe(2)
    expect(count('blockedApps')).toBe(1)
    expect(count('apps')).toBe(1)
    expect(count('approvalHistory')).toBe(1)
    expect(count('display')).toBe(4)
    expect(rows.map(row => row.id)).toEqual(LOCAL_DATA_ITEMS.map(item => item.id).filter(id => rows.some(row => row.id === id)))
  })

  it('leaves out profile-kept items when there is no profile id', () => {
    const bundle = collectLocalData(ID, 'main', { storage: oldComputer() })
    expect(bundle.items.apps).toBeUndefined()
    expect(bundle.items.approvalHistory).toBeUndefined()
  })

  it('picks only the chosen items', () => {
    const bundle = pickLocalData(collectLocalData(ID, 'main', { storage: oldComputer() }), ['notes'])
    expect(Object.keys(bundle.items)).toEqual(['notes'])
  })
})

describe('bringing in', () => {
  const bundle = () => collectLocalData(ID, 'main', { profileId: OLD_PROFILE, storage: oldComputer() })

  it('fills a new computer, remapping profile keys to the profile here', () => {
    const here = memory()
    const result = applyLocalData(bundle(), { scope: { identityKey: ID, chain: 'main', profileId: NEW_PROFILE }, storage: here })
    expect(JSON.parse(here.getItem(`contacts-addresses-v1:${ID}:main`)!)).toHaveLength(2)
    expect(JSON.parse(here.getItem(`contacts-addresses-v1:${ID}:test`)!)).toHaveLength(1)
    expect(JSON.parse(here.getItem(`activity-notes-v1:${ID}:main`)!)[TX1]).toBe('rent for May')
    expect(JSON.parse(here.getItem(`brc100_recent_apps_${NEW_PROFILE}`)!).apps[0]).toMatchObject({ domain: 'peck.shop', isPinned: true })
    expect(here.getItem(`brc100_recent_apps_${OLD_PROFILE}`)).toBeNull()
    expect(here.getItem(`approval-history-v1:${NEW_PROFILE}`)).toContain('peck.shop')
    expect(here.getItem('userTheme')).toBe('dark')
    expect(JSON.parse(here.getItem('bsv-desktop-direct-pay-v3')!).turn).toBeUndefined()
    expect(result.needsRestart).toBe(true)
    expect(result.applied.notes).toBe(1)
  })

  it('merges without wiping: lists join by id, the newer entry wins, this computer keeps its notes and settings', () => {
    const here = memory({
      [`contacts-addresses-v1:${ID}:main`]: JSON.stringify([contact(ADDR1, 'Landlord (new name)', 999), contact('1KFHE7w8BhaENAswwryaoccDb6qcT6DbYY', 'Only here', 1)]),
      [`activity-notes-v1:${ID}:main`]: JSON.stringify({ [TX1]: 'rent (edited here)' }),
      [`blocked-apps-v1:${ID}`]: JSON.stringify({ v: 1, apps: [{ origin: 'spam.example', blockedAt: 20 }] }),
      userTheme: 'light',
    })
    applyLocalData(bundle(), { scope: { identityKey: ID, chain: 'main', profileId: NEW_PROFILE }, storage: here })
    const contacts = JSON.parse(here.getItem(`contacts-addresses-v1:${ID}:main`)!)
    expect(contacts.map((row: any) => row.name).sort()).toEqual(['Landlord (new name)', 'Only here', 'Shop'])
    expect(JSON.parse(here.getItem(`activity-notes-v1:${ID}:main`)!)).toEqual({ [TX1]: 'rent (edited here)', [TX2]: 'coffee' })
    expect(JSON.parse(here.getItem(`blocked-apps-v1:${ID}`)!).apps.map((app: any) => app.origin)).toEqual(['spam.example', 'evil.example'])
    expect(here.getItem('userTheme')).toBe('light')
  })

  it('replace: the file wins on conflicts, but nothing here is removed', () => {
    const here = memory({
      [`activity-notes-v1:${ID}:main`]: JSON.stringify({ [TX1]: 'rent (edited here)', ['c'.repeat(64)]: 'only here' }),
      userTheme: 'light',
    })
    applyLocalData(bundle(), { scope: { identityKey: ID, chain: 'main' }, storage: here, mode: 'replace' })
    expect(JSON.parse(here.getItem(`activity-notes-v1:${ID}:main`)!)).toEqual({ [TX1]: 'rent for May', [TX2]: 'coffee', ['c'.repeat(64)]: 'only here' })
    expect(here.getItem('userTheme')).toBe('dark')
  })

  it('keeps pins from either computer', () => {
    const here = memory({ [`brc100_recent_apps_${NEW_PROFILE}`]: JSON.stringify({ apps: [{ name: 'Peck', domain: 'peck.shop', timestamp: 50 }, { name: 'X', domain: 'x.app', timestamp: 40, isPinned: true }] }) })
    applyLocalData(bundle(), { scope: { identityKey: ID, chain: 'main', profileId: NEW_PROFILE }, storage: here })
    const apps = JSON.parse(here.getItem(`brc100_recent_apps_${NEW_PROFILE}`)!).apps
    expect(apps.map((app: any) => [app.domain, !!app.isPinned])).toEqual([['peck.shop', true], ['x.app', true]])
  })

  it('brings only what was chosen, and only into the same wallet', () => {
    const here = memory()
    const result = applyLocalData(bundle(), { scope: { identityKey: OTHER, chain: 'main', profileId: NEW_PROFILE }, storage: here, only: ['notes', 'display'] })
    expect(result.skipped.notes).toBe('other-wallet')
    expect(result.skipped.addressContacts).toBe('not-chosen')
    expect(here.getItem(`activity-notes-v1:${OTHER}:main`)).toBeNull()
    expect(here.getItem('userTheme')).toBe('dark') // a setting of the computer, not of the wallet
  })

  it('is idempotent', () => {
    const here = memory()
    applyLocalData(bundle(), { scope: { identityKey: ID, chain: 'main', profileId: NEW_PROFILE }, storage: here })
    const before = JSON.stringify([...here.data])
    const again = applyLocalData(bundle(), { scope: { identityKey: ID, chain: 'main', profileId: NEW_PROFILE }, storage: here })
    expect(JSON.stringify([...here.data])).toBe(before)
    expect(again.applied).toEqual({})
  })

  it('skips items it does not know and drops values that are not valid', () => {
    const value = JSON.parse(JSON.stringify(bundle()))
    value.version = 2
    value.items.fromTheFuture = { '': 'x' }
    value.items.display.userTheme = 'neon'
    const here = memory()
    const result = applyLocalData(parseLocalDataBundle(JSON.stringify(value)), { scope: { identityKey: ID, chain: 'main' }, storage: here })
    expect(result.skipped.fromTheFuture).toBe('unknown')
    expect(here.getItem('userTheme')).toBeNull()
    expect(() => parseLocalDataBundle('{"format":"something-else"}')).toThrow()
  })
})

describe('the file, locked with the wallet', () => {
  const key = PrivateKey.fromRandom()
  const wallet = new ProtoWallet(key)
  const identityKey = key.toPublicKey().toString()
  const bundle = () => collectLocalData(identityKey, 'main', { storage: memory({ [`activity-notes-v1:${identityKey}:main`]: JSON.stringify({ [TX1]: 'rent for May' }) }) })

  it('round-trips in the same wallet, and nothing readable is outside the ciphertext', async () => {
    const text = await sealLocalData(bundle(), wallet, 'admin.local')
    expect(text).not.toContain('rent for May')
    expect(text).not.toContain(identityKey)
    expect(JSON.parse(text)).toMatchObject({ format: 'bsv-browser-settings', version: 1 })
    const opened = await openSettingsFile(text, wallet, 'admin.local', identityKey)
    expect(opened.items.notes.main).toContain('rent for May')
  })

  it('another wallet gets a plain "different wallet" error', async () => {
    const text = await sealLocalData(bundle(), wallet, 'admin.local')
    const other = new ProtoWallet(PrivateKey.fromRandom())
    const error = await openSettingsFile(text, other, 'admin.local').catch(e => e)
    expect(error).toBeInstanceOf(SettingsFileError)
    expect(error.problem).toBe('other-wallet')
    expect(error.message).toMatch(/different wallet/)
  })

  it('says when a file is not a settings file, damaged, or from a newer version', async () => {
    const text = await sealLocalData(bundle(), wallet, 'admin.local')
    const problem = (input: string) => openSettingsFile(input, wallet, 'admin.local').catch(e => e.problem)
    expect(await problem('hello')).toBe('not-settings')
    expect(await problem(JSON.stringify({ format: 'x' }))).toBe('not-settings')
    expect(await problem(JSON.stringify({ ...JSON.parse(text), version: 9 }))).toBe('newer')
    const envelope = JSON.parse(text)
    const bytes = Utils.toArray(envelope.ciphertext, 'base64'); bytes[bytes.length - 1] ^= 1
    expect(await problem(JSON.stringify({ ...envelope, ciphertext: Utils.toBase64(bytes) }))).toBe('other-wallet')
  })
})

describe('"Moving from another computer?"', () => {
  it('is offered only to a used wallet with none of its data here, until dismissed', () => {
    const empty = memory({ userTheme: 'dark' })
    expect(hasLocalDataFor(ID, 'main', empty)).toBe(false)
    expect(shouldOfferMove({ identityKey: ID, chain: 'main', walletHasHistory: false, storage: empty })).toBe(false)
    expect(shouldOfferMove({ identityKey: ID, chain: 'main', walletHasHistory: true, storage: empty })).toBe(true)
    expect(shouldOfferMove({ identityKey: ID, chain: 'main', walletHasHistory: false, settingsWaiting: true, storage: empty })).toBe(true)
    expect(shouldOfferMove({ identityKey: ID, chain: 'main', walletHasHistory: true, storage: oldComputer() })).toBe(false)
    dismissMovePrompt(ID, empty)
    expect(shouldOfferMove({ identityKey: ID, chain: 'main', walletHasHistory: true, storage: empty })).toBe(false)
  })
})
