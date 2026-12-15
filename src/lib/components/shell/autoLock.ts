/**
 * Locking the wallet from the shell: the event the menu's lock listens for, the "Lock
 * automatically" preference, the idle scheduler behind it (useAutoLock.ts) and the profile
 * name the lock screen shows.
 *
 * Pure apart from the defaults (Date.now, setTimeout, localStorage), so it is tested with fake
 * timers and an in-memory storage.
 */
import { effectiveAutoLockMinutes, readProfileOverrides } from '../../utils/profileSettings'

/**
 * Asks the wallet menu (navigation/Menu.tsx), which owns the lock, to lock the wallet: from
 * Cmd/Ctrl+L, File → Lock wallet, or the idle timer. `detail.auto` for the idle timer: a lock
 * that has to wait (an app request or payment holds the wallet) then fails quietly and is tried
 * again later, instead of showing an error nobody asked for.
 */
export const LOCK_WALLET_EVENT = 'lock-wallet'
export interface LockWalletDetail {
  auto?: boolean
  /**
   * Why it locks, for the lock screen (biometricAutoPrompt.ts): 'system' when the computer slept
   * or locked. Missing: 'idle' with `auto` (the idle timer), else the person locked. After idle and
   * system locks the lock screen opens Touch ID by itself when the person comes back.
   */
  reason?: 'idle' | 'system'
}

/** localStorage: minutes of inactivity before the wallet locks itself; 0 or missing = never. */
export const AUTO_LOCK_KEY = 'autoLockMinutes'
/** Never, 5, 15 and 30 minutes, 1 hour: the Settings choices, in order. */
export const AUTO_LOCK_OPTIONS = [0, 5, 15, 30, 60] as const
/** The label key for each choice. */
export const AUTO_LOCK_LABEL_KEYS: Record<number, string> = {
  0: 'auto_lock_never',
  5: 'auto_lock_5_min',
  15: 'auto_lock_15_min',
  30: 'auto_lock_30_min',
  60: 'auto_lock_1_hour',
}
/** Settings dispatches this when the preference changes, so the running timer picks it up. */
export const AUTO_LOCK_CHANGED_EVENT = 'auto-lock-changed'

/**
 * localStorage: "Lock when the computer sleeps or locks". On by default, so only "off" is saved
 * ('0'). Kept when the wallet is removed, like the auto-lock minutes (a preference of this computer).
 */
export const LOCK_ON_SLEEP_KEY = 'lockOnSystemSleep'
/** Dispatched when the preference changes, so the running listener picks it up. */
export const LOCK_ON_SLEEP_CHANGED_EVENT = 'lock-on-sleep-changed'

export function readLockOnSleep(storage: ReadStorage | undefined = browserStorage()): boolean {
  try { return storage?.getItem(LOCK_ON_SLEEP_KEY) !== '0' } catch { return true }
}

