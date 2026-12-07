/**
 * The "Notifications" preference: system notifications (payments received, payment requests,
 * approvals from apps) while BSV Browser isn't in front. On by default. Stored on this device in
 * localStorage like the display preferences, so it applies to every wallet profile on it and
 * works before sign-in. Changes are announced in this window ({@link NOTIFICATIONS_EVENT}) and
 * picked up from other windows through the storage event.
 */

export const NOTIFICATIONS_KEY = 'bsv-desktop-notifications-v1'
export const NOTIFICATIONS_EVENT = 'notification-settings-changed'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function storage(): StorageLike | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Whether notifications are on: anything but a stored 'off' is on. */
export function readNotificationsEnabled(store: StorageLike | null = storage()): boolean {
  try { return store?.getItem(NOTIFICATIONS_KEY) !== 'off' } catch { return true }
}

export function writeNotificationsEnabled(enabled: boolean, store: StorageLike | null = storage()): void {
  try { store?.setItem(NOTIFICATIONS_KEY, enabled ? 'on' : 'off') } catch { /* blocked storage: the choice lasts for this session only */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<boolean>(NOTIFICATIONS_EVENT, { detail: enabled }))
  }
}

/** Calls `fn` with the new value whenever it changes (in this window or another). */
export function subscribeNotificationsEnabled(fn: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  const onChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail
    fn(typeof detail === 'boolean' ? detail : readNotificationsEnabled())
  }
  const onStorage = (event: StorageEvent) => { if (event.key === NOTIFICATIONS_KEY || event.key === null) fn(readNotificationsEnabled()) }
  window.addEventListener(NOTIFICATIONS_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(NOTIFICATIONS_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}
