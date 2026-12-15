/**
 * Asking again before secrets (after 1Password's and Bitwarden's "re-prompt master password"):
 * showing the recovery phrase or private key, creating backup shares, printing the emergency
 * kit and removing the wallet first ask for this computer's password, or Touch ID when it's on.
 *
 * Once confirmed, the app doesn't ask again for five minutes. That moment lives only in memory
 * (never stored), and locking the wallet forgets it (LOCK_WALLET_EVENT and the vault's own
 * 'vault-locked'), so the next person at an unlocked-then-locked computer is asked again.
 *
 * Without a device password on this computer (no vault yet: the wallet runs until its first
 * secret is saved, which asks for one), there is nothing to check, so nothing is asked. The
 * wallet's own password (older account wallets) has no check-only call, so it isn't used here.
 *
 * Pure apart from the default clock, so the timing is tested directly (test/reauth.test.ts).
 */
import { LOCK_WALLET_EVENT } from '../components/shell/autoLock'
import { rateLimitSeconds } from '../utils/lockScreen'

/** How long a confirmation lasts. */
export const REAUTH_WINDOW_MS = 5 * 60_000

/** Whether a confirmation at `confirmedAt` still covers `now` (a clock set back doesn't count). */
export function isReauthFresh(confirmedAt: number | null, now: number, windowMs = REAUTH_WINDOW_MS): boolean {
  if (confirmedAt === null || !Number.isFinite(confirmedAt)) return false
  const age = now - confirmedAt
  return age >= 0 && age < windowMs
}

export interface ReauthMemory {
  /** the person just confirmed it's them */
  confirm(): void
  /** within five minutes of the last confirmation */
  isFresh(): boolean
  /** forget it (on lock) */
  clear(): void
}

export function createReauthMemory(now: () => number = Date.now, windowMs = REAUTH_WINDOW_MS): ReauthMemory {
  let confirmedAt: number | null = null
  return {
    confirm: () => { confirmedAt = now() },
    isFresh: () => isReauthFresh(confirmedAt, now(), windowMs),
    clear: () => { confirmedAt = null },
  }
}

/** The app's one memory of the last confirmation. */
export const reauthMemory = createReauthMemory()

/** The events that mean the wallet locked (the menu's request, and the vault confirming it). */
export const REAUTH_CLEAR_EVENTS = [LOCK_WALLET_EVENT, 'vault-locked'] as const

/** Forgets the confirmation whenever the wallet locks. Returns the unsubscribe. */
export function clearReauthOnLock(target: Pick<Window, 'addEventListener' | 'removeEventListener'>, memory: ReauthMemory = reauthMemory): () => void {
  const clear = () => memory.clear()
  for (const name of REAUTH_CLEAR_EVENTS) target.addEventListener(name, clear)
  return () => { for (const name of REAUTH_CLEAR_EVENTS) target.removeEventListener(name, clear) }
}

// Installed once, as soon as anything asks (the app has one window).
let installed = false
export function ensureReauthClearing(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  clearReauthOnLock(window)
}

/** What the vault says about this computer (window.electronAPI.vault.status()). */
export interface ReauthVaultStatus {
  hasVault: boolean
  methods: ReadonlyArray<'se' | 'passphrase'>
  biometricsAvailable: boolean
}

export interface ReauthPlan {
  /** false: no device password here, so go straight on */
  ask: boolean
  /** offer Touch ID / Windows Hello first */
  biometrics: boolean
}

/** How to ask: the device password, with biometrics first when they're on. Unknown → don't ask. */
export function reauthPlan(status: ReauthVaultStatus | null | undefined): ReauthPlan {
  if (!status?.hasVault) return { ask: false, biometrics: false }
  return { ask: true, biometrics: !!status.biometricsAvailable && !!status.methods?.includes('se') }
}

/**
 * Plain words for what the vault answered: the rate limit with its wait, a wrong password, or a
 * biometric prompt that didn't go through. The vault speaks English; these are translation keys.
 */
export function reauthErrorKey(error: string | null | undefined, via: 'password' | 'biometrics'): { key: string; seconds?: number } {
  const wait = rateLimitSeconds(error)
  if (wait !== null) return { key: 'vault_gate_rate_limited', seconds: wait }
  if (via === 'biometrics') return { key: 'reauth_bio_failed' }
  return { key: /incorrect/i.test(error || '') ? 'vault_gate_wrong_password' : 'reauth_failed' }
}

/** Words for turning Touch ID on that didn't work: the wait, a wrong password, or try again. */
export function biometricsOnErrorKey(error: string | null | undefined): { key: string; seconds?: number } {
  const wait = rateLimitSeconds(error)
  if (wait !== null) return { key: 'vault_gate_rate_limited', seconds: wait }
  if (/incorrect/i.test(error || '')) return { key: 'vault_gate_wrong_password' }
  return { key: 'reauth_bio_on_failed' }
}
