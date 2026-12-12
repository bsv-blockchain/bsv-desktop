import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PrivateKey, Utils } from '@bsv/sdk'
import {
  arrangeProfiles, hideProfile, hideRefusal, isProfileHidden, keepsProfileLayout, moveProfile, parseProfileLayout, profileLayoutWalletKey,
  pruneProfileLayout, readProfileLayout, typedProfileName, readStoredProfileLayout, saveProfileLayout, showProfile, visibleProfiles, writeStoredProfileLayout,
  PROFILE_LAYOUT_PREFIX, type ProfileLayout,
} from '../src/lib/services/profileOrder'
import { MnemonicProfileWalletManager, parseMnemonicProfiles } from '../src/lib/services/MnemonicProfileWalletManager'
import { buildProfileCommands } from '../src/lib/components/shell/profileCommands'

const key = (n: number) => '02' + n.toString(16).padStart(2, '0').repeat(32)
const A = key(1), B = key(2), C = key(3), D = key(4)
const profile = (identityKey: string, extra: { active?: boolean; id?: number[] } = {}) => ({ identityKey, name: identityKey.slice(0, 6), id: extra.id ?? [Number.parseInt(identityKey.slice(2, 4), 16)], active: !!extra.active })
const four = () => [profile(A, { active: true, id: [0, 0] }), profile(B), profile(C), profile(D)]
const empty = (): ProfileLayout => ({ order: [], hidden: [] })
const memory = () => { const map = new Map<string, string>(); return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } } }
// Source files, for the wiring checks.
const source = Object.fromEntries(['navigation/Menu.tsx', 'components/DeleteProfileDialog.tsx', 'components/shell/TraySync.tsx', 'navigation/useProfileCount.ts']
  .map(file => path.resolve(__dirname, '../src/lib', file)).filter(full => fs.existsSync(full)) // the tray ships in its own change
  .map(full => [path.relative(path.resolve(__dirname, '../src/lib'), full), fs.readFileSync(full, 'utf8')]))
const read = (file: string) => source[file]
const keys = (list: Array<{ identityKey: string }>) => list.map(p => p.identityKey)

describe('profile layout parsing', () => {
  it('reads anything unreadable as the wallet order with nothing hidden', () => {
    expect(parseProfileLayout(undefined)).toEqual(empty())
    expect(parseProfileLayout('nope')).toEqual(empty())
    expect(parseProfileLayout({ order: 'x', hidden: [1, 2] })).toEqual(empty())
  })

  it('keeps only identity keys, once each', () => {
    expect(parseProfileLayout({ order: [B, 'bad', B, A], hidden: [C, C.toUpperCase()] })).toEqual({ order: [B, A], hidden: [C] })
  })
})

describe('arranging profiles', () => {
  it('follows the layout order, then the wallet order for profiles it does not name', () => {
    expect(keys(arrangeProfiles(four(), { order: [C, A], hidden: [] }))).toEqual([C, A, B, D])
    expect(keys(arrangeProfiles(four(), empty()))).toEqual([A, B, C, D])
  })

  it('leaves hidden profiles out of the switcher, never the open one', () => {
    const layout = { order: [], hidden: [B, A] }
    expect(keys(visibleProfiles(four(), layout))).toEqual([A, C, D])
    expect(isProfileHidden(four()[0], layout)).toBe(false)
    // Open by identity key rather than flag (the palette passes the open key).
    const plain = four().map(p => ({ ...p, active: false }))
    expect(keys(visibleProfiles(plain, { order: [], hidden: [A, B] }, A))).toEqual([A, C, D])
  })

  it('always shows at least one profile', () => {
    const plain = four().map(p => ({ ...p, active: false }))
    expect(keys(visibleProfiles(plain, { order: [D], hidden: [A, B, C, D] }))).toEqual([D])
  })
})

describe('hiding and showing', () => {
  it('refuses the open profile and the last visible one', () => {
    const list = four()
    expect(hideRefusal(list, empty(), A)).toBe('active')
    expect(hideRefusal(list, empty(), B)).toBeNull()
    expect(hideRefusal(list, empty(), key(9))).toBe('unknown')
    const plain = list.map(p => ({ ...p, active: false }))
    expect(hideRefusal(plain, { order: [], hidden: [A, B, C] }, D)).toBe('last')
    expect(() => hideProfile(empty(), list, A)).toThrow('active')
  })

  it('hides and shows again without touching the order', () => {
    const list = four()
    const hidden = hideProfile({ order: [D, C], hidden: [] }, list, C)
    expect(hidden).toEqual({ order: [D, C], hidden: [C] })
    expect(hideProfile(hidden, list, C)).toEqual(hidden)
    expect(showProfile(hidden, list, C)).toEqual({ order: [D, C], hidden: [] })
  })

  it('forgets profiles that are gone', () => {
    expect(pruneProfileLayout({ order: [A, key(9)], hidden: [key(9)] }, four())).toEqual({ order: [A], hidden: [] })
  })
})

