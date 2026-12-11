/**
 * Biometric / passphrase vault for wallet secrets.
 *
 * Secrets on disk live only inside AES-GCM ciphertext under a random DEK.
 * The DEK is wrapped by a passphrase (always) and optionally by a biometric wrap.
 * In-memory DEK + plaintext secrets exist only after unlock until lock/exit.
 */
import { app } from 'electron'
import path from 'path'
import fs from 'fs'
import {
  AAD,
  aesGcmDecrypt,
  aesGcmEncrypt,
  b64,
  defaultKdf,
  randomDek,
  ScryptKdf,
  unwrapDekWithPassphrase,
  wrapDekWithPassphrase,
} from './vaultCrypto.js'
import * as biometric from './biometric.js'
import { BootConfig, UnlockMethod, updateBootConfig, getBootConfig, clearBootConfig } from './bootConfig.js'

// importedKeys: wallets first opened with a private key and kept beside a recovery phrase's
// profiles (identity key → private key hex, JSON).
export const ALLOWED: ReadonlySet<string> = new Set(['snap', 'primaryKeyHex', 'mnemonic12', 'importedKeys'])

export type SecretMap = Record<string, string>

interface VaultFile {
  version: 2
  kdf: ScryptKdf
  wraps: {
    se?: { platform: string; label: string; blob: string }
    passphrase: { blob: string }
  }
  nonce: string
  ciphertext: string
  aad: string
}

export interface VaultStatus {
  locked: boolean
  hasVault: boolean
  methods: UnlockMethod[]
  biometricsAvailable: boolean
  needsMigration: boolean
}

export type VaultResult = { ok: true } | { ok: false; error: string }

const RATE_LIMIT_BASE_MS = 500
const RATE_LIMIT_MAX_MS = 15_000

let dek: Buffer | null = null
let secrets: SecretMap = {}
let unlocked = false
let failCount = 0
let nextAttemptAt = 0

function assertAllowed(name: string): void {
  if (!ALLOWED.has(name)) throw new Error(`vault: name not permitted: ${name}`)
}

function vaultPath(): string {
  return path.join(app.getPath('userData'), 'vault.dat')
}

function secretsDatPath(): string {
  return path.join(app.getPath('userData'), 'secrets.dat')
}

function readVaultFile(): VaultFile | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(vaultPath(), 'utf8'))
    if (parsed && parsed.version === 2 && parsed.wraps?.passphrase) return parsed as VaultFile
  } catch {
    // missing/corrupt
  }
  return null
}

function writeVaultFile(file: VaultFile): void {
  const tmp = vaultPath() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(file), { mode: 0o600 })
  fs.renameSync(tmp, vaultPath())
}

function sealWithDek(currentDek: Buffer, map: SecretMap): Pick<VaultFile, 'nonce' | 'ciphertext' | 'aad'> {
  const payload: SecretMap = {}
  for (const name of ALLOWED) {
    if (map[name] != null) payload[name] = map[name]
  }
  const plain = Buffer.from(JSON.stringify(payload), 'utf8')
  const { nonce, ciphertext } = aesGcmEncrypt(currentDek, plain, AAD)
  return { nonce, ciphertext, aad: 'bsv-desktop-vault-v2' }
}

function openWithDek(currentDek: Buffer, file: VaultFile): SecretMap {
  const plain = aesGcmDecrypt(currentDek, file.nonce, file.ciphertext, AAD)
  const obj = JSON.parse(plain.toString('utf8')) as SecretMap
  const out: SecretMap = {}
  for (const name of Object.keys(obj)) {
    if (ALLOWED.has(name) && typeof obj[name] === 'string') out[name] = obj[name]
  }
  return out
}

function persistUnlocked(): void {
  if (!unlocked || !dek) throw new Error('VAULT_LOCKED')
  const file = readVaultFile()
  if (!file) throw new Error('vault file missing')
  const sealed = sealWithDek(dek, secrets)
  writeVaultFile({ ...file, ...sealed })
}

function checkRateLimit(): string | null {
  const now = Date.now()
  if (now < nextAttemptAt) {
    const wait = Math.ceil((nextAttemptAt - now) / 1000)
    return `Too many attempts. Try again in ${wait} seconds.`
  }
  return null
}

function recordFailure(): void {
  failCount += 1
  const delay = Math.min(RATE_LIMIT_MAX_MS, RATE_LIMIT_BASE_MS * 2 ** Math.min(failCount - 1, 5))
  nextAttemptAt = Date.now() + delay
}

function recordSuccess(): void {
  failCount = 0
  nextAttemptAt = 0
}

function setUnlocked(currentDek: Buffer, map: SecretMap): void {
  dek = currentDek
  secrets = { ...map }
  unlocked = true
  recordSuccess()
}

export function isUnlocked(): boolean {
  return unlocked
}

export function hasVaultFile(): boolean {
  return readVaultFile() != null
}

export function needsMigration(): boolean {
  return !hasVaultFile() && fs.existsSync(secretsDatPath())
}

