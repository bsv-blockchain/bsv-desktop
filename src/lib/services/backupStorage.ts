import type { WalletStorageManager } from '@bsv/wallet-toolbox-client'

/** A provider skipped at startup can only be attached on a fresh wallet session. */
export class BackupUnavailableError extends Error {
  constructor() {
    super('Could not verify all backups. Reopen your wallet and try again.')
  }
}

/**
 * Toolbox updates attached backups, which may be fewer than the saved list.
 * Let available copies advance, but never write to a stale destination or
 * mistake a zero-store operation for a successful backup.
 */
export function checkBackupCoverage(
  stores: ReturnType<WalletStorageManager['getStores']>,
  primary: string,
  configured: readonly string[]
): boolean {
  const active = stores.filter(store => store.isActive)
  const backups = stores.filter(store => store.isBackup)
  const endpoints = new Set(backups.map(store => store.endpointURL ?? 'LOCAL_STORAGE'))
  if (active.length !== 1 || !active[0].isEnabled || (active[0].endpointURL ?? 'LOCAL_STORAGE') !== primary ||
      stores.some(store => store.isConflicting) || backups.length === 0 || backups.length + 1 !== stores.length ||
      endpoints.size !== backups.length || endpoints.has(primary) ||
      new Set(stores.map(store => store.storageIdentityKey)).size !== stores.length ||
      backups.some(store => !configured.includes(store.endpointURL ?? 'LOCAL_STORAGE'))) {
    throw new BackupUnavailableError()
  }
  return configured.every(endpoint => endpoints.has(endpoint))
}
