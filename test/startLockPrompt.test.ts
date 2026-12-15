/**
 * Touch ID on open (shell/biometricAutoPrompt.ts, VaultGate.tsx) and "Lock when the computer
 * sleeps or locks" (createSystemLock and the preference in shell/autoLock.ts, the powerMonitor
 * wiring in electron/main.ts and preload.ts). No DOM, so the rules are tested as functions and
 * the wiring in source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  LOCK_REASON_KEY, LOCK_REQUEST_WINDOW_MS, lockReasonFor, rememberLockReason, shouldAutoPromptBiometrics, takeLockReason, type AutoPromptState,
} from '../src/lib/components/shell/biometricAutoPrompt'
import {
  LOCK_ON_SLEEP_CHANGED_EVENT, LOCK_ON_SLEEP_KEY, SYSTEM_LOCK_MAX_ATTEMPTS, SYSTEM_LOCK_RETRY_MS, createSystemLock, readLockOnSleep, writeLockOnSleep,
} from '../src/lib/components/shell/autoLock'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
  }
}

const base: AutoPromptState = { locked: true, biometricsEnrolled: true, alreadyPrompted: false, busy: false, reason: null, windowActive: true, returned: false }

describe('opening Touch ID by itself', () => {
  it('cold start: once the window is shown and focused', () => {
    expect(shouldAutoPromptBiometrics(base)).toBe(true)
    expect(shouldAutoPromptBiometrics({ ...base, windowActive: false })).toBe(false)
  })

  it('never when the vault is not locked, biometrics are not enrolled, or an unlock is under way', () => {
    expect(shouldAutoPromptBiometrics({ ...base, locked: false })).toBe(false)
    expect(shouldAutoPromptBiometrics({ ...base, biometricsEnrolled: false })).toBe(false)
    expect(shouldAutoPromptBiometrics({ ...base, busy: true })).toBe(false)
  })

  it('only once: not again after a cancel or a failure', () => {
    expect(shouldAutoPromptBiometrics({ ...base, alreadyPrompted: true })).toBe(false)
    expect(shouldAutoPromptBiometrics({ ...base, reason: 'system', returned: true, alreadyPrompted: true })).toBe(false)
  })

  it('never after a lock the person chose, even with the window in front', () => {
    expect(shouldAutoPromptBiometrics({ ...base, reason: 'user' })).toBe(false)
    expect(shouldAutoPromptBiometrics({ ...base, reason: 'user', returned: true })).toBe(false)
  })

  it('after the idle timer or sleep: when the person comes back, in front', () => {
    for (const reason of ['idle', 'system'] as const) {
      expect(shouldAutoPromptBiometrics({ ...base, reason })).toBe(false)
      expect(shouldAutoPromptBiometrics({ ...base, reason, returned: true })).toBe(true)
      expect(shouldAutoPromptBiometrics({ ...base, reason, returned: true, windowActive: false })).toBe(false)
    }
  })

  it('tells a lock the timer or the computer asked for from one the person asked for', () => {
    const now = 1_000_000
    expect(lockReasonFor(null, now)).toBe('user')
    expect(lockReasonFor({ reason: 'user', at: now }, now)).toBe('user')
    expect(lockReasonFor({ reason: 'idle', at: now - 1000 }, now)).toBe('idle')
    expect(lockReasonFor({ reason: 'system', at: now - LOCK_REQUEST_WINDOW_MS }, now)).toBe('system')
    // A request that didn't land long ago (the wallet was busy) doesn't stand for a later lock.
    expect(lockReasonFor({ reason: 'idle', at: now - LOCK_REQUEST_WINDOW_MS - 1 }, now)).toBe('user')
    expect(lockReasonFor({ reason: 'idle', at: now + 10 }, now)).toBe('user')
  })

  it('hands the reason to the reloaded page once', () => {
    const storage = memory()
    rememberLockReason('system', storage)
    expect(storage.getItem(LOCK_REASON_KEY)).toBe('system')
    expect(takeLockReason(storage)).toBe('system')
    expect(takeLockReason(storage)).toBeNull()
    expect(takeLockReason(memory({ [LOCK_REASON_KEY]: 'nonsense' }))).toBeNull()
    expect(takeLockReason({ getItem: () => { throw new Error('x') }, removeItem: () => {} })).toBeNull()
  })
})

describe('lock when the computer sleeps or locks: the preference', () => {
  it('is on by default and saves only "off"', () => {
    const storage = memory()
    const target = { dispatchEvent: vi.fn(() => true) }
    expect(readLockOnSleep(storage)).toBe(true)
    writeLockOnSleep(false, storage, target)
    expect(storage.getItem(LOCK_ON_SLEEP_KEY)).toBe('0')
    expect(readLockOnSleep(storage)).toBe(false)
    writeLockOnSleep(true, storage, target)
    expect(storage.map.has(LOCK_ON_SLEEP_KEY)).toBe(false)
    expect(target.dispatchEvent).toHaveBeenCalledTimes(2)
    expect((target.dispatchEvent.mock.calls[0] as unknown as [Event])[0].type).toBe(LOCK_ON_SLEEP_CHANGED_EVENT)
    expect(readLockOnSleep({ getItem: () => { throw new Error('x') } })).toBe(true)
  })

  it('is kept when the wallet is removed, like the auto-lock minutes', () => {
    expect(read('src/lib/services/WalletService.ts')).toMatch(/ALWAYS_KEPT_KEY_PREFIXES = \[[^\]]*'autoLockMinutes', 'lockOnSystemSleep'/)
    expect(LOCK_ON_SLEEP_KEY).toBe('lockOnSystemSleep')
  })
})

describe('lock when the computer sleeps or locks: the lock', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('locks at once and asks again while the window is still here (the wallet was busy)', () => {
    const lock = vi.fn()
    const system = createSystemLock({ enabled: () => true, lock })
    system.locked()
    expect(lock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(SYSTEM_LOCK_RETRY_MS)
    expect(lock).toHaveBeenCalledTimes(2)
    // No cap by default: a busy wallet is still locked after two minutes away.
    expect(SYSTEM_LOCK_MAX_ATTEMPTS).toBe(Number.POSITIVE_INFINITY)
    vi.advanceTimersByTime(SYSTEM_LOCK_RETRY_MS * 100)
    expect(lock).toHaveBeenCalledTimes(102)
    expect(vi.getTimerCount()).toBe(1)
    system.stop()
  })

  it('stops asking once the computer wakes or its screen is unlocked; the next sleep starts again', () => {
    const lock = vi.fn()
    const system = createSystemLock({ enabled: () => true, lock })
    system.locked()
    vi.advanceTimersByTime(SYSTEM_LOCK_RETRY_MS * 3)
    expect(lock).toHaveBeenCalledTimes(4)
    system.resumed()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(SYSTEM_LOCK_RETRY_MS * 10)
    expect(lock).toHaveBeenCalledTimes(4)
    system.locked()
    expect(lock).toHaveBeenCalledTimes(5)
    expect(vi.getTimerCount()).toBe(1)
    system.stop()
  })

  it('still honours an explicit attempt cap', () => {
    const lock = vi.fn()
    const system = createSystemLock({ enabled: () => true, lock, maxAttempts: 3 })
    system.locked()
    vi.advanceTimersByTime(SYSTEM_LOCK_RETRY_MS * 10)
    expect(lock).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does nothing when the preference is off, and stops when it is turned off', () => {
    let on = false
    const lock = vi.fn()
    const system = createSystemLock({ enabled: () => on, lock })
    system.locked()
    expect(lock).not.toHaveBeenCalled()
    on = true
    system.locked()
    expect(lock).toHaveBeenCalledTimes(1)
    on = false
    vi.advanceTimersByTime(SYSTEM_LOCK_RETRY_MS * 5)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('a second sleep restarts the attempts with one timer; stop clears it', () => {
    const lock = vi.fn()
    const system = createSystemLock({ enabled: () => true, lock })
    system.locked()
    system.locked()
    expect(lock).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(1)
    system.stop()
    expect(vi.getTimerCount()).toBe(0)
    system.locked()
    expect(lock).toHaveBeenCalledTimes(2)
  })
})

describe('wiring', () => {
  it('main sends system-lock on suspend and screen lock, system-resume on wake and unlock', () => {
    const main = read('electron/main.ts')
    expect(main).toMatch(/powerMonitor\.on\('suspend', \(\) => sendPowerEvent\('system-lock'\)\)/)
    expect(main).toMatch(/powerMonitor\.on\('lock-screen', \(\) => sendPowerEvent\('system-lock'\)\)/)
    expect(main).toMatch(/powerMonitor\.on\('resume', \(\) => sendPowerEvent\('system-resume'\)\)/)
    expect(main).toMatch(/powerMonitor\.on\('unlock-screen', \(\) => sendPowerEvent\('system-resume'\)\)/)
    const preload = read('electron/preload.ts')
    expect(preload).toMatch(/ipcRenderer\.on\('system-lock', listener\)/)
    expect(preload).toMatch(/ipcRenderer\.removeListener\('system-lock', listener\)/)
    expect(preload).toMatch(/ipcRenderer\.on\('system-resume', listener\)/)
    expect(read('src/global.d.ts')).toMatch(/onSystemLock: \(callback: \(\) => void\) => \(\) => void/)
  })

  it('the dashboard locks through the menu, with the system reason, and cleans up', () => {
    const hook = read('src/lib/components/shell/useAutoLock.ts')
    expect(hook).toContain("detail: { auto: true, reason: 'system' }")
    expect(hook).toContain('enabled: () => readLockOnSleep()')
    expect(hook).toMatch(/system\.stop\(\); unsubscribe\?\.\(\)/)
  })

  it('the lock screen records why it locked and asks the rules before prompting', () => {
    const gate = read('src/lib/components/VaultGate.tsx')
    expect(gate).toContain('takeLockReason()')
    expect(gate).toContain('rememberLockReason(reason)')
    expect(gate).toContain("detail?.reason || (detail?.auto ? 'idle' : 'user')")
    expect(gate).toMatch(/if \(!shouldAutoPromptBiometrics\(\{/)
    expect(gate).toContain("locked: isUnlock && !!status?.hasVault && !!status?.locked")
    expect(gate).toContain('onSystemResume')
  })
})
