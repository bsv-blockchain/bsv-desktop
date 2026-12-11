import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import {
  PROFILE_COLORS, PROFILE_COLOR_IDS, contrastRatio, defaultProfileColor, profileAvatarPalette, readChosenProfileColor,
  readLastOpenProfileColor, readProfileColor, rememberLastOpenProfileColor, textOnProfileColor, writeProfileColor,
} from '../src/lib/services/walletColors'

const memory = () => { const map = new Map<string, string>(); return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } } }
const KEY_A = '02' + 'ab'.repeat(32)
const KEY_B = '03' + '5c'.repeat(32)
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

describe('profile colours', () => {
  it('has eight distinct swatches', () => {
    expect(PROFILE_COLOR_IDS).toHaveLength(8)
    expect(new Set(Object.values(PROFILE_COLORS)).size).toBe(8)
  })

  it('every swatch stands out from the light and dark page (3:1, WCAG 1.4.11)', () => {
    for (const id of PROFILE_COLOR_IDS) {
      for (const background of ['#FFFFFF', '#1C1C1E', '#000000']) expect(contrastRatio(PROFILE_COLORS[id], background), `${id} on ${background}`).toBeGreaterThanOrEqual(3)
    }
  })

  it('text on every swatch reaches 4.5:1 (WCAG 1.4.3)', () => {
    for (const id of PROFILE_COLOR_IDS) expect(contrastRatio(PROFILE_COLORS[id], textOnProfileColor(id)), id).toBeGreaterThanOrEqual(4.5)
  })

  it('computes WCAG contrast correctly', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5)
  })

  it('picks a stable default from the identity key, case-insensitively', () => {
    expect(defaultProfileColor(KEY_A)).toBe(defaultProfileColor(KEY_A))
    expect(defaultProfileColor(KEY_A.toUpperCase())).toBe(defaultProfileColor(KEY_A))
    expect(PROFILE_COLOR_IDS).toContain(defaultProfileColor(KEY_B))
    expect(PROFILE_COLOR_IDS).toContain(defaultProfileColor(undefined))
  })

  it('spreads keys across the palette', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) seen.add(defaultProfileColor('02' + i.toString(16).padStart(64, '0')))
    expect(seen.size).toBe(8)
  })

  it('keeps a chosen colour per identity key, and forgets it when set back to the default', () => {
    const storage = memory()
    expect(readProfileColor(KEY_A, storage)).toBe(defaultProfileColor(KEY_A))
    const other = PROFILE_COLOR_IDS.find(id => id !== defaultProfileColor(KEY_A))!
    writeProfileColor(KEY_A, other, storage)
    expect(readProfileColor(KEY_A, storage)).toBe(other)
    expect(readProfileColor(KEY_A.toUpperCase(), storage)).toBe(other)
    expect(readChosenProfileColor(KEY_B, storage)).toBe('')
    writeProfileColor(KEY_A, defaultProfileColor(KEY_A), storage)
    expect(storage.map.size).toBe(0)
    expect(readProfileColor(KEY_A, storage)).toBe(defaultProfileColor(KEY_A))
  })

  it('ignores stored values that are not colours, and storage that throws', () => {
    const storage = memory()
    storage.setItem(`walletColor:${KEY_A}`, '#ff0000')
    expect(readProfileColor(KEY_A, storage)).toBe(defaultProfileColor(KEY_A))
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => { throw new Error('denied') } }
    expect(readProfileColor(KEY_A, broken)).toBe(defaultProfileColor(KEY_A))
    expect(() => writeProfileColor(KEY_A, 'teal', broken)).not.toThrow()
  })

  it('remembers the last open profile by name only, for the lock screen', () => {
    const storage = memory()
    rememberLastOpenProfileColor('Savings', 'green', storage)
    expect(readLastOpenProfileColor('Savings', storage)).toBe('green')
    expect(readLastOpenProfileColor('Spending', storage)).toBe('')
    expect([...storage.map.values()].join()).not.toContain(KEY_A)
  })

  it('draws the avatar in kin of the profile colour', () => {
    const palette = profileAvatarPalette('blue')
    expect(palette).toHaveLength(5)
    expect(palette[0]).toBe(PROFILE_COLORS.blue)
    for (const color of palette) expect(color).toMatch(/^#[0-9A-F]{6}$/)
  })
})

describe('profile colour wiring', () => {
  it('passes the identity key to every profile avatar it owns', () => {
    const menu = read('navigation/Menu.tsx')
    expect(menu).toMatch(/<WalletAvatar name=\{profile\.name\} identityKey=\{profile\.identityKey\}/)
    expect(read('pages/Dashboard/home/BalanceCard.tsx')).toMatch(/<WalletAvatar name=\{profileName\} identityKey=\{identityKey\}/)
    expect(read('pages/Dashboard/WalletSettings/index.tsx')).toMatch(/<WalletAvatar name=\{profileName\} identityKey=\{identityKey\}/)
  })

  it('names the open profile in the header (the sidebar no longer does), opening the profiles sheet', () => {
    const dashboard = read('pages/Dashboard/index.tsx')
    expect(dashboard).toMatch(/\{activeProfile && <HeaderProfileButton/)
    expect(read('navigation/Menu.tsx')).not.toMatch(/onClick=\{\(\) => setProfileOpen\(true\)\}/)
    const button = read('pages/Dashboard/HeaderProfileButton.tsx')
    expect(button).toContain('OPEN_WALLET_PROFILES_EVENT')
    expect(button).toContain('aria-haspopup="dialog"')
  })

  it('offers the colours in Wallet settings as a radio group', () => {
    const picker = read('pages/Dashboard/WalletSettings/ProfileColorPicker.tsx')
    expect(picker).toContain('component="fieldset"')
    expect(picker).toContain('component="legend"')
    expect(picker).toContain('type="radio"')
  })

  it('sends the profile name to the tray', () => {
    expect(read('components/shell/TraySync.tsx')).toMatch(/walletName: activeProfile\?\.name/)
  })
})
