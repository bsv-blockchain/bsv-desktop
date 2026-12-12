/**
 * Recovery-phrase profiles in the phone apps' format (expo-wallet-toolbox core/profiles):
 * optional names with a default label, removed-profile markers, a network per profile, and
 * restore discovery.
 */
import { describe, expect, test, vi } from 'vitest'
import { PrivateKey, Utils } from '@bsv/sdk'
import { MnemonicProfileWalletManager, parseMnemonicProfiles, normalizeProfileName, MAX_PROFILE_NAME_LENGTH } from '../src/lib/services/MnemonicProfileWalletManager'
import { discoverProfiles } from '../src/lib/services/profileDiscovery'
import { profileLabel } from '../src/lib/services/profileLabel'
import { deriveMnemonicWallet } from '../src/lib/utils/mnemonicRecovery'
import type { WalletNetwork } from '../src/lib/networkConfig'

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const key = (n: number) => deriveMnemonicWallet(PHRASE, n).identityKey
const id = (n: number) => Utils.toArray(key(n), 'hex')

function makeManager(state?: unknown, network: WalletNetwork = 'main') {
  let current = network
  const builder = vi.fn(async (primaryKey: number[]) => { void new PrivateKey(primaryKey); return {} as any })
  const manager = new MnemonicProfileWalletManager('admin.test', builder, () => PHRASE, parseMnemonicProfiles(state, network), () => current)
  return { manager, builder, setNetwork: (n: WalletNetwork) => { current = n } }
}

describe('names', () => {
  test('an unnamed profile shows "Profile n+1"; the label is never saved', async () => {
    const { manager } = makeManager()
    await manager.addProfile('')
    expect(manager.listProfiles().map(p => p.name)).toEqual(['Profile 1', 'Profile 2'])
    expect(manager.profileState.profiles.map(p => p.name)).toEqual([undefined, undefined])
    expect(manager.profileRecords().map(p => [p.name, p.label])).toEqual([['', 'Profile 1'], ['', 'Profile 2']])
  })

  test('new names are at most 24 characters, counted by character', () => {
    expect(MAX_PROFILE_NAME_LENGTH).toBe(24)
    expect(normalizeProfileName('  ' + 'a'.repeat(30) + '  ')).toBe('a'.repeat(24))
    // 24 emoji, not 12: an emoji is never split.
    expect(Array.from(normalizeProfileName('😀'.repeat(30))!)).toHaveLength(24)
    expect(normalizeProfileName('   ')).toBeUndefined()
  })

  test('names saved before the limit stay as they were', () => {
    const long = 'A savings profile with a long old name'
    expect(parseMnemonicProfiles({ active: 0, profiles: [{ index: 0, name: long }] }).profiles[0].name).toBe(long)
  })

  test('the default names older versions saved become the label again', () => {
    const parsed = parseMnemonicProfiles({ active: 0, profiles: [{ index: 0, name: 'Default' }, { index: 1, name: 'Profile 2' }, { index: 2, name: 'Profile 9' }, { index: 3, name: 'Default' }] })
    expect(parsed.profiles.map(p => p.name)).toEqual([undefined, undefined, 'Profile 9', 'Default'])
  })

  test('a name may not match the label another profile shows', async () => {
    const { manager } = makeManager()
    await manager.addProfile('')
    await expect(manager.renameProfile(id(0), 'PROFILE 2')).rejects.toThrow('already in use')
  })

  test('a copied name that another profile shows as its label gets " (2)"', () => {
    const { manager } = makeManager()
    manager.adoptProfiles([{ index: 0, name: 'Profile 2' }, { index: 1 }])
    expect(manager.listProfiles().map(p => p.name)).toEqual(['Profile 2 (2)', 'Profile 2'])
  })

  test('profileLabel takes a translation', () => {
    expect(profileLabel({ index: 2 }, (k, o) => `${k}:${o?.number}`)).toBe('profile_label:3')
    expect(profileLabel({ index: 2, name: 'Work' })).toBe('Work')
  })
})