export function status(): VaultStatus {
  const file = readVaultFile()
  const methods: UnlockMethod[] = []
  if (file) {
    methods.push('passphrase')
    if (file.wraps.se) methods.push('se')
  }
  return {
    locked: file != null && !unlocked,
    hasVault: file != null,
    methods,
    biometricsAvailable: biometric.biometricsAvailable(),
    needsMigration: needsMigration(),
  }
}

export function enroll(options: {
  passphrase: string
  enableBiometrics: boolean
  initialSecrets?: SecretMap
}): VaultResult {
  if (!options.passphrase || options.passphrase.length < 8) {
    return { ok: false, error: 'Use at least 8 characters for your device password.' }
  }

  const map: SecretMap = {}
  if (options.initialSecrets) {
    for (const [k, v] of Object.entries(options.initialSecrets)) {
      if (ALLOWED.has(k) && typeof v === 'string') map[k] = v
    }
  }

  const currentDek = randomDek()
  const kdf = defaultKdf()
  const passphraseBlob = wrapDekWithPassphrase(options.passphrase, currentDek, kdf)
  const wraps: VaultFile['wraps'] = { passphrase: { blob: passphraseBlob } }

  if (options.enableBiometrics && biometric.biometricsAvailable()) {
    wraps.se = biometric.createSeWrap(currentDek)
  }

  const sealed = sealWithDek(currentDek, map)
  writeVaultFile({
    version: 2,
    kdf,
    wraps,
    ...sealed,
  })

  const unlockMethods: UnlockMethod[] = ['passphrase']
  if (wraps.se) unlockMethods.push('se')
  updateBootConfig({ hasVault: true, unlockMethods })

  setUnlocked(currentDek, map)
  return { ok: true }
}

export async function unlockWithPassphrase(passphrase: string): Promise<VaultResult> {
  const limited = checkRateLimit()
  if (limited) return { ok: false, error: limited }

  const file = readVaultFile()
  if (!file) return { ok: false, error: 'No protected wallet was found on this computer.' }

  try {
    const currentDek = unwrapDekWithPassphrase(passphrase, file.wraps.passphrase.blob, file.kdf)
    const map = openWithDek(currentDek, file)
    setUnlocked(currentDek, map)
    return { ok: true }
  } catch {
    recordFailure()
    return { ok: false, error: 'Incorrect device password. Try again.' }
  }
}

export async function unlockWithBiometrics(): Promise<VaultResult> {
  const limited = checkRateLimit()
  if (limited) return { ok: false, error: limited }

  const file = readVaultFile()
  if (!file) return { ok: false, error: 'No protected wallet was found on this computer.' }
  if (!file.wraps.se) return { ok: false, error: "Biometric unlock isn't set up. Use your device password." }

  const ok = await biometric.promptBiometrics('unlock your wallet')
  if (!ok) {
    recordFailure()
    return { ok: false, error: "Biometric unlock was cancelled or didn't match. Try again, or use your device password." }
  }

  const currentDek = biometric.unwrapSeWrap(file.wraps.se)
  if (!currentDek) {
    recordFailure()
    return { ok: false, error: "Biometric unlock isn't available right now. Use your device password." }
  }

  try {
    const map = openWithDek(currentDek, file)
    setUnlocked(currentDek, map)
    return { ok: true }
  } catch {
    recordFailure()
    return { ok: false, error: "Biometric unlock couldn't open your wallet. Use your device password." }
  }
}

/**
 * Re-authentication before showing secrets (the recovery phrase, backup shares, removing the
 * wallet): proves the person knows this computer's password without changing the vault. The
 * in-memory DEK, secrets and unlocked flag are left exactly as they were; only the shared
 * rate limit counts a wrong password, the same as on the lock screen.
 */
export async function verifyPassphrase(passphrase: string): Promise<VaultResult> {
  const limited = checkRateLimit()
  if (limited) return { ok: false, error: limited }

  const file = readVaultFile()
  if (!file) return { ok: false, error: 'No protected wallet was found on this computer.' }

  try {
    const candidate = unwrapDekWithPassphrase(passphrase || '', file.wraps.passphrase.blob, file.kdf)
    try {
      // The DEK must still open this vault (AES-GCM authenticates it).
      openWithDek(candidate, file)
    } finally {
      candidate.fill(0)
    }
    recordSuccess()
    return { ok: true }
  } catch {
    recordFailure()
    return { ok: false, error: 'Incorrect device password. Try again.' }
  }
}

/**
 * Re-authentication with Touch ID: the biometric prompt, then a check that the biometric wrap
 * still opens this vault. Changes no vault state.
 */
