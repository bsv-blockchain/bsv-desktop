/**
 * The local wallet database, as the backup code sees it.
 *
 * On the desktop the database is SQLite in the Electron main process, one file per identity
 * and chain. The renderer reaches it through `window.electronAPI.storage` (the same calls
 * `walletCopy/desktopSender.ts` and `desktopReceiver.ts` use). Reading a sync chunk goes
 * straight to the storage method and takes no storage-manager lock, so a push never blocks a
 * wallet call; a chunk read during a write is safe because chunks are `since`-based and
 * replay is idempotent.
 *
 * `BackupStorage` is the small surface push and restore need. Tests hand in their own.
 */
import type { WalletNetwork } from '../../networkConfig'
import type { RequestSyncChunkArgs, SyncChunk, TableSettings } from './toolboxTypes'

export interface BackupStorage {
  /** The database's settings; `storageIdentityKey` is random per database file. */
  makeAvailable(): Promise<TableSettings>
  getSyncChunk(args: RequestSyncChunkArgs): Promise<SyncChunk>
  /** Restore only. */
  processSyncChunk(args: RequestSyncChunkArgs, chunk: SyncChunk): Promise<{ done: boolean }>
  findOrInsertUser(identityKey: string): Promise<{ user: { userId: number } }>
  findOrInsertSyncStateAuth(
    auth: { userId: number; identityKey: string },
    storageIdentityKey: string,
    storageName: string
  ): Promise<unknown>
  /** True when the database holds at least one wallet transaction. */
  hasTransactions(): Promise<boolean>
  findProvenTxReqs(args: { partial: Record<string, unknown>; paged?: { limit: number; offset: number } }): Promise<any[]>
  findProvenTxs(args: { partial: Record<string, unknown> }): Promise<any[]>
  updateProvenTxReqWithNewProvenTx(args: Record<string, unknown>): Promise<any>
}

/** The local database of one identity and network, through the Electron storage bridge. */
export function electronBackupStorage(identityKey: string, chain: WalletNetwork): BackupStorage {
  const bridge = () => {
    const storage = typeof window === 'undefined' ? undefined : window.electronAPI?.storage
    if (!storage) throw new Error('The wallet storage is not available.')
    return storage
  }
  const call = async <T>(method: string, args: unknown[]): Promise<T> => {
    const reply = await bridge().callMethod(identityKey, chain, method, args)
    if (!reply.success) throw new Error(`Storage method ${method} failed: ${reply.error}`)
    return reply.result as T
  }
  return {
    async makeAvailable() {
      const made = await bridge().makeAvailable(identityKey, chain)
      if (!made.success || !made.settings) throw new Error(`Storage is not available: ${made.error ?? 'unknown'}`)
      return made.settings as TableSettings
    },
    getSyncChunk: args => call('getSyncChunk', [args]),
    processSyncChunk: (args, chunk) => call('processSyncChunk', [args, chunk]),
    findOrInsertUser: key => call('findOrInsertUser', [key]),
    findOrInsertSyncStateAuth: (auth, key, name) => call('findOrInsertSyncStateAuth', [auth, key, name]),
    async hasTransactions() {
      const found = await call<unknown[]>('findTransactions', [{ partial: {}, paged: { limit: 1, offset: 0 }, noRawTx: true }])
      return Array.isArray(found) && found.length > 0
    },
    findProvenTxReqs: args => call('findProvenTxReqs', [args]),
    findProvenTxs: args => call('findProvenTxs', [args]),
    updateProvenTxReqWithNewProvenTx: args => call('updateProvenTxReqWithNewProvenTx', [args])
  }
}