describe('moving', () => {
  it('moves one place up or down in the full list, hidden ones included', () => {
    const list = four()
    expect(moveProfile(empty(), list, C, -1).order).toEqual([A, C, B, D])
    expect(moveProfile(empty(), list, A, 1).order).toEqual([B, A, C, D])
    const withHidden = { order: [], hidden: [B] }
    expect(moveProfile(withHidden, list, C, -1)).toEqual({ order: [A, C, B, D], hidden: [B] })
  })

  it('does nothing past either end', () => {
    const layout = empty()
    expect(moveProfile(layout, four(), A, -1)).toBe(layout)
    expect(moveProfile(layout, four(), D, 1)).toBe(layout)
    expect(moveProfile(layout, four(), key(9), 1)).toBe(layout)
  })
})

describe('switcher, palette and shortcuts use the visible list', () => {
  it('gives hidden profiles no command and numbers the rest by display order', () => {
    const list = four()
    const shown = visibleProfiles(list, { order: [D, A, B, C], hidden: [B] })
    const commands = buildProfileCommands(shown, { mac: true, title: name => name, perform: () => {} })
    expect(commands.map(c => c.title)).toEqual([D.slice(0, 6), C.slice(0, 6)])
    expect(commands.map(c => c.shortcut)).toEqual(['ctrl+1', 'ctrl+3'])
  })
})

describe('where the layout is kept', () => {
  it('per wallet in localStorage, keyed by the default profile', () => {
    const store = memory()
    const list = four()
    expect(profileLayoutWalletKey(list)).toBe(A)
    expect(profileLayoutWalletKey([])).toBeNull()
    writeStoredProfileLayout(A, { order: [B], hidden: [C] }, store)
    expect(JSON.parse(store.map.get(PROFILE_LAYOUT_PREFIX + A)!)).toEqual({ order: [B], hidden: [C] })
    expect(readStoredProfileLayout(A, store)).toEqual({ order: [B], hidden: [C] })
    expect(readStoredProfileLayout(B, store)).toEqual(empty())
    // An empty layout leaves no entry behind.
    writeStoredProfileLayout(A, empty(), store)
    expect(store.map.size).toBe(0)
    store.setItem(PROFILE_LAYOUT_PREFIX + A, '{broken')
    expect(readStoredProfileLayout(A, store)).toEqual(empty())
  })

  it('in the manager when it keeps one (phrase wallets), else on this computer', () => {
    const store = memory()
    const list = four()
    const plain = { listProfiles: () => list }
    expect(keepsProfileLayout(plain)).toBe(false)
    expect(saveProfileLayout(plain, list, { order: [B], hidden: [] }, store)).toBe(false)
    expect(readProfileLayout(plain, list, store)).toEqual({ order: [B], hidden: [] })
    let kept: ProfileLayout = empty()
    const keeper = { getProfileLayout: () => kept, setProfileLayout: (layout: ProfileLayout) => { kept = layout } }
    expect(saveProfileLayout(keeper, list, { order: [C], hidden: [D] }, store)).toBe(true)
    expect(readProfileLayout(keeper, list, store)).toEqual({ order: [C], hidden: [D] })
  })
})

// ---- Recovery-phrase profiles: hidden, never deleted --------------------------------------------

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const KEYS = [
  '02f32dbd49d7a3539d9de0f007726c523ca4312b7c8eab26b018b86e0d17d460f6',
  '02cc06c6d72a54bb396267c1cd1aabaa8b58507857db58489718aefc9b9874bde6',
  '036106c200eba9b150a81e71065e88e35b8f3c711df85b032fcbd5df1c376aecb8',
]
function makeManager(state?: unknown) {
  const builder = vi.fn(async (primaryKey: number[]) => { void new PrivateKey(primaryKey); return {} as any })
  return new MnemonicProfileWalletManager('admin.test', builder, () => PHRASE, parseMnemonicProfiles(state))
}
const three = { active: 0, profiles: [{ index: 0, name: 'Default' }, { index: 1, name: 'Work' }, { index: 2, name: 'Savings' }] }