export async function verifyBiometrics(reason = 'confirm it’s you'): Promise<VaultResult> {
  const limited = checkRateLimit()
  if (limited) return { ok: false, error: limited }

  const file = readVaultFile()
  if (!file) return { ok: false, error: 'No protected wallet was found on this computer.' }
  if (!file.wraps.se) return { ok: false, error: "Biometric unlock isn't set up. Use your device password." }

  // Failures count toward the same rate limit as the lock screen's (unlockWithBiometrics).
  const ok = await biometric.promptBiometrics(reason)
  if (!ok) {
    recordFailure()
    return { ok: false, error: "Biometrics were cancelled or didn't match. Use your device password." }
  }

  const candidate = biometric.unwrapSeWrap(file.wraps.se)
  if (!candidate) {
    recordFailure()
    return { ok: false, error: "Biometrics aren't available right now. Use your device password." }
  }
  try {
    openWithDek(candidate, file)
    recordSuccess()
    return { ok: true }
  } catch {
    recordFailure()
    return { ok: false, error: "Biometrics couldn't confirm it's you. Use your device password." }
  } finally {
    candidate.fill(0)
  }
}

/**
 * Turn on Touch ID after setup (Settings). Needs the vault open and this computer's password
 * once; then the biometric prompt, so the person shows the finger works before it's saved.
 * Writes a fresh biometric wrap of the same DEK (the passphrase wrap and the secrets are
 * untouched) and adds 'se' to the boot config's unlock methods.
 */
export async function enableBiometrics(passphrase: string): Promise<VaultResult> {
  if (!unlocked || !dek) return { ok: false, error: 'Unlock your wallet first.' }
  if (!biometric.biometricsAvailable()) return { ok: false, error: "This computer can't use biometrics." }

  const verified = await verifyPassphrase(passphrase)
  if (!verified.ok) return verified

  const file = readVaultFile()
  if (!file) return { ok: false, error: 'No protected wallet was found on this computer.' }

  const prompted = await biometric.promptBiometrics('turn on Touch ID for BSV Browser')
  if (!prompted) return { ok: false, error: "Biometrics were cancelled or didn't match. Try again." }

  const se = biometric.createSeWrap(dek)
  writeVaultFile({ ...file, wraps: { ...file.wraps, se } })
  updateBootConfig({ unlockMethods: ['passphrase', 'se'] })
  return { ok: true }
}

/** Turn Touch ID off: drop the biometric wrap and its key. The password keeps working. */
export function disableBiometrics(): VaultResult {
  if (!unlocked) return { ok: false, error: 'Unlock your wallet first.' }
  const file = readVaultFile()
  if (!file) return { ok: false, error: 'No protected wallet was found on this computer.' }
  const { se: _se, ...rest } = file.wraps
  writeVaultFile({ ...file, wraps: rest })
  biometric.deleteBioKey()
  updateBootConfig({ unlockMethods: ['passphrase'] })
  return { ok: true }
}

export function lock(): void {
  if (dek) dek.fill(0)
  dek = null
  secrets = {}
  unlocked = false
}

/**
 * End a wallet session without destroying vault enrollment.
 * Clears secret payload (snap/keys) and locks the DEK in memory so the next
 * launch (or same-session re-entry) requires biometrics/passphrase unlock —
 * not a brand-new "Create vault" enroll.
 */
export function endSession(): void {
  if (unlocked && dek) {
    secrets = {}
    try {
      persistUnlocked()
    } catch (err) {
      console.error('[vault] endSession re-seal failed:', err)
    }
  }
  lock()
}

export function getSecret(name: string): string | null {
  assertAllowed(name)
  if (!unlocked) return null
  return secrets[name] ?? null
}

export function getAll(): Record<string, string> {
  if (!unlocked) return {}
  const out: Record<string, string> = {}
  for (const name of ALLOWED) {
    if (secrets[name] != null) out[name] = secrets[name]
  }
  return out
}

export function setSecret(name: string, value: string): void {
  assertAllowed(name)
  if (!unlocked || !dek) throw new Error('VAULT_LOCKED')
  secrets[name] = value
  persistUnlocked()
}

export function deleteSecret(name: string): void {
  assertAllowed(name)
  if (!unlocked || !dek) throw new Error('VAULT_LOCKED')
  delete secrets[name]
  persistUnlocked()
}

/** Wipe vault file, bio key, boot vault flags, and memory. */
export function destroyVault(): void {
  lock()
  try {
    fs.unlinkSync(vaultPath())
  } catch {
    // ignore
  }
  biometric.deleteBioKey()
  const boot = getBootConfig()
  if (boot) {
    updateBootConfig({ hasVault: false, unlockMethods: [] })
  } else {
    clearBootConfig()
  }
}

/**
 * Migrate v1 secrets.dat into a new vault. Caller supplies passphrase and
 * already-decrypted secret map from secretStore.getAll().
 */
export function migrateFromSecretMap(
  map: SecretMap,
  options: { passphrase: string; enableBiometrics: boolean }
): VaultResult {
  const result = enroll({
    passphrase: options.passphrase,
    enableBiometrics: options.enableBiometrics,
    initialSecrets: map,
  })
  if (!result.ok) return result
  try {
    fs.unlinkSync(secretsDatPath())
  } catch {
    // ignore
  }
  return result
}

/** Test helper: reset module state between tests. */
export function _resetForTests(): void {
  lock()
  failCount = 0
  nextAttemptAt = 0
}

export function getBootConfigPublic(): BootConfig | null {
  return getBootConfig()
}

export function setBootConfigPublic(config: BootConfig): void {
  updateBootConfig(config)
}
