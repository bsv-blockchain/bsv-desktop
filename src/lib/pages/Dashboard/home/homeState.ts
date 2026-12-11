/**
 * What the home screen shows besides the balance, ordered by how often people need it:
 *
 *   every visit   the balance, Pay / Get paid / Copy payment link, recent activity, recent apps
 *   when it comes payments waiting on this wallet
 *   once          backing up, turning on auto-lock (shown only until done, or "Not now")
 *   rarely        troubleshooting and the tour (a quiet line at the foot)
 *
 * So "Needs attention" lists only what is still open, and is not drawn at all when nothing is.
 * Pure apart from the storage defaults, so it is tested with an in-memory storage.
 */

export type AttentionId = 'apps-paused' | 'payments' | 'backup' | 'discovery' | 'auto-lock'

export interface AttentionItem {
  id: AttentionId
  /** Translation keys for the line and its call to action, and their values. */
  labelKey: string
  actionKey: string
  values?: Record<string, string | number>
  /** Where the action leads. */
  to: string
  /** Can be put off with "Not now" (only the optional ones). */
  dismissible: boolean
}

export interface AttentionInput {
  /** Payment requests and saved or kept payments waiting on this wallet (usePaymentsWaiting). */
  paymentsWaiting: number
  /** When the recovery phrase was last saved, copied or split (backupMarker.ts), or null. */
  backedUpAt: string | null
  /** Settings → Lock automatically, in minutes; 0 = never. */
  autoLockMinutes: number
  /** "Not now" was chosen for auto-lock on this computer. */
  autoLockDismissed: boolean
  /** A message box is in use but people can't find this wallet by its identity key yet (opt-in: it costs a fee and is public). */
  discoveryOff?: boolean
  /** "Not now" was chosen for discovery on this computer. */
  discoveryDismissed?: boolean
  /** Opened with "Try out BSV Browser first" (tryOutMarker.ts): made without the backup step. */
  tryOut?: boolean
  /** The wallet holds money (only asked about a try-out wallet that isn't backed up). */
  hasFunds?: boolean
  /** Apps are paused (electron/bridgeControl.ts): no app can reach the wallet until resumed. */
  appsPaused?: boolean
}

/** What needs doing, most pressing first: money waiting, then safety. Empty when nothing does. */
export function homeAttention({ paymentsWaiting, backedUpAt, autoLockMinutes, autoLockDismissed, discoveryOff = false, discoveryDismissed = false, tryOut = false, hasFunds = false, appsPaused = false }: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = []
  // Paused on purpose, but every app fails until it's undone: first, so it's never forgotten.
  if (appsPaused) items.push({ id: 'apps-paused', labelKey: 'bridgehot_paused_bar', actionKey: 'bridgehot_resume', to: '/dashboard/settings', dismissible: false })
  const backedUp = !!backedUpAt && !Number.isNaN(Date.parse(backedUpAt))
  // A try-out wallet with money in it and no backup: the most pressing thing there is.
  if (!backedUp && tryOut && hasFunds) items.push({ id: 'backup', labelKey: 'home_attention_tryout_funded', actionKey: 'home_attention_tryout_action', to: '/dashboard/settings/backup', dismissible: false })
  if (paymentsWaiting > 0) items.push({ id: 'payments', labelKey: paymentsWaiting === 1 ? 'home_attention_payments_one' : 'home_attention_payments_many', values: { count: paymentsWaiting }, actionKey: 'home_attention_payments_action', to: '/dashboard/payments', dismissible: false })
  if (!backedUp && tryOut && !hasFunds) items.push({ id: 'backup', labelKey: 'home_attention_tryout', actionKey: 'home_attention_tryout_action', to: '/dashboard/settings/backup', dismissible: false })
  else if (!backedUp && !tryOut) items.push({ id: 'backup', labelKey: 'home_attention_backup', actionKey: 'home_attention_backup_action', to: '/dashboard/settings/backup', dismissible: false })
  if (discoveryOff && !discoveryDismissed) items.push({ id: 'discovery', labelKey: 'home_attention_discovery', actionKey: 'home_attention_discovery_action', to: '/dashboard/payments?tab=receive', dismissible: true })
  if (autoLockMinutes <= 0 && !autoLockDismissed) items.push({ id: 'auto-lock', labelKey: 'home_attention_auto_lock', actionKey: 'home_attention_auto_lock_action', to: '/dashboard/settings', dismissible: true })
  return items
}

/** localStorage: "Not now" for the wallet discovery suggestion. */
export const DISCOVERY_DISMISSED_KEY = 'discoveryDismissed'

/** localStorage: "Not now" for the auto-lock suggestion (a preference of this computer). */
export const AUTO_LOCK_DISMISSED_KEY = 'homeAutoLockDismissed'

/** localStorage: hide the balance on the home screen (a preference of this computer). */
export const HIDE_BALANCE_KEY = 'hideBalance'
export const HIDE_BALANCE_CHANGED_EVENT = 'hide-balance-changed'

const browserStorage = (): Storage | undefined => {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined }
}

export function readFlag(key: string, storage: Pick<Storage, 'getItem'> | undefined = browserStorage()): boolean {
  try { return storage?.getItem(key) === '1' } catch { return false }
}

export function writeFlag(key: string, on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = browserStorage()): void {
  try {
    if (on) storage?.setItem(key, '1')
    else storage?.removeItem(key)
  } catch { /* the choice lasts until the app reloads */ }
}

export const readHideBalance = (storage?: Pick<Storage, 'getItem'>): boolean => readFlag(HIDE_BALANCE_KEY, storage ?? browserStorage())

export function writeHideBalance(hidden: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = browserStorage(), target: Pick<EventTarget, 'dispatchEvent'> | undefined = typeof window === 'undefined' ? undefined : window): void {
  writeFlag(HIDE_BALANCE_KEY, hidden, storage)
  target?.dispatchEvent(new Event(HIDE_BALANCE_CHANGED_EVENT))
}
