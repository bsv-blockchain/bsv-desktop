/**
 * Unlock with Touch ID from the tray (electron/trayUnlock.ts): offered only on macOS with a
 * locked vault and Touch ID set up and usable; runs the vault's own biometric unlock (its rate
 * limit included); tells the page before showing the window; one prompt at a time.
 */
import fs from 'fs'
import path from 'path'
import { describe, expect, test, vi } from 'vitest'
import { createTrayUnlock, sharedBiometricUnlock, UNLOCKED_EXTERNALLY_CHANNEL, type TrayUnlockDeps } from '../electron/trayUnlock'

const ROOT = path.resolve(__dirname, '..')

function deps(over: Partial<TrayUnlockDeps> = {}) {
  const order: string[] = []
  const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn((channel: string) => order.push(`send:${channel}`)) } }
  const d: TrayUnlockDeps = {
    platform: 'darwin',
    hasVaultFile: () => true,
    isUnlocked: () => false,
    biometricsEnrolled: () => true,
    biometricsAvailable: () => true,
    unlockWithBiometrics: vi.fn(async () => ({ ok: true as const })),
    showWindow: vi.fn(() => { order.push('show'); return win as any }),
    getWindow: () => win as any,
    ...over,
  }
  return { d, win, order }
}

describe('canUnlockFromTray', () => {
  test('macOS, vault locked, Touch ID set up and available', async () => {
    expect(await createTrayUnlock(deps().d).canUnlockFromTray()).toBe(true)
  })
  test.each([
    ['not macOS', { platform: 'win32' as const }],
    ['no vault', { hasVaultFile: () => false }],
    ['already unlocked', { isUnlocked: () => true }],
    ['Touch ID not set up', { biometricsEnrolled: () => false }],
    ['Touch ID not usable now', { biometricsAvailable: () => false }],
    ['a check throws', { hasVaultFile: () => { throw new Error('io') } }],
  ])('no when %s', async (_name, over) => {
    expect(await createTrayUnlock(deps(over).d).canUnlockFromTray()).toBe(false)
  })
})

describe('unlockFromTray', () => {
  test('success: the page hears it before the window shows', async () => {
    const { d, win, order } = deps()
    expect(await createTrayUnlock(d).unlockFromTray()).toBe(true)
    expect(d.unlockWithBiometrics).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledWith(UNLOCKED_EXTERNALLY_CHANNEL)
    expect(order).toEqual([`send:${UNLOCKED_EXTERNALLY_CHANNEL}`, 'show'])
  })

  test('cancelled, failed or rate-limited: false, no event, window left alone', async () => {
    const { d, win } = deps({ unlockWithBiometrics: vi.fn(async () => ({ ok: false as const, error: 'Too many attempts. Try again in 4 seconds.' })) })
    expect(await createTrayUnlock(d).unlockFromTray()).toBe(false)
    expect(win.webContents.send).not.toHaveBeenCalled()
    expect(d.showWindow).not.toHaveBeenCalled()
  })

  test('not offered: no prompt at all', async () => {
    const { d } = deps({ isUnlocked: () => true })
    expect(await createTrayUnlock(d).unlockFromTray()).toBe(false)
    expect(d.unlockWithBiometrics).not.toHaveBeenCalled()
  })

  test('one prompt at a time: a second caller joins the first', async () => {
    let finish!: (value: { ok: true }) => void
    const unlock = vi.fn(() => new Promise<{ ok: true }>(resolve => { finish = resolve }))
    const a = sharedBiometricUnlock(unlock)
    const b = sharedBiometricUnlock(unlock)
    finish({ ok: true })
    expect(await a).toEqual({ ok: true })
    expect(await b).toEqual({ ok: true })
    expect(unlock).toHaveBeenCalledTimes(1)
    // After it settles, a new one can start.
    void sharedBiometricUnlock(async () => ({ ok: true as const }))
    expect(unlock).toHaveBeenCalledTimes(1)
  })
})

describe('wiring', () => {
  test('the real unlock goes through the vault (same rate limit) and the lock screen shares the prompt', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/trayUnlock.ts'), 'utf8')
    expect(src).toMatch(/unlockWithBiometrics: \(\) => vault\.unlockWithBiometrics\(\)/)
    const main = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8')
    expect(main).toMatch(/sharedBiometricUnlock\(\(\) => vault\.unlockWithBiometrics\(\)\)/)
  })
  test('VaultGate finishes on the event only when the vault is really open', () => {
    const gate = fs.readFileSync(path.join(ROOT, 'src/lib/components/VaultGate.tsx'), 'utf8')
    expect(gate).toMatch(/onUnlockedExternally/)
    expect(gate).toMatch(/if \(s\.hasVault && !s\.locked\) \{[\s\S]*?await finishReady\(\)/)
    expect(gate).toMatch(/autoPrompted\.current = true/)
  })
})
