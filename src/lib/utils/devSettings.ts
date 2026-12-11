/**
 * Developer settings: preferences of this computer for testing, in Wallet settings → Advanced →
 * Developer. Kept when a wallet is removed (WalletService's always-kept keys), since the usual use
 * is to turn one on and then start over.
 */
export const SKIP_BACKUP_CHECK_KEY = 'devSkipBackupCheck'
export const DEV_SETTINGS_CHANGED_EVENT = 'dev-settings-changed'

/** Skip the word / shares check when setting up a wallet: Continue on the backup step opens it. */
export function readSkipBackupCheck(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
  try { return storage?.getItem(SKIP_BACKUP_CHECK_KEY) === '1' } catch { return false }
}

export function writeSkipBackupCheck(on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  try { if (on) storage.setItem(SKIP_BACKUP_CHECK_KEY, '1'); else storage.removeItem(SKIP_BACKUP_CHECK_KEY) } catch { /* blocked storage: it stays off */ }
  try { window.dispatchEvent(new Event(DEV_SETTINGS_CHANGED_EVENT)) } catch { /* not in a page */ }
}
