import { describe, it, expect, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { buildProfileCommands, profileCommandId, profileForShortcut, profileShortcuts } from '../src/lib/components/shell/profileCommands'
import { ariaKeyShortcuts, formatShortcut, matchProfileShortcut, matchShortcut, profileShortcut, SHORTCUTS, type KeyLike } from '../src/lib/components/shell/shortcuts'

const press = (key: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })
const profile = (n: number, extra = {}) => ({ id: [n], name: `P${n}`, identityKey: `02${String(n).padStart(64, '0')}`, ...extra })

describe('profile shortcuts', () => {
  it('are Control+1–9 on macOS and Alt+1–9 elsewhere, for the first nine only', () => {
    expect(profileShortcut(0, true)).toBe('ctrl+1')
    expect(profileShortcut(8, false)).toBe('alt+9')
    expect(profileShortcut(9, true)).toBeUndefined()
    expect(formatShortcut('ctrl+1', true)).toEqual(['⌃', '1'])
    expect(formatShortcut('alt+1', false)).toEqual(['Alt', '1'])
    expect(ariaKeyShortcuts('ctrl+3', true)).toBe('Control+3')
    expect(ariaKeyShortcuts('alt+3', false)).toBe('Alt+3')
  })

  it('match by key position, and never a page shortcut', () => {
    expect(matchProfileShortcut(press('1', { code: 'Digit1', ctrlKey: true }), true)).toBe(0)
    expect(matchProfileShortcut(press('&', { code: 'Digit1', ctrlKey: true }), true)).toBe(0) // AZERTY
    expect(matchProfileShortcut(press('9', { code: 'Digit9', altKey: true }), false)).toBe(8)
    // ⌘1 / Ctrl+1 stay the pages'
    expect(matchProfileShortcut(press('1', { code: 'Digit1', metaKey: true }), true)).toBeNull()
    expect(matchProfileShortcut(press('1', { code: 'Digit1', ctrlKey: true }), false)).toBeNull()
    // Option+digit types characters on macOS; the number pad types Alt codes on Windows; 0 isn't one.
    expect(matchProfileShortcut(press('¡', { code: 'Digit1', altKey: true }), true)).toBeNull()
    expect(matchProfileShortcut(press('1', { code: 'Numpad1', altKey: true }), false)).toBeNull()
    expect(matchProfileShortcut(press('0', { code: 'Digit0', ctrlKey: true }), true)).toBeNull()
    expect(matchProfileShortcut(press('1', { code: 'Digit1', ctrlKey: true, shiftKey: true }), true)).toBeNull()
    // and the app shortcuts don't take a profile press
    for (let digit = 1; digit <= 9; digit++) {
      expect(matchShortcut(press(String(digit), { code: `Digit${digit}`, ctrlKey: true }), true)).toBeNull()
      expect(matchShortcut(press(String(digit), { code: `Digit${digit}`, altKey: true }), false)).toBeNull()
    }
  })

  it("don't clash with any listed shortcut", () => {
    const taken = new Set(SHORTCUTS.map(s => `mod+${s.key}`.toLowerCase()))
    for (let i = 0; i < 9; i++) for (const mac of [true, false]) expect(taken.has(profileShortcut(i, mac)!)).toBe(false)
  })
})

describe('Switch to <profile> commands', () => {
  const profiles = Array.from({ length: 11 }, (_, n) => profile(n, n === 1 ? { active: true } : {}))
  const build = (perform = vi.fn(), activeIdentityKey?: string) => buildProfileCommands(profiles, { mac: true, activeIdentityKey, title: name => `Switch to ${name}`, perform })

  it('offers every other profile, numbered by list position', () => {
    const commands = build()
    expect(commands).toHaveLength(10)
    expect(commands.map(c => c.title)).not.toContain('Switch to P1')
    expect(commands[0]).toMatchObject({ id: 'wallet.switch-profile.0', section: 'wallet', title: 'Switch to P0', shortcut: 'ctrl+1' })
    expect(commands[1]).toMatchObject({ title: 'Switch to P2', shortcut: 'ctrl+3' })
    expect(commands.find(c => c.title === 'Switch to P9')?.shortcut).toBeUndefined()
    expect(new Set(commands.map(c => c.id)).size).toBe(commands.length)
  })

  it('runs the switch for that profile', () => {
    const perform = vi.fn()
    build(perform)[1].perform()
    expect(perform).toHaveBeenCalledWith(profiles[2])
  })

  it('leaves out the open profile by identity key too', () => {
    const list = [profile(0), profile(1)]
    expect(buildProfileCommands(list, { mac: false, activeIdentityKey: list[0].identityKey, title: n => n, perform: () => {} }).map(c => c.id)).toEqual([profileCommandId(list[1])])
  })

  it('a shortcut finds its profile, but not the open one', () => {
    expect(profileForShortcut(profiles, 0)).toBe(profiles[0])
    expect(profileForShortcut(profiles, 1)).toBeNull()
    expect(profileForShortcut(profiles, 20)).toBeNull()
    expect(profileForShortcut(profiles, null)).toBeNull()
    expect(profileShortcuts(profiles.slice(0, 2), false)).toEqual(['alt+1', 'alt+2'])
  })
})

describe('Menu wiring', () => {
  const menu = fs.readFileSync(path.join(__dirname, '../src/lib/navigation/Menu.tsx'), 'utf-8')
  it('registers the commands and shortcut through the sheet\'s own switch', () => {
    expect(menu).toContain("registerCommands('wallet-profiles', buildProfileCommands(")
    expect(menu).toMatch(/switchTo: \(profile: WalletProfile\) => \{ if \(!busy && !profile\.active\) void switchProfile\(profile\) \}/)
    expect(menu).toContain('matchProfileShortcut(event, mac)')
    expect(menu).toContain('{shortcut && <ShortcutKeys shortcut={shortcut} />}')
  })
})
