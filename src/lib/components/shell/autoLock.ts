/**
 * Locking the wallet from the shell: the event the menu's lock listens for, the lock that follows
 * the computer's own screen lock (useSystemLock.ts) and the profile name the lock screen shows.
 *
 * The wallet has no lock timer or lock setting of its own: it locks when the person locks it, or
 * when the operating system locks the screen or sleeps.
 *
 * Pure apart from the defaults (setTimeout, localStorage), so it is tested with fake timers and an
 * in-memory storage.
 */

/**
 * Asks the wallet menu (navigation/Menu.tsx), which owns the lock, to lock the wallet: from
 * Cmd/Ctrl+L, File → Lock wallet, or the computer's screen lock. `detail.auto` for the screen
 * lock: a lock that has to wait (an app request or payment holds the wallet) then fails quietly and
 * is tried again later, instead of showing an error nobody asked for.
 */
export const LOCK_WALLET_EVENT = 'lock-wallet'
export interface LockWalletDetail {
  auto?: boolean
  /**
   * Why it locks, for the lock screen (biometricAutoPrompt.ts): 'system' when the computer slept
   * or locked its screen. Missing: the person locked. After a system lock the lock screen opens
   * Touch ID by itself when the person comes back.
   */
  reason?: 'system'
}

/**
 * A system lock asked for while the wallet was busy: ask again this often. There is no cap on
 * the attempts: they go on until the lock works (it reloads the window), or until the computer
 * wakes or its screen is unlocked again (`resumed`), when the person is back.
 */
export const SYSTEM_LOCK_RETRY_MS = 3_000
export const SYSTEM_LOCK_MAX_ATTEMPTS = Number.POSITIVE_INFINITY

export interface SystemLock {
  /** The computer is going to sleep or its screen locked. */
  locked: () => void
  /** The computer woke or its screen was unlocked: no more attempts until the next `locked`. */
  resumed: () => void
  stop: () => void
}

/**
 * Locks the wallet when the computer sleeps or locks its screen. A successful lock reloads the
 * window, so this keeps asking while the window is still here (the wallet was busy sending a
 * payment or answering an app) until the person is back (`resumed`). It doesn't wait for open
 * sheets: the person has left the computer.
 */
export function createSystemLock(options: {
  lock: () => void
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  retryMs?: number
  maxAttempts?: number
}): SystemLock {
  const {
    lock,
    setTimer = (callback, ms) => setTimeout(callback, ms),
    clearTimer = handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    retryMs = SYSTEM_LOCK_RETRY_MS,
    maxAttempts = SYSTEM_LOCK_MAX_ATTEMPTS,
  } = options
  let handle: unknown = null
  let attempts = 0
  let stopped = false
  const attempt = () => {
    handle = null
    if (stopped) return
    attempts++
    lock()
    if (attempts < maxAttempts) handle = setTimer(attempt, retryMs)
  }
  return {
    locked() {
      if (stopped) return
      if (handle !== null) clearTimer(handle)
      attempts = 0
      attempt()
    },
    resumed() {
      if (handle !== null) clearTimer(handle)
      handle = null
    },
    stop() {
      stopped = true
      if (handle !== null) clearTimer(handle)
      handle = null
    },
  }
}

/** localStorage: the open profile's display name, for the lock screen. Never a key. */
export const LOCK_SCREEN_PROFILE_NAME_KEY = 'lockScreenProfileName'

type ReadStorage = Pick<Storage, 'getItem'>
type WriteStorage = Pick<Storage, 'setItem' | 'removeItem'>

const browserStorage = (): Storage | undefined => {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined }
}

/** Saves the open profile's name for the lock screen: trimmed, at most 60 characters; nothing for no name. */
export function rememberLockScreenProfileName(name: string | null | undefined, storage: Pick<Storage, 'setItem'> | undefined = browserStorage()): void {
  const value = typeof name === 'string' ? name.trim().slice(0, 60) : ''
  if (!value) return
  try { storage?.setItem(LOCK_SCREEN_PROFILE_NAME_KEY, value) } catch { /* the lock screen falls back to its default */ }
}

/**
 * localStorage: the wallet has more than one profile ('1'), so the lock screen can offer to open a
 * different one. Only that fact is kept outside the vault: never the profiles' names or keys.
 */
export const LOCK_SCREEN_HAS_PROFILES_KEY = 'lockScreenHasProfiles'

export function rememberLockScreenHasProfiles(has: boolean, storage: WriteStorage | undefined = browserStorage()): void {
  try { if (has) storage?.setItem(LOCK_SCREEN_HAS_PROFILES_KEY, '1'); else storage?.removeItem(LOCK_SCREEN_HAS_PROFILES_KEY) } catch { /* the lock screen just won't offer it */ }
}

export function readLockScreenHasProfiles(storage: ReadStorage | undefined = browserStorage()): boolean {
  try { return storage?.getItem(LOCK_SCREEN_HAS_PROFILES_KEY) === '1' } catch { return false }
}

/** sessionStorage: "Open a different profile" was chosen on the lock screen; the Profiles sheet opens once unlocked. */
export const PROFILES_AFTER_UNLOCK_KEY = 'openProfilesAfterUnlock'
const session = (): Storage | undefined => { try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage } catch { return undefined } }

export function askProfilesAfterUnlock(on: boolean, storage: WriteStorage | undefined = session()): void {
  try { if (on) storage?.setItem(PROFILES_AFTER_UNLOCK_KEY, '1'); else storage?.removeItem(PROFILES_AFTER_UNLOCK_KEY) } catch { /* fine */ }
}

/** Whether the Profiles sheet was asked for; asking is used up once read. */
export function takeProfilesAfterUnlock(storage: (ReadStorage & Pick<Storage, 'removeItem'>) | undefined = session()): boolean {
  try { const asked = storage?.getItem(PROFILES_AFTER_UNLOCK_KEY) === '1'; storage?.removeItem(PROFILES_AFTER_UNLOCK_KEY); return asked } catch { return false }
}

/**
 * Whether an app command from the main process runs even over an open sheet or dialog: only a
 * lock asked for from outside the window (the tray, the Dock or a Windows taskbar task).
 */
export function shouldRunOverOverlay(command: string, fromTray: unknown): boolean {
  return command === 'lock' && fromTray === true
}
