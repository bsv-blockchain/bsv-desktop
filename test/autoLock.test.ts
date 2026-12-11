/**
 * Locking from the shell: Cmd/Ctrl+L, "Lock automatically" and its idle scheduler, and the
 * profile name kept for the lock screen. No DOM test environment, so the scheduler is tested
 * with fake timers and the wiring is checked in source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  ATTEMPT_RETRY_MS, AUTO_LOCK_CHANGED_EVENT, AUTO_LOCK_KEY, BLOCKED_RETRY_MS, LOCK_SCREEN_PROFILE_NAME_KEY,
  createIdleLock, idleLockWaits, shouldRunOverOverlay, readAutoLockMinutes, rememberLockScreenProfileName, writeAutoLockMinutes,
} from '../src/lib/components/shell/autoLock'
import { RUNS_WHILE_TYPING, SHORTCUTS, matchShortcut, type KeyLike } from '../src/lib/components/shell/shortcuts'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')
const press = (key: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })
const MIN = 60_000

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

describe('auto-lock preference', () => {
  it('defaults to never and ignores values that are not a choice', () => {
    expect(readAutoLockMinutes(memory())).toBe(0)
    expect(readAutoLockMinutes(memory({ [AUTO_LOCK_KEY]: '15' }))).toBe(15)
    expect(readAutoLockMinutes(memory({ [AUTO_LOCK_KEY]: '7' }))).toBe(0)
    expect(readAutoLockMinutes(memory({ [AUTO_LOCK_KEY]: 'soon' }))).toBe(0)
    expect(readAutoLockMinutes(undefined)).toBe(0)
  })

  it('saves a choice, removes the entry for never, and tells the timer', () => {
    const storage = memory()
    const events: string[] = []
    const target = { dispatchEvent: (event: Event) => { events.push(event.type); return true } }
    writeAutoLockMinutes(30, storage, target)
    expect(storage.map.get(AUTO_LOCK_KEY)).toBe('30')
    writeAutoLockMinutes(0, storage, target)
    expect(storage.map.has(AUTO_LOCK_KEY)).toBe(false)
    expect(events).toEqual([AUTO_LOCK_CHANGED_EVENT, AUTO_LOCK_CHANGED_EVENT])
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

describe('idle lock scheduler', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0) })
  afterEach(() => { vi.useRealTimers() })

  const setup = (blocked = () => false) => {
    const lock = vi.fn()
    const idle = createIdleLock({ limitMs: 5 * MIN, isBlocked: blocked, lock })
    return { lock, idle }
  }

  it('locks once the limit passes without activity', () => {
    const { lock } = setup()
    vi.advanceTimersByTime(5 * MIN - 1)
    expect(lock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('starts again from the last activity', () => {
    const { lock, idle } = setup()
    vi.advanceTimersByTime(4 * MIN)
    idle.activity()
    vi.advanceTimersByTime(4 * MIN)
    expect(lock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MIN)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('counts activity at most once every few seconds', () => {
    const { lock, idle } = setup()
    vi.advanceTimersByTime(2_000)
    idle.activity() // within the throttle: the clock still runs from 0
    vi.advanceTimersByTime(5 * MIN - 2_000)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('waits while a prompt or dialog is open, and locks soon after it closes', () => {
    let open = true
    const { lock } = setup(() => open)
    vi.advanceTimersByTime(30 * MIN)
    expect(lock).not.toHaveBeenCalled()
    open = false
    vi.advanceTimersByTime(BLOCKED_RETRY_MS)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('treats activity during an open prompt as someone being there', () => {
    let open = true
    const { lock, idle } = setup(() => open)
    vi.advanceTimersByTime(6 * MIN)
    idle.activity() // answering the prompt
    open = false
    vi.advanceTimersByTime(4 * MIN)
    expect(lock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MIN)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('asks again later when the wallet was too busy to lock', () => {
    const { lock } = setup()
    vi.advanceTimersByTime(5 * MIN)
    expect(lock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(ATTEMPT_RETRY_MS - 1)
    expect(lock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(lock).toHaveBeenCalledTimes(2)
  })

  it('locks on return when the limit passed while timers were held back (sleep)', () => {
    const { lock, idle } = setup()
    // The clock jumps without the timer firing, as after the computer sleeps.
    vi.setSystemTime(20 * MIN)
    idle.activity()
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('does nothing after stop', () => {
    const { lock, idle } = setup()
    idle.stop()
    vi.advanceTimersByTime(60 * MIN)
    idle.activity()
    expect(lock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('auto-lock wiring', () => {
  it('runs in the dashboard, listens passively and cleans up', () => {
    expect(read('src/lib/pages/Dashboard/index.tsx')).toContain('useAutoLock()')
    const hook = read('src/lib/components/shell/useAutoLock.ts')
    expect(hook).toContain("['keydown', 'pointerdown', 'wheel']")
    expect(hook).toContain('passive: true')
    expect(hook).toContain('visibilitychange')
    expect(hook).toContain('idle.stop()')
    expect(hook).toMatch(/removeEventListener\(name, onActivity, options\)/)
    expect(hook).toContain('.MuiDialog-root')
    expect(hook).toContain('detail: { auto: true }')
  })

  it('offers the choice in Settings → Preferences', () => {
    const settings = read('src/lib/pages/Dashboard/Settings/index.tsx')
    expect(settings).toContain("t('settings_auto_lock_title')")
    expect(settings).toContain('writeAutoLockMinutes(minutes)')
  })
})

describe('locking from outside the window, and while it is hidden', () => {
  it('runs only a lock from the tray over an open sheet', () => {
    expect(shouldRunOverOverlay('lock', true)).toBe(true)
    expect(shouldRunOverOverlay('lock', undefined)).toBe(false)
    expect(shouldRunOverOverlay('lock', 'yes')).toBe(false)
    expect(shouldRunOverOverlay('new-payment', true)).toBe(false)
  })

  it('waits for a sheet or a request only while the window can be seen', () => {
    expect(idleLockWaits({ hidden: false, pending: false, overlay: true })).toBe(true)
    expect(idleLockWaits({ hidden: false, pending: true, overlay: false })).toBe(true)
    expect(idleLockWaits({ hidden: false, pending: false, overlay: false })).toBe(false)
    // Closed to the tray (or minimised) with a sheet still open: locks on time.
    expect(idleLockWaits({ hidden: true, pending: true, overlay: true })).toBe(false)
  })
})