describe('recovery-phrase profile layout (snapshot config)', () => {
  it('reads older configs: same indices and names, the default name dropped, the network added', () => {
    expect(parseMnemonicProfiles(three)).toEqual({ active: 0, profiles: [{ index: 0, network: 'main' }, { index: 1, name: 'Work', network: 'main' }, { index: 2, name: 'Savings', network: 'main' }] })
    expect(Object.keys(parseMnemonicProfiles(three))).toEqual(['active', 'profiles'])
  })

  it('keeps valid order and hidden indices, never hiding the open profile', () => {
    const parsed = parseMnemonicProfiles({ ...three, active: 1, order: [2, 2, 0, 7, -1, 'x'], hidden: [1, 2, 9] })
    expect(parsed.order).toEqual([2, 0])
    expect(parsed.hidden).toEqual([2])
  })

  it('round-trips through the manager by identity key, and survives a save and reload', async () => {
    const manager = makeManager(three)
    await manager.unlockActiveProfile()
    manager.setProfileLayout({ order: [KEYS[2], KEYS[0]], hidden: [KEYS[1], KEYS[0], 'junk'] })
    expect(manager.profileState.order).toEqual([2, 0])
    expect(manager.profileState.hidden).toEqual([1]) // profile 0 is open
    expect(manager.getProfileLayout()).toEqual({ order: [KEYS[2], KEYS[0]], hidden: [KEYS[1]] })
    const reloaded = parseMnemonicProfiles(JSON.parse(JSON.stringify(manager.profileState)))
    expect({ active: reloaded.active, order: reloaded.order, hidden: reloaded.hidden }).toEqual({ active: 0, order: [2, 0], hidden: [1] })
    // Indices (derivation paths) never move.
    expect(reloaded.profiles.map(p => p.index)).toEqual([0, 1, 2])
  })

  it('shows a hidden profile again when it is opened', async () => {
    const manager = makeManager({ ...three, hidden: [1] })
    await manager.unlockActiveProfile()
    await manager.switchProfile(Utils.toArray(KEYS[1], 'hex'))
    expect(manager.profileState.hidden).toBeUndefined()
  })

  it('keeps the layout when profiles are added or renamed', async () => {
    const manager = makeManager({ ...three, order: [1, 0], hidden: [2] })
    await manager.unlockActiveProfile()
    await manager.addProfile('Travel')
    await manager.renameProfile(Utils.toArray(KEYS[1], 'hex'), 'Business')
    expect(manager.profileState.order).toEqual([1, 0])
    expect(manager.profileState.hidden).toEqual([2])
    // The new profile follows the ordered ones.
    expect(arrangeProfiles(manager.listProfiles(), manager.getProfileLayout()).map(p => p.name)).toEqual(['Business', 'Profile 1', 'Savings', 'Travel'])
  })
})

describe('deleting a profile (WAB / advanced wallets)', () => {
  it('needs the profile\'s name typed, case and spaces aside', () => {
    expect(typedProfileName('  work ', 'Work')).toBe(true)
    expect(typedProfileName('wor', 'Work')).toBe(false)
    expect(typedProfileName('', '')).toBe(false)
  })

  it('is offered for the open, non-default profile only, after a balance check', () => {
    const menu = read('navigation/Menu.tsx')
    expect(menu).toMatch(/canDeleteProfiles = supportsProfiles && !phraseProfiles && typeof managers\.walletManager\?\.deleteProfile === 'function'/)
    expect(menu).toMatch(/deletable = canDeleteProfiles && profile\.active && !isDefaultProfile\(profile\)/)
    const dialog = read('components/DeleteProfileDialog.tsx')
    expect(dialog).toMatch(/loadAccountBalance\(/)
    expect(dialog).toMatch(/balance\.state === 'empty' && typedProfileName\(typed, name\)/)
  })

  it('tray and profile count read the visible list', () => {
    if (read('components/shell/TraySync.tsx') !== undefined) expect(read('components/shell/TraySync.tsx')).toMatch(/visibleProfiles\(all, readProfileLayout\(manager, all\)/)
    expect(read('navigation/useProfileCount.ts')).toMatch(/visibleProfiles\(/)
  })
})