describe('removed profiles', () => {
  const state = { active: 2, profiles: [{ index: 0 }, { index: 1, name: 'Old', deleted: true }, { index: 2, name: 'Work' }], order: [1, 2, 0], hidden: [1] }

  test('stay as markers that keep their index; profile 0 is never removed', () => {
    const parsed = parseMnemonicProfiles({ ...state, profiles: [{ index: 0, deleted: true }, ...state.profiles.slice(1)] })
    expect(parsed.profiles.map(p => [p.index, !!p.deleted])).toEqual([[0, false], [1, true], [2, false]])
    expect(parsed.order).toEqual([2, 0])
    expect(parsed.hidden).toBeUndefined()
  })

  test('the open profile is never a removed one', () => {
    expect(parseMnemonicProfiles({ ...state, active: 1 }).active).toBe(0)
  })

  test('are left out of lists, layout and switching; a new profile takes the next index', async () => {
    const { manager } = makeManager(state)
    expect(manager.listProfiles().map(p => p.identityKey)).toEqual([key(0), key(2)])
    expect(manager.profileRecords().map(p => p.index)).toEqual([0, 2])
    expect(manager.removedIndices()).toEqual([1])
    expect(manager.getProfileLayout().order).toEqual([key(2), key(0)])
    await expect(manager.switchProfile(id(1))).rejects.toThrow('Profile not found')
    await expect(manager.renameProfile(id(1), 'Back')).rejects.toThrow('Profile not found')
    await manager.addProfile('Next')
    expect(manager.profileState.profiles.map(p => p.index)).toEqual([0, 1, 2, 3])
  })

  test('a copy keeps the other device\'s removals; a gap it did not mark stays a live profile', () => {
    const { manager } = makeManager()
    manager.adoptProfiles([{ index: 0, name: 'Everyday' }, { index: 3, name: 'Savings' }], { removed: [1, 0, 3] })
    expect(manager.profileState.profiles.map(p => [p.index, p.name, !!p.deleted])).toEqual([
      [0, 'Everyday', false], [1, undefined, true], [2, undefined, false], [3, 'Savings', false],
    ])
  })

  test('a copy never removes a profile this device has, and brings back one it copies', () => {
    const { manager } = makeManager({ active: 0, profiles: [{ index: 0 }, { index: 1, name: 'Here' }, { index: 2, deleted: true }] })
    manager.adoptProfiles([{ index: 2, name: 'Back' }], { removed: [1], keepNames: true, keepActive: true })
    expect(manager.profileState.profiles.map(p => [p.index, p.name, !!p.deleted])).toEqual([[0, undefined, false], [1, 'Here', false], [2, 'Back', false]])
  })
})

