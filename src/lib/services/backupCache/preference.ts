/**
 * The user's opt-out for pushing to the backup server (port of BSV Wallet's
 * `core/backup/preference.ts`).
 *
 * ON by default, and every ambiguous case resolves to ON: a missing key, an unreadable
 * store, an unrecognised value. Opting out is the only thing that turns pushing off, and it
 * writes 'false' explicitly — absence can never mean "off", because a wallet that quietly
 * stopped backing up (and only found out when it needed a restore) is exactly the outcome
 * the backup log exists to prevent.
 *
 * The opt-out stops pushing only. Restoring on import still works: a log already on the
 * server stays readable, and `restoreOnImport` never consults this.
 *
 * Per wallet profile. Each profile pushes to its own server account, so the flag is keyed by
 * the profile's identity key (the phone keys it by profile index; the desktop's profile
 * records may change, the identity key does not). Opting one profile out, or erasing its
 * server copy, must never silence another profile's backup.
 */
import { getKeyValueStore } from './kvStore'

/** The key prefix; the profile's identity key follows. */
export const BACKUP_PUSH_ENABLED_KEY = 'backupPushEnabled'

const keyFor = (identityKey: string): string => `${BACKUP_PUSH_ENABLED_KEY}-${identityKey}`

/** True unless the user has explicitly opted out. Never throws. */
export async function isBackupPushEnabled(identityKey: string): Promise<boolean> {
  try {
    return getKeyValueStore().getItem(keyFor(identityKey)) !== 'false'
  } catch {
    // Fail towards backing up. The alternative silently abandons the user's history.
    return true
  }
}

export async function setBackupPushEnabled(enabled: boolean, identityKey: string): Promise<void> {
  getKeyValueStore().setItem(keyFor(identityKey), enabled ? 'true' : 'false')
}
