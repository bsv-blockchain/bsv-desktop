/**
 * Has THIS wallet actually put a backup on the server? (port of BSV Wallet's `core/backup/status.ts`)
 *
 * Read from the push cursor rather than by asking the server: the cursor is written only
 * after chunks are appended, so a non-zero `seq` is this device's own record of a completed
 * upload. It also answers offline, which matters — "we could not reach the server" is not
 * the same as "you have no backup".
 *
 * Scoped to `chain` + `pseudonym` (the caller's own identity), so a different wallet's
 * leftover cursor on the same install is never read as this wallet's.
 */
import { cursorKeyPrefix, type BackupChain } from './constants'
import { getKeyValueStore } from './kvStore'
import { isBackupPushEnabled } from './preference'

export type BackupUploadState = {
  /** The user has not opted out. */
  enabled: boolean
  /** At least one chunk has been appended for some generation, under this identity. */
  uploaded: boolean
  /** When the last chunk was appended (ms since epoch), when this install knows it. */
  lastUploadAt?: number
}

export async function getBackupUploadState(
  chain: BackupChain,
  pseudonym: string,
  identityKey: string
): Promise<BackupUploadState> {
  const enabled = await isBackupPushEnabled(identityKey)
  let uploaded = false
  let lastUploadAt: number | undefined
  try {
    const store = getKeyValueStore()
    const prefix = cursorKeyPrefix(chain, pseudonym)
    for (const key of store.keys().filter(k => k.startsWith(prefix))) {
      const raw = store.getItem(key)
      if (!raw) continue
      try {
        const parsed = JSON.parse(raw) as { seq?: unknown; lastPushAt?: unknown }
        if (typeof parsed.seq === 'number' && parsed.seq > 0) uploaded = true
        if (typeof parsed.lastPushAt === 'number' && (lastUploadAt == null || parsed.lastPushAt > lastUploadAt)) {
          lastUploadAt = parsed.lastPushAt
        }
      } catch {
        // an unreadable cursor is not evidence of a backup
      }
    }
  } catch {
    // An unreadable store is not evidence of a backup.
  }
  return { enabled, uploaded, ...(lastUploadAt != null ? { lastUploadAt } : {}) }
}
