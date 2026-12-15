/**
 * When the lock screen (VaultGate.tsx) opens the biometric prompt by itself, like 1Password:
 *
 * - Cold start (the app opened, or the window first shown from the tray): once the window is
 *   on screen and focused.
 * - Locked by the idle timer or because the computer slept or locked: not straight away (nobody
 *   is there), but when the person comes back: the window gains focus, the screen is unlocked or
 *   the computer wakes, or the pointer moves over the window.
 * - Locked by the person (the Lock button, Cmd/Ctrl+L, the palette, logging out): never; they
 *   are right here and chose to lock.
 *
 * Only while the vault is locked and Touch ID / Windows Hello is enrolled, and at most once per
 * time the lock screen appears: a cancel or a failure leaves the button for the person to press.
 *
 * Locking reloads the window, so why it locked is handed to the next page in sessionStorage.
 */

/** Why the vault locked: the person, the idle timer, or the computer sleeping or locking. */
export type LockReason = 'user' | 'idle' | 'system'

/** sessionStorage: the reason for the lock that is about to reload the window. Read once. */
export const LOCK_REASON_KEY = 'vaultLockReason'

/** A lock request for idle or system counts for a lock that lands within this long of it. */
export const LOCK_REQUEST_WINDOW_MS = 15_000

export interface LockRequest { reason: LockReason; at: number }

/**
 * Which reason the vault lock that just happened had. Only the idle timer and the system lock
 * ask with a reason; every other lock (the menu button, the palette, Cmd/Ctrl+L, logout) is
 * the person's own.
 */
export function lockReasonFor(lastRequest: LockRequest | null | undefined, now: number, windowMs = LOCK_REQUEST_WINDOW_MS): LockReason {
  if (!lastRequest || lastRequest.reason === 'user') return 'user'
  const age = now - lastRequest.at
  return age >= 0 && age <= windowMs ? lastRequest.reason : 'user'
}

const isReason = (value: unknown): value is LockReason => value === 'user' || value === 'idle' || value === 'system'

const session = (): Storage | undefined => {
  try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage } catch { return undefined }
}

export function rememberLockReason(reason: LockReason, storage: Pick<Storage, 'setItem'> | undefined = session()): void {
  try { storage?.setItem(LOCK_REASON_KEY, reason) } catch { /* treated as a cold start */ }
}

/** The reason handed over by the page that locked, used up once read; null for a cold start. */
export function takeLockReason(storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined = session()): LockReason | null {
  try {
    const value = storage?.getItem(LOCK_REASON_KEY)
    storage?.removeItem(LOCK_REASON_KEY)
    return isReason(value) ? value : null
  } catch { return null }
}

export interface AutoPromptState {
  /** The unlock screen is showing and the vault reports locked. */
  locked: boolean
  /** Touch ID / Windows Hello is set up for this vault (status.methods includes 'se'). */
  biometricsEnrolled: boolean
  /** The prompt already opened by itself for this lock screen (or a cancel or failure followed). */
  alreadyPrompted: boolean
  /** An unlock is already under way. */
  busy: boolean
  /** Why it locked: null for a cold start. */
  reason: LockReason | null
  /** The window is shown and focused right now. */
  windowActive: boolean
  /** The person came back since the lock screen appeared (focus, wake, screen unlock, pointer). */
  returned: boolean
}

/** Whether to open the biometric prompt by itself now. */
export function shouldAutoPromptBiometrics(state: AutoPromptState): boolean {
  if (!state.locked || !state.biometricsEnrolled || state.alreadyPrompted || state.busy) return false
  if (state.reason === 'user') return false
  if (state.reason === null) return state.windowActive
  return state.returned && state.windowActive
}
