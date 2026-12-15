import { Utils } from '@bsv/sdk'

/**
 * Wallets opened with "Try out BSV Browser first": made without the backup step, so until they're
 * backed up Home says so plainly (and urgently once they hold money). Per profile, like the backup
 * marker; backing up makes it moot rather than clearing it.
 */
export type ProfileId = number[]

export const tryOutKey = (profileId: ProfileId) => `tryOutWallet_${Utils.toBase64(profileId)}`

export function markTryOutWallet(profileId: ProfileId, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try { storage.setItem(tryOutKey(profileId), new Date().toISOString()) } catch { /* blocked storage: the usual backup reminder still shows */ }
}

export function isTryOutWallet(profileId: ProfileId | undefined, storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  if (!profileId?.length) return false
  try { return storage.getItem(tryOutKey(profileId)) !== null } catch { return false }
}