describe('a network per profile', () => {
  test('older records take the wallet\'s network; records keep their own', () => {
    const parsed = parseMnemonicProfiles({ active: 0, profiles: [{ index: 0 }, { index: 1, network: 'test' }, { index: 2, network: 'nope' }] }, 'ttn')
    expect(parsed.profiles.map(p => p.network)).toEqual(['ttn', 'test', 'ttn'])
  })

  test('a new profile starts on the wallet\'s network now', async () => {
    const { manager, setNetwork } = makeManager()
    setNetwork('test')
    await manager.addProfile('Trying')
    expect(manager.profileState.profiles[1].network).toBe('test')
    expect(manager.networkOf(id(1))).toBe('test')
  })

  test('switchProfile refuses a profile on another network (WalletService reopens on its network instead)', async () => {
    const { manager, builder } = makeManager({ active: 0, profiles: [{ index: 0 }, { index: 1, network: 'test' }] })
    await manager.unlockActiveProfile()
    await expect(manager.switchProfile(id(1))).rejects.toThrow('another network')
    expect(builder).toHaveBeenCalledTimes(1)
    manager.selectProfile(id(1))
    expect(manager.activeProfileIndex).toBe(1)
  })

  test('a profile runs on the network it opens on (a wallet made on a test network starts there)', async () => {
    const { manager } = makeManager(undefined, 'test')
    // The default state says mainnet until the profile opens.
    expect(manager.profileState.profiles[0].network).toBe('test')
    const fresh = new MnemonicProfileWalletManager('admin.test', async () => ({}) as any, () => PHRASE, { active: 0, profiles: [{ index: 0, network: 'main' }] }, () => 'test')
    await fresh.unlockActiveProfile()
    expect(fresh.profileState.profiles[0].network).toBe('test')
  })

  test('start-up can tell which profile a saved key belongs to', () => {
    const { manager } = makeManager({ active: 0, profiles: [{ index: 0 }, { index: 1 }, { index: 2, deleted: true }] })
    expect(manager.profileIndexOfKey(deriveMnemonicWallet(PHRASE, 1).keyHex)).toBe(1)
    expect(manager.profileIndexOfKey(deriveMnemonicWallet(PHRASE, 2).keyHex)).toBeUndefined()
    expect(manager.profileIndexOfKey('11'.repeat(32))).toBeUndefined()
  })

  test('a network change moves only the open profile', () => {
    const { manager } = makeManager({ active: 1, profiles: [{ index: 0 }, { index: 1 }] })
    manager.setActiveProfileNetwork('test')
    expect(manager.profileState.profiles.map(p => p.network)).toEqual(['main', 'test'])
  })

  test('profiles copied in run on the copy\'s network; profiles here keep theirs', () => {
    const { manager } = makeManager({ active: 0, profiles: [{ index: 0, network: 'main' }] })
    manager.adoptProfiles([{ index: 0 }, { index: 1 }], { network: 'test', keepActive: true })
    expect(manager.profileState.profiles.map(p => p.network)).toEqual(['main', 'test'])
  })
})

describe('restore discovery', () => {
  const backups: Record<number, WalletNetwork[]> = { 1: ['main'], 2: ['test', 'main'], 3: ['test'] }
  const indexOf = (primaryKey: number[]) => [1, 2, 3, 4, 5].find(n => Utils.toHex(primaryKey) === deriveMnemonicWallet(PHRASE, n).keyHex) ?? -1
  const probe = async (primaryKey: number[], chain: WalletNetwork) => (backups[indexOf(primaryKey)] ?? []).includes(chain)

  test('finds profiles 1, 2, … until one has no backup, preferring mainnet', async () => {
    const found: Array<[number, WalletNetwork, WalletNetwork[]]> = []
    const count = await discoverProfiles({ mnemonic: PHRASE, probe, register: (n, network, chains) => { found.push([n, network, chains]) } })
    expect(count).toBe(3)
    expect(found).toEqual([[1, 'main', ['main']], [2, 'main', ['main', 'test']], [3, 'test', ['test']]])
  })

  test('passes over removed profiles without ending the search', async () => {
    const found: number[] = []
    await discoverProfiles({ mnemonic: PHRASE, probe, skip: n => n === 2, register: n => { found.push(n) } })
    expect(found).toEqual([1, 3])
  })

  test('an outage stops the search and keeps what was found', async () => {
    const found: number[] = []
    const flaky = async (primaryKey: number[], chain: WalletNetwork) => { if (indexOf(primaryKey) === 2) throw new Error('offline'); return probe(primaryKey, chain) }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await discoverProfiles({ mnemonic: PHRASE, probe: flaky, register: n => { found.push(n) } })
    expect(found).toEqual([1])
  })

  test('the manager registers only the next free slot, once, with what to restore', async () => {
    const { manager } = makeManager()
    expect(manager.registerDiscoveredProfile(2, 'main', ['main'])).toBe(false)
    expect(manager.registerDiscoveredProfile(1, 'main', ['main', 'test', 'main'])).toBe(true)
    expect(manager.registerDiscoveredProfile(1, 'main', ['main'])).toBe(false)
    expect(manager.profileState.profiles[1]).toEqual({ index: 1, network: 'main', restorePending: ['main', 'test'] })
    manager.clearRestorePending(1, 'main')
    expect(manager.profileState.profiles[1].restorePending).toEqual(['test'])
    manager.clearRestorePending(1, 'test')
    expect(manager.profileState.profiles[1]).toEqual({ index: 1, network: 'main' })
  })
})
