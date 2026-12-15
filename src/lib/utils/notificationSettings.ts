/**
 * The "Notifications" preference: system notifications (payments received, payment requests,
 * approvals from apps) while BSV Browser isn't in front. On by default. Stored on this device in
 * localStorage like the display preferences, so it applies to every wallet profile on it and
 * works before sign-in. Changes are announced in this window ({@link NOTIFICATIONS_EVENT}) and
 * picked up from other windows through the storage event.
 *
 * A profile can have its own choice ("Use for this profile only", utils/profileSettings.ts):
 * readNotificationsEnabled applies the open profile's choice when it has one; the Settings switch
 * reads and writes the app-wide value (readAppNotificationsEnabled).
 */
import { activeSettingsProfile, effectiveNotifications, readProfileOverrides } from './profileSettings'

export const NOTIFICATIONS_KEY = 'bsv-desktop-notifications-v1'
export const NOTIFICATIONS_EVENT = 'notification-settings-changed'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function storage(): StorageLike | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** The app-wide choice: anything but a stored 'off' is on. */
export function readAppNotificationsEnabled(store: StorageLike | null = storage()): boolean {
  try { return store?.getItem(NOTIFICATIONS_KEY) !== 'off' } catch { return true }
}

/**
 * Whether notifications are on for the open profile: its own choice when it has one (given, or the
 * profile registered with setActiveSettingsProfile), else the app-wide one.
 */
export function readNotificationsEnabled(store: StorageLike | null = storage(), identityKey: string | null = activeSettingsProfile()): boolean {
  const appWide = readAppNotificationsEnabled(store)
  if (!identityKey) return appWide
  return effectiveNotifications(appWide, readProfileOverrides(identityKey, store))
}

export function writeNotificationsEnabled(enabled: boolean, store: StorageLike | null = storage()): void {
  try { store?.setItem(NOTIFICATIONS_KEY, enabled ? 'on' : 'off') } catch { /* blocked storage: the choice lasts for this session only */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<boolean>(NOTIFICATIONS_EVENT, { detail: enabled }))
  }
}

/** Calls `fn` with the new app-wide value whenever it changes (in this window or another). */
export function subscribeNotificationsEnabled(fn: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  const onChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail
    fn(typeof detail === 'boolean' ? detail : readAppNotificationsEnabled())
  }
  const onStorage = (event: StorageEvent) => { if (event.key === NOTIFICATIONS_KEY || event.key === null) fn(readAppNotificationsEnabled()) }
  window.addEventListener(NOTIFICATIONS_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(NOTIFICATIONS_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

// ---- Mute (from the tray menu: for 1 hour, until tomorrow, off) -------------------------------

/** localStorage: notifications are muted until this time (ms since epoch); missing = not muted. */
export const NOTIFICATIONS_MUTED_KEY = 'bsv-desktop-notifications-muted-until-v1'
export const NOTIFICATIONS_MUTED_EVENT = 'notification-mute-changed'
/** "Until tomorrow" ends at this local hour the next day. */
export const MUTE_UNTIL_HOUR = 8

export type MuteChoice = '1h' | 'tomorrow' | 'off'

/** When a mute choice made at `now` ends (0 for off). */
export function muteDeadline(choice: MuteChoice, now: number = Date.now()): number {
  if (choice === '1h') return now + 60 * 60_000
  if (choice === 'tomorrow') {
    const date = new Date(now)
    date.setDate(date.getDate() + 1)
    date.setHours(MUTE_UNTIL_HOUR, 0, 0, 0)
    return date.getTime()
  }
  return 0
}

/** When the mute ends, or 0 when notifications aren't muted (an ended mute reads as 0). */
export function readMutedUntil(store: StorageLike | null = storage(), now: number = Date.now()): number {
  try {
    const until = Number(store?.getItem(NOTIFICATIONS_MUTED_KEY))
    return Number.isFinite(until) && until > now ? until : 0
  } catch { return 0 }
}

export function notificationsMuted(store: StorageLike | null = storage(), now: number = Date.now()): boolean {
  return readMutedUntil(store, now) > 0
}

/** Mutes until `until` (ms), or unmutes for 0. */
export function writeMutedUntil(until: number, store: (StorageLike & Partial<Pick<Storage, 'removeItem'>>) | null = storage()): void {
  try {
    if (until > 0) store?.setItem(NOTIFICATIONS_MUTED_KEY, String(Math.floor(until)))
    else if (store?.removeItem) store.removeItem(NOTIFICATIONS_MUTED_KEY)
    else store?.setItem(NOTIFICATIONS_MUTED_KEY, '0')
  } catch { /* blocked storage: the mute lasts for this session only */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<number>(NOTIFICATIONS_MUTED_EVENT, { detail: until > 0 ? until : 0 }))
  }
}
