/**
 * Locking from the shell: Cmd/Ctrl+L, the lock that follows the computer's screen lock (and no
 * wallet setting or idle timer of its own), and the profile name kept for the lock screen. No DOM
 * test environment, so the wiring is checked in source.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as autoLock from '../src/lib/components/shell/autoLock'
import { LOCK_SCREEN_PROFILE_NAME_KEY, rememberLockScreenProfileName, shouldRunOverOverlay } from '../src/lib/components/shell/autoLock'
import { RUNS_WHILE_TYPING, SHORTCUTS, matchShortcut, type KeyLike } from '../src/lib/components/shell/shortcuts'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')
const press = (key: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
  }
}

describe('Cmd/Ctrl+L', () => {
  it('locks with Cmd on macOS and Ctrl elsewhere, by letter or by position', () => {
    expect(matchShortcut(press('l', { code: 'KeyL', metaKey: true }), true)).toBe('lock')
    expect(matchShortcut(press('l', { code: 'KeyL', ctrlKey: true }), false)).toBe('lock')
    expect(matchShortcut(press('д', { code: 'KeyL', metaKey: true }), true)).toBe('lock')
  })

  it('leaves L alone without the modifier, with Shift or Alt, and on the wrong modifier', () => {
    expect(matchShortcut(press('l'), true)).toBeNull()
    expect(matchShortcut(press('L', { metaKey: true, shiftKey: true }), true)).toBeNull()
    expect(matchShortcut(press('l', { metaKey: true, altKey: true }), true)).toBeNull()
    expect(matchShortcut(press('l', { ctrlKey: true }), true)).toBeNull()
    // AZERTY-style layouts: the letter decides, not the key it sits on.
    expect(matchShortcut(press('k', { code: 'KeyL', metaKey: true }), true)).toBe('palette')
  })

  it('is listed once in the sheet and runs while typing, unlike the page shortcuts', () => {
    expect(SHORTCUTS.filter(s => s.key.toLowerCase() === 'l').map(s => s.command)).toEqual(['lock'])
    expect(RUNS_WHILE_TYPING.has('lock')).toBe(true)
    expect(RUNS_WHILE_TYPING.has('refresh')).toBe(false)
    // ⌘1–⌘6 and ⌘N / ⇧⌘N type nothing, so a focused search box mustn't swallow them.
    for (const command of ['go-wallet', 'go-payments', 'go-contacts', 'go-activity', 'go-apps', 'go-collectibles', 'go-settings', 'new-payment', 'request-payment'] as const) expect(RUNS_WHILE_TYPING.has(command)).toBe(true)
  })

  it('is wired to the menu lock, the palette and the native menu', () => {
    const keyboard = read('src/lib/components/shell/KeyboardShortcuts.tsx')
    expect(keyboard).toContain('LOCK_WALLET_EVENT')
    // Never over a sheet or dialog, by key or from the menu.
    expect(keyboard).toMatch(/RUNS_WHILE_TYPING\.has\(command\) && isTypingTarget\(event\.target\)\) \|\| hasOpenOverlay\(\)/)
    const menu = read('src/lib/navigation/Menu.tsx')
    expect(menu).toContain("window.addEventListener(LOCK_WALLET_EVENT")
    expect(menu).toMatch(/lockWallet: \(detail\?: LockWalletDetail\) => \{ if \(!busy\)/)
    expect(menu).toMatch(/id: 'wallet\.lock'[^\n]*shortcut: 'mod\+L'/)
    const appMenu = read('electron/appMenu.ts')
    expect(appMenu).toContain("command('Lock wallet', 'lock', 'CmdOrCtrl+L')")
    // The tray's lock (fromTray) runs before the overlay check; the app menu's does not.
    const trayFirst = keyboard.indexOf('shouldRunOverOverlay(command, fromTray)')
    expect(trayFirst).toBeGreaterThan(0)
    expect(trayFirst).toBeLessThan(keyboard.indexOf('if (hasOpenOverlay()) return'))
  })
})

describe('lock screen profile name', () => {
  it('keeps the trimmed name only, and nothing for no name', () => {
    const storage = memory()
    rememberLockScreenProfileName('  Work  ', storage)
    expect(storage.map.get(LOCK_SCREEN_PROFILE_NAME_KEY)).toBe('Work')
    rememberLockScreenProfileName(null, storage)
    rememberLockScreenProfileName('   ', storage)
    expect(storage.map.get(LOCK_SCREEN_PROFILE_NAME_KEY)).toBe('Work')
    rememberLockScreenProfileName('x'.repeat(100), storage)
    expect(storage.map.get(LOCK_SCREEN_PROFILE_NAME_KEY)).toHaveLength(60)
  })

  it('is written by the menu from the active profile, never a key', () => {
    const menu = read('src/lib/navigation/Menu.tsx')
    expect(menu).toContain('rememberLockScreenProfileName(activeProfile?.name)')
    expect(menu).not.toMatch(/rememberLockScreenProfileName\([^)]*identityKey/)
  })
})

describe('locking with the computer, not on a wallet timer', () => {
  it('has no idle timer and no lock setting', () => {
    for (const name of ['createIdleLock', 'idleLockWaits', 'readAutoLockMinutes', 'writeAutoLockMinutes', 'AUTO_LOCK_KEY', 'readLockOnSleep', 'writeLockOnSleep']) {
      expect(autoLock).not.toHaveProperty(name)
    }
    expect(fs.existsSync(path.resolve(__dirname, '..', 'src/lib/components/shell/useAutoLock.ts'))).toBe(false)
    expect(fs.existsSync(path.resolve(__dirname, '..', 'src/lib/components/shell/LockOnSleepSwitch.tsx'))).toBe(false)
  })

  it('runs in the dashboard and locks only on the system lock', () => {
    expect(read('src/lib/pages/Dashboard/index.tsx')).toContain('useSystemLock()')
    const hook = read('src/lib/components/shell/useSystemLock.ts')
    expect(hook).toContain("detail: { auto: true, reason: 'system' }")
    expect(hook).not.toMatch(/keydown|pointerdown|setInterval/)
  })

  it('offers no lock timer or lock switch in Settings or Wallet settings', () => {
    const settings = read('src/lib/pages/Dashboard/Settings/index.tsx')
    expect(settings).not.toMatch(/auto-lock|AutoLock|LockOnSleep|settings_auto_lock/)
    const walletSettings = read('src/lib/pages/Dashboard/WalletSettings/index.tsx')
    expect(walletSettings).not.toMatch(/auto-lock|AutoLock/)
  })
})

describe('locking from outside the window', () => {
  it('runs only a lock from the tray over an open sheet', () => {
    expect(shouldRunOverOverlay('lock', true)).toBe(true)
    expect(shouldRunOverOverlay('lock', undefined)).toBe(false)
    expect(shouldRunOverOverlay('lock', 'yes')).toBe(false)
    expect(shouldRunOverOverlay('new-payment', true)).toBe(false)
  })
})
