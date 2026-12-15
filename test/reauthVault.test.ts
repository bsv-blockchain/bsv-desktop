/**
 * The vault side of asking again before secrets, and of Touch ID after setup (electron/vault.ts):
 * verify-only checks leave the vault exactly as it was; turning Touch ID on needs the device
 * password and the Touch ID prompt; turning it off drops the biometric wrap and key.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'os'
import path from 'path'
import fs from 'fs'

const TMP = path.join(os.tmpdir(), `reauth-vault-test-${process.pid}-${Date.now()}`)
const touch = { can: true, pass: true }

vi.mock('electron', () => ({
  app: { getPath: () => TMP },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (s: string) => Buffer.from('ENC:' + s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^ENC:/, ''),
  },
  systemPreferences: {
    canPromptTouchID: () => touch.can,
    promptTouchID: async () => { if (!touch.pass) throw new Error('cancelled') },
  },
}))

const PASS = 'test-passphrase-ok'
let vault: typeof import('../electron/vault')
const realPlatform = process.platform
const vaultFile = () => JSON.parse(fs.readFileSync(path.join(TMP, 'vault.dat'), 'utf8'))
const bootFile = () => JSON.parse(fs.readFileSync(path.join(TMP, 'boot-config.json'), 'utf8'))
const bioKeyExists = () => fs.existsSync(path.join(TMP, 'vault-bio.dat'))

describe('re-authentication and Touch ID in the vault', () => {
  beforeEach(async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    touch.can = true
    touch.pass = true
    fs.rmSync(TMP, { recursive: true, force: true })
    fs.mkdirSync(TMP, { recursive: true })
    vi.resetModules()
    vault = await import('../electron/vault')
    vault._resetForTests()
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    vi.useRealTimers()
  })

  it('verifyPassphrase checks the password and changes nothing', async () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: false, initialSecrets: { snap: 'S' } })
    const before = fs.readFileSync(path.join(TMP, 'vault.dat'), 'utf8')
    expect(await vault.verifyPassphrase(PASS)).toEqual({ ok: true })
    expect(vault.isUnlocked()).toBe(true)
    expect(vault.getSecret('snap')).toBe('S')
    expect(fs.readFileSync(path.join(TMP, 'vault.dat'), 'utf8')).toBe(before)

    // While locked it stays locked: a check never unlocks.
    vault.lock()
    expect(await vault.verifyPassphrase(PASS)).toEqual({ ok: true })
    expect(vault.isUnlocked()).toBe(false)
    expect(vault.getSecret('snap')).toBeNull()
  })

  it('verifyPassphrase refuses a wrong password, keeps the wallet open, and shares the rate limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    vault.enroll({ passphrase: PASS, enableBiometrics: false, initialSecrets: { snap: 'S' } })
    const bad = await vault.verifyPassphrase('wrong-password-here')
    expect(bad.ok).toBe(false)
    expect((bad as any).error).toMatch(/Incorrect device password/)
    expect(vault.isUnlocked()).toBe(true)
    expect(vault.getSecret('snap')).toBe('S')
    // Straight away: the same wait as the lock screen.
    expect((await vault.verifyPassphrase(PASS) as any).error).toMatch(/Too many attempts\. Try again in 1 second/)
    expect((await vault.unlockWithPassphrase(PASS) as any).error).toMatch(/Too many attempts/)
    vi.setSystemTime(new Date('2026-12-01T10:00:01Z'))
    expect(await vault.verifyPassphrase(PASS)).toEqual({ ok: true })
  })

  it('verifyPassphrase without a vault says so', async () => {
    expect((await vault.verifyPassphrase(PASS) as any).error).toMatch(/No protected wallet/)
  })

  it('turns Touch ID on after setup with the password and the prompt, and verifyBiometrics then works', async () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: false, initialSecrets: { snap: 'S' } })
    expect(vault.status().methods).toEqual(['passphrase'])
    expect((await vault.verifyBiometrics() as any).error).toMatch(/isn't set up/)

    expect(await vault.enableBiometrics(PASS)).toEqual({ ok: true })
    expect(vault.status().methods).toEqual(['passphrase', 'se'])
    expect(vaultFile().wraps.se).toBeTruthy()
    expect(bootFile().unlockMethods).toEqual(['passphrase', 'se'])
    expect(bioKeyExists()).toBe(true)
    // Same secrets, same password.
    expect(vault.getSecret('snap')).toBe('S')
    expect(await vault.verifyBiometrics()).toEqual({ ok: true })

    // And it unlocks after a lock, by Touch ID or by password.
    vault.lock()
    expect(await vault.unlockWithBiometrics()).toEqual({ ok: true })
    expect(vault.getSecret('snap')).toBe('S')
    vault.lock()
    expect(await vault.unlockWithPassphrase(PASS)).toEqual({ ok: true })
  })

  it('does not turn Touch ID on with a wrong password, a cancelled prompt, while locked or without biometrics', async () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: false })
    expect((await vault.enableBiometrics('wrong-password-here') as any).error).toMatch(/Incorrect/)
    vault._resetForTests()
    await vault.unlockWithPassphrase(PASS)

    touch.pass = false
    expect((await vault.enableBiometrics(PASS)).ok).toBe(false)
    expect(vaultFile().wraps.se).toBeUndefined()

    touch.pass = true
    touch.can = false
    expect((await vault.enableBiometrics(PASS)).ok).toBe(false)

    touch.can = true
    vault.lock()
    expect((await vault.enableBiometrics(PASS) as any).error).toMatch(/Unlock/)
    expect(vault.status().methods).toEqual(['passphrase'])
  })

  it('verifyBiometrics with a cancelled prompt fails and changes nothing', async () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: true, initialSecrets: { snap: 'S' } })
    touch.pass = false
    expect((await vault.verifyBiometrics()).ok).toBe(false)
    expect(vault.isUnlocked()).toBe(true)
    expect(vault.getSecret('snap')).toBe('S')
  })

  it('verifyBiometrics failures share the rate limit with the lock screen', async () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: true, initialSecrets: { snap: 'S' } })
    touch.pass = false
    expect((await vault.verifyBiometrics() as any).error).toMatch(/cancelled/)
    // A failure, as on the lock screen: the next attempt has to wait.
    touch.pass = true
    expect((await vault.verifyBiometrics() as any).error).toMatch(/Too many attempts/)
    expect((await vault.verifyPassphrase(PASS) as any).error).toMatch(/Too many attempts/)
    expect(vault.isUnlocked()).toBe(true)
  })

  it('turns Touch ID off: the wrap and the key go, the password keeps working', async () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: true, initialSecrets: { snap: 'S' } })
    expect(vault.status().methods).toEqual(['passphrase', 'se'])
    expect(vault.disableBiometrics()).toEqual({ ok: true })
    expect(vault.status().methods).toEqual(['passphrase'])
    expect(vaultFile().wraps.se).toBeUndefined()
    expect(bootFile().unlockMethods).toEqual(['passphrase'])
    expect(bioKeyExists()).toBe(false)
    vault.lock()
    expect((await vault.unlockWithBiometrics()).ok).toBe(false)
    expect(await vault.unlockWithPassphrase(PASS)).toEqual({ ok: true })
    expect(vault.getSecret('snap')).toBe('S')
  })

  it('turning Touch ID off needs the wallet open', () => {
    vault.enroll({ passphrase: PASS, enableBiometrics: true })
    vault.lock()
    expect(vault.disableBiometrics().ok).toBe(false)
    expect(vault.status().methods).toEqual(['passphrase', 'se'])
  })
})