export function writeLockOnSleep(on: boolean, storage: WriteStorage | undefined = browserStorage(), target: Pick<EventTarget, 'dispatchEvent'> | undefined = typeof window === 'undefined' ? undefined : window): void {
  try {
    if (on) storage?.removeItem(LOCK_ON_SLEEP_KEY)
    else storage?.setItem(LOCK_ON_SLEEP_KEY, '0')
  } catch { /* storage unavailable: the choice lasts until the app reloads */ }
  target?.dispatchEvent(new Event(LOCK_ON_SLEEP_CHANGED_EVENT))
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
 * Locks the wallet when the computer sleeps or locks, if the preference is on. A successful lock
 * reloads the window, so this keeps asking while the window is still here (the wallet was busy
 * sending a payment or answering an app) until the person is back (`resumed`). Unlike the idle timer it doesn't
 * wait for open sheets: the person has left the computer.
 */
export function createSystemLock(options: {
  enabled: () => boolean
  lock: () => void
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  retryMs?: number
  maxAttempts?: number
}): SystemLock {
  const {
    enabled, lock,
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
    if (stopped || !enabled()) return
    attempts++
    lock()
    if (attempts < maxAttempts) handle = setTimer(attempt, retryMs)
  }
  return {
    locked() {
      if (stopped || !enabled()) return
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

/** The saved choice, or 0 (never) for anything missing or not one of the options. */
export function readAutoLockMinutes(storage: ReadStorage | undefined = browserStorage()): number {
  try {
    const value = Number(storage?.getItem(AUTO_LOCK_KEY))
    return (AUTO_LOCK_OPTIONS as readonly number[]).includes(value) ? value : 0
  } catch { return 0 }
}

/**
 * The idle time for this profile: its own ("Use for this profile only" in Wallet settings,
 * utils/profileSettings.ts) when it has one of the offered choices, else the app-wide one.
 */
export function readEffectiveAutoLockMinutes(identityKey: string | null | undefined, storage: ReadStorage | undefined = browserStorage()): number {
  const appWide = readAutoLockMinutes(storage)
  if (!identityKey) return appWide
  const own = effectiveAutoLockMinutes(appWide, readProfileOverrides(identityKey, storage))
  return (AUTO_LOCK_OPTIONS as readonly number[]).includes(own) ? own : appWide
}

/** Saves the choice (never = no entry) and tells the running timer. */
export function writeAutoLockMinutes(minutes: number, storage: WriteStorage | undefined = browserStorage(), target: Pick<EventTarget, 'dispatchEvent'> | undefined = typeof window === 'undefined' ? undefined : window): void {
  const value = (AUTO_LOCK_OPTIONS as readonly number[]).includes(minutes) ? minutes : 0
  try {
    if (value) storage?.setItem(AUTO_LOCK_KEY, String(value))
    else storage?.removeItem(AUTO_LOCK_KEY)
  } catch { /* storage full or unavailable: the choice lasts until the app reloads */ }
  target?.dispatchEvent(new Event(AUTO_LOCK_CHANGED_EVENT))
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

/** Resets from activity count at most this often. */
export const ACTIVITY_THROTTLE_MS = 5_000
/** Idle long enough but a sheet or dialog is open: look again this soon. */
export const BLOCKED_RETRY_MS = 5_000
/** A lock was asked for and the app is still here (the wallet was busy): ask again after this. */
export const ATTEMPT_RETRY_MS = 30_000

export interface IdleLockOptions {
  limitMs: number
  /** A permission or payment sheet, or any dialog, is open: don't lock yet. */
  isBlocked: () => boolean
  lock: () => void
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  throttleMs?: number
  blockedRetryMs?: number
  attemptRetryMs?: number
}

export interface IdleLock {
  /** Someone used the app. Locks instead if the limit has already passed (after sleep, say). */
  activity: () => void
  stop: () => void
  /** When it will lock if nothing else happens (ms; for the tray's "Locks in 12 min"); null once stopped. */
  lockAt: () => number | null
}

/**
 * Locks after `limitMs` without activity. One timer at a time, and activity doesn't touch it:
 * when it fires it checks the time since the last activity and waits out the rest, so key presses
 * and scrolling cost a clock read. Activity after the limit (waking from sleep, timers held back
 * in the background) locks rather than resetting, so returning to the app can't skip the lock.
 */
export function createIdleLock(options: IdleLockOptions): IdleLock {
  const {
    limitMs, isBlocked, lock,
    now = Date.now,
    setTimer = (callback, ms) => setTimeout(callback, ms),
    clearTimer = handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    throttleMs = ACTIVITY_THROTTLE_MS,
    blockedRetryMs = BLOCKED_RETRY_MS,
    attemptRetryMs = ATTEMPT_RETRY_MS,
  } = options
  let last = now()
  let lastAttempt = -Infinity
  let handle: unknown = null
  let stopped = false

  const schedule = (ms: number) => {
    if (handle !== null) clearTimer(handle)
    handle = stopped ? null : setTimer(fire, Math.max(0, ms))
  }

  /** Locks if it's time and nothing is in the way. Returns whether it asked to lock. */
  function check(): boolean {
    if (stopped) return false
    const time = now()
    const idle = time - last
    if (idle < limitMs) { schedule(limitMs - idle); return false }
    if (isBlocked()) { schedule(blockedRetryMs); return false }
    const sinceAttempt = time - lastAttempt
    if (sinceAttempt < attemptRetryMs) { schedule(attemptRetryMs - sinceAttempt); return false }
    lastAttempt = time
    schedule(attemptRetryMs)
    lock()
    return true
  }
  function fire() {
    handle = null
    check()
  }

  schedule(limitMs)
  return {
    activity() {
      if (stopped) return
      const time = now()
      if (time - last >= limitMs && check()) return
      // Not locking (a dialog is open, or a lock is already waiting): the person is here.
      if (time - last >= throttleMs) last = time
    },
    stop() {
      stopped = true
      if (handle !== null) clearTimer(handle)
      handle = null
    },
    lockAt() {
      return stopped ? null : last + limitMs
    },
  }
}

/**
 * Whether an app command from the main process runs even over an open sheet or dialog: only a
 * lock asked for from outside the window (the tray, the Dock or a Windows taskbar task).
 */
export function shouldRunOverOverlay(command: string, fromTray: unknown): boolean {
  return command === 'lock' && fromTray === true
}

/**
 * Whether the idle lock waits for now: while a request is waiting or a sheet is open, but only
 * while the window can be seen. A window hidden in the tray (or minimised) has nobody to finish
 * that sheet, so the idle lock goes ahead.
 */
export function idleLockWaits(state: { hidden: boolean; pending: boolean; overlay: boolean }): boolean {
  return !state.hidden && (state.pending || state.overlay)
}
