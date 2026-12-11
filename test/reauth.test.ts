/**
 * Asking again before secrets (services/reauth.ts): five minutes after a confirmation, forgotten on
 * lock, how to ask, and the words for what the vault answered. Plus the wiring on the backup page,
 * the remove dialog and Settings, read as source (no DOM here).
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  REAUTH_WINDOW_MS,
  biometricsOnErrorKey,
  clearReauthOnLock,
  createReauthMemory,
  isReauthFresh,
  reauthErrorKey,
  reauthPlan,
} from '../src/lib/services/reauth'
import { LOCK_WALLET_EVENT } from '../src/lib/components/shell/autoLock'

const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

describe('isReauthFresh', () => {
  it('lasts five minutes', () => {
    expect(REAUTH_WINDOW_MS).toBe(300_000)
    expect(isReauthFresh(1_000, 1_000)).toBe(true)
    expect(isReauthFresh(1_000, 1_000 + REAUTH_WINDOW_MS - 1)).toBe(true)
    expect(isReauthFresh(1_000, 1_000 + REAUTH_WINDOW_MS)).toBe(false)
  })
  it('never without a confirmation, or with a clock set back', () => {
    expect(isReauthFresh(null, 0)).toBe(false)
    expect(isReauthFresh(Number.NaN, 0)).toBe(false)
    expect(isReauthFresh(10_000, 9_999)).toBe(false)
  })
})

describe('createReauthMemory', () => {
  it('remembers a confirmation for five minutes, then asks again', () => {
    let now = 0
    const memory = createReauthMemory(() => now)
    expect(memory.isFresh()).toBe(false)
    memory.confirm()
    now = 4 * 60_000
    expect(memory.isFresh()).toBe(true)
    now = 5 * 60_000
    expect(memory.isFresh()).toBe(false)
  })
  it('a new confirmation starts the five minutes again', () => {
    let now = 0
    const memory = createReauthMemory(() => now)
    memory.confirm()
    now = 4 * 60_000
    memory.confirm()
    now = 8 * 60_000
    expect(memory.isFresh()).toBe(true)
  })
  it('clear forgets it', () => {
    const memory = createReauthMemory(() => 0)
    memory.confirm()
    memory.clear()
    expect(memory.isFresh()).toBe(false)
  })
})

describe('clearReauthOnLock', () => {
  it('forgets the confirmation when the wallet locks (the menu asks, or the vault locks), and unsubscribes', () => {
    const target = new EventTarget()
    const memory = createReauthMemory(() => 0)
    const stop = clearReauthOnLock(target as any, memory)
    memory.confirm()
    target.dispatchEvent(new Event(LOCK_WALLET_EVENT))
    expect(memory.isFresh()).toBe(false)
    memory.confirm()
    target.dispatchEvent(new Event('vault-locked'))
    expect(memory.isFresh()).toBe(false)
    stop()
    memory.confirm()
    target.dispatchEvent(new Event(LOCK_WALLET_EVENT))
    expect(memory.isFresh()).toBe(true)
  })
})

describe('reauthPlan', () => {
  it('asks for the device password, with biometrics first only when they are on', () => {
    expect(reauthPlan({ hasVault: true, methods: ['passphrase'], biometricsAvailable: true })).toEqual({ ask: true, biometrics: false })
    expect(reauthPlan({ hasVault: true, methods: ['passphrase', 'se'], biometricsAvailable: true })).toEqual({ ask: true, biometrics: true })
    expect(reauthPlan({ hasVault: true, methods: ['passphrase', 'se'], biometricsAvailable: false })).toEqual({ ask: true, biometrics: false })
  })
  it('does not ask where this computer has no device password', () => {
    expect(reauthPlan({ hasVault: false, methods: [], biometricsAvailable: true })).toEqual({ ask: false, biometrics: false })
    expect(reauthPlan(null)).toEqual({ ask: false, biometrics: false })
  })
})

describe('error words', () => {
  it('names the wait, a wrong password, or a biometric prompt that failed', () => {
    expect(reauthErrorKey('Too many attempts. Try again in 4 seconds.', 'password')).toEqual({ key: 'vault_gate_rate_limited', seconds: 4 })
    expect(reauthErrorKey('Incorrect device password. Try again.', 'password')).toEqual({ key: 'vault_gate_wrong_password' })
    expect(reauthErrorKey('No protected wallet was found on this computer.', 'password')).toEqual({ key: 'reauth_failed' })
    expect(reauthErrorKey("Biometrics were cancelled or didn't match.", 'biometrics')).toEqual({ key: 'reauth_bio_failed' })
    expect(reauthErrorKey('Too many attempts. Try again in 1 second.', 'biometrics')).toEqual({ key: 'vault_gate_rate_limited', seconds: 1 })
  })
  it('turning Touch ID on: the wait, a wrong password, or try again', () => {
    expect(biometricsOnErrorKey('Too many attempts. Try again in 8 seconds.')).toEqual({ key: 'vault_gate_rate_limited', seconds: 8 })
    expect(biometricsOnErrorKey('Incorrect device password. Try again.')).toEqual({ key: 'vault_gate_wrong_password' })
    expect(biometricsOnErrorKey("Biometrics were cancelled or didn't match. Try again.")).toEqual({ key: 'reauth_bio_on_failed' })
  })
})

describe('wiring', () => {
  it('the backup page asks before showing the phrase or key, making shares and printing the kit', () => {
    const page = read('src/lib/pages/Dashboard/Security/index.tsx')
    expect(page).toMatch(/const reveal = \(\) => reauth\.run\(/)
    expect(page).toMatch(/onClick=\{\(\) => void reveal\(\)\}/)
    expect(page).toMatch(/const createShares = \(\) => reauth\.run\(t\('greeter_create_shares'\), makeShares\)/)
    expect(page).toMatch(/const printKit = \(request: KitRequest\) => reauth\.run\(/)
    expect(page).toContain('{reauth.sheet}')
    // No reveal without the check.
    expect(page).not.toMatch(/onClick=\{\(\) => setRevealed\(true\)\}/)
  })
  it('removing the wallet asks too', () => {
    const dialog = read('src/lib/components/RemoveWalletDialog.tsx')
    expect(dialog).toMatch(/void reauth\.run\(t\('settings_v2_remove_title'\), removeNow\)/)
    expect(dialog).toContain('{reauth.sheet}')
  })
  it('the verify and Touch ID IPC calls reach the vault, and the bridge exposes them', () => {
    const main = read('electron/main.ts')
    for (const [channel, call] of [['vault:verify-passphrase', 'verifyPassphrase'], ['vault:verify-biometrics', 'verifyBiometrics'], ['vault:enable-biometrics', 'enableBiometrics'], ['vault:disable-biometrics', 'disableBiometrics']]) {
      expect(main).toContain(`ipcMain.handle('${channel}'`)
      expect(main).toContain(`vault.${call}(`)
      expect(read('electron/preload.ts')).toContain(`ipcRenderer.invoke('${channel}'`)
      expect(read('src/global.d.ts')).toContain(`${call}: (`)
    }
  })
  it('Settings turns Touch ID on and off with a switch', () => {
    const settings = read('src/lib/pages/Dashboard/Settings/index.tsx')
    expect(settings).toContain('window.electronAPI.vault.enableBiometrics(password)')
    expect(settings).toContain('window.electronAPI.vault.disableBiometrics()')
    expect(settings).toMatch(/<Switch checked=\{!!biometrics\?\.on\}/)
    expect(settings).toContain('render: ctx.biometricsSwitch')
  })
})
