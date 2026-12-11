/**
 * Per-profile settings: a profile can lock after a different idle time, or have notifications on
 * or off, than the rest of the app ("Use for this profile only" in Wallet settings). Nothing set
 * means the profile follows the app-wide choice, which is the default.
 *
 * Kept on this computer in localStorage, keyed by the profile's identity key (public, like the
 * profile colours). Readers: readEffectiveAutoLockMinutes (shell/autoLock.ts, used by the idle
 * timer) and readNotificationsEnabled (utils/notificationSettings.ts, used by system notifications).
 * The open profile is registered with setActiveSettingsProfile by the wallet menu, so readers that
 * don't know the profile (notifications) still pick its override.
 */

export const PROFILE_SETTINGS_KEY = 'bsv-desktop-profile-settings-v1'
/** Dispatched on window when an override changes (or the open profile does), so readers follow. */
export const PROFILE_SETTINGS_CHANGED_EVENT = 'profile-settings-changed'

export interface ProfileOverrides {
  /** Minutes without activity before this profile locks; 0 = never. Missing: the app-wide choice. */
  autoLockMinutes?: number
  /** Notifications on or off for this profile. Missing: the app-wide choice. */
  notifications?: boolean
}

/** A change: a value sets the override, null removes it (back to the app-wide choice). */
export interface ProfileOverridesPatch {
  autoLockMinutes?: number | null
  notifications?: boolean | null
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>
type Target = Pick<EventTarget, 'dispatchEvent'>

const IDENTITY_KEY = /^0[23][0-9a-f]{64}$/
/** A day: longer than any choice offered, a bound against nonsense. */
const MAX_MINUTES = 24 * 60
const MAX_PROFILES = 200

const browserStorage = (): StorageLike | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}
const browserWindow = (): Target | undefined =>
  typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' ? window : undefined

const validMinutes = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_MINUTES

function cleanOverrides(raw: unknown): ProfileOverrides {
  const r = raw as Partial<ProfileOverrides> | null | undefined
  if (!r || typeof r !== 'object') return {}
  return {
    ...(validMinutes(r.autoLockMinutes) ? { autoLockMinutes: r.autoLockMinutes } : {}),
    ...(typeof r.notifications === 'boolean' ? { notifications: r.notifications } : {}),
  }
}

/** Tolerant parse of the stored map: unknown keys, bad values and empty entries drop out. */
export function parseProfileSettings(raw: unknown): Record<string, ProfileOverrides> {
  const out: Record<string, ProfileOverrides> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!IDENTITY_KEY.test(key)) continue
    const clean = cleanOverrides(value)
    if (Object.keys(clean).length > 0) out[key] = clean
    if (Object.keys(out).length >= MAX_PROFILES) break
  }
  return out
}

function readAll(store: Pick<Storage, 'getItem'> | null | undefined): Record<string, ProfileOverrides> {
  try {
    const raw = store?.getItem(PROFILE_SETTINGS_KEY)
    return raw ? parseProfileSettings(JSON.parse(raw)) : {}
  } catch { return {} }
}

function writeAll(all: Record<string, ProfileOverrides>, store: StorageLike | null): void {
  try {
    if (Object.keys(all).length === 0) {
      if (store?.removeItem) store.removeItem(PROFILE_SETTINGS_KEY)
      else store?.setItem(PROFILE_SETTINGS_KEY, '{}')
    } else store?.setItem(PROFILE_SETTINGS_KEY, JSON.stringify(all))
  } catch { /* blocked storage: the choice lasts until the app reloads */ }
}

/** This profile's own settings (empty: it follows the app everywhere). */
export function readProfileOverrides(identityKey: string | null | undefined, store: Pick<Storage, 'getItem'> | null | undefined = browserStorage()): ProfileOverrides {
  if (!identityKey || !IDENTITY_KEY.test(identityKey)) return {}
  return { ...readAll(store)[identityKey] }
}

/** Sets or clears this profile's own settings, and tells the readers. */
export function writeProfileOverrides(identityKey: string, patch: ProfileOverridesPatch, store: StorageLike | null = browserStorage(), target: Target | undefined = browserWindow()): ProfileOverrides {
  if (!IDENTITY_KEY.test(identityKey)) return {}
  const all = readAll(store)
  const next: ProfileOverrides = { ...all[identityKey] }
  if (patch.autoLockMinutes === null) delete next.autoLockMinutes
  else if (patch.autoLockMinutes !== undefined && validMinutes(patch.autoLockMinutes)) next.autoLockMinutes = patch.autoLockMinutes
  if (patch.notifications === null) delete next.notifications
  else if (typeof patch.notifications === 'boolean') next.notifications = patch.notifications
  if (Object.keys(next).length > 0) all[identityKey] = next
  else delete all[identityKey]
  writeAll(all, store)
  target?.dispatchEvent(new Event(PROFILE_SETTINGS_CHANGED_EVENT))
  return next
}

/** Forgets a profile's own settings (the profile was deleted). */
export function forgetProfileOverrides(identityKey: string, store: StorageLike | null = browserStorage(), target: Target | undefined = browserWindow()): void {
  writeProfileOverrides(identityKey, { autoLockMinutes: null, notifications: null }, store, target)
}

/** The profile's own idle time when it has one, else the app-wide one. */
export function effectiveAutoLockMinutes(appWide: number, overrides: ProfileOverrides): number {
  return validMinutes(overrides.autoLockMinutes) ? overrides.autoLockMinutes : appWide
}

/** The profile's own notification choice when it has one, else the app-wide one. */
export function effectiveNotifications(appWide: boolean, overrides: ProfileOverrides): boolean {
  return typeof overrides.notifications === 'boolean' ? overrides.notifications : appWide
}

// ---- The open profile -------------------------------------------------------------------------

let activeProfileKey: string | null = null

/** Registers the open profile (null once none is open), so readers apply its settings. */
export function setActiveSettingsProfile(identityKey: string | null | undefined, target: Target | undefined = browserWindow()): void {
  const next = identityKey && IDENTITY_KEY.test(identityKey) ? identityKey : null
  if (next === activeProfileKey) return
  activeProfileKey = next
  target?.dispatchEvent(new Event(PROFILE_SETTINGS_CHANGED_EVENT))
}

export function activeSettingsProfile(): string | null {
  return activeProfileKey
}
