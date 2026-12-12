/** The toolbox's sync types, named once so the backup files read like the phone's. */
import type { sdk } from '@bsv/wallet-toolbox-client'

export type SyncChunk = sdk.SyncChunk
export type RequestSyncChunkArgs = sdk.RequestSyncChunkArgs

/** The part of a database's settings row the backup code reads (the toolbox's `TableSettings`). */
export interface TableSettings {
  storageIdentityKey: string
  storageName?: string
  chain?: string
  [key: string]: unknown
}
