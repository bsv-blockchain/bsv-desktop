/**
 * The backup of the open wallet profile: what `WalletService` holds while a wallet is open.
 *
 * It owns the push scheduler, listens for the cues that a push is due, and answers the
 * Settings page (status, on/off, erase). The profile's primary key stays inside this object
 * and the scheduler; nothing else gets it.
 *
 * Eligible wallets only: a recovery-phrase wallet (so the key follows the phone's `m/0'/n'`
 * scheme and a phone can restore it) on local storage, on a network that has a backup chain.
 */
import type { WalletNetwork } from '../../networkConfig'
import { BackupClient } from './client'
import { DEFAULT_BACKUP_URL, toBackupChain, type BackupChain } from './constants'
import { onWalletChanged } from './changeSignal'
import { backupPseudonym } from './derive'
import { eraseRemoteBackup } from './erase'
import { isBackupPushEnabled, setBackupPushEnabled } from './preference'
import { BackupPushScheduler, type BackupPushStatus } from './pushScheduler'
import { electronBackupStorage, type BackupStorage } from './storageAdapter'
import { getBackupUploadState } from './status'

export const BACKUP_STATUS_EVENT = 'backup-status-changed'

export interface WalletBackupDeps {
  identityKey: string
  /** The open profile's primary key (m/0'/n'). */
  primaryKey: number[]
  network: WalletNetwork
  baseUrl?: string
  /** Tests. */
  storage?: BackupStorage
  client?: BackupClient
  scheduler?: BackupPushScheduler
}

export interface WalletBackupInfo {
  /** The user has not opted out. */
  enabled: boolean
  /** At least one chunk of this profile is on the service. */
  uploaded: boolean
  lastUploadAt?: number
  state: BackupPushStatus['state']
  error?: string
  chain: BackupChain
}

/** Whether a wallet of this kind may back up (see the module note). */
export function canBackUp(loginType: string, useRemoteStorage: boolean, network: WalletNetwork): boolean {
  return loginType === 'mnemonic' && !useRemoteStorage && toBackupChain(network) != null
}

export class WalletBackup {
  readonly chain: BackupChain
  readonly pseudonym: string
  private readonly scheduler: BackupPushScheduler
  private readonly client: BackupClient
  private unsubscribe: Array<() => void> = []
  private stopped = false

  constructor(private readonly deps: WalletBackupDeps) {
    const chain = toBackupChain(deps.network)
    if (chain == null) throw new Error('This network has no backup.')
    this.chain = chain
    this.pseudonym = backupPseudonym(deps.primaryKey, chain)
    const baseUrl = deps.baseUrl ?? DEFAULT_BACKUP_URL
    this.client = deps.client ?? new BackupClient(baseUrl, deps.primaryKey, chain)
    this.scheduler = deps.scheduler ?? new BackupPushScheduler({
      storage: deps.storage ?? electronBackupStorage(deps.identityKey, deps.network),
      primaryKey: deps.primaryKey,
      chain,
      identityKey: deps.identityKey,
      client: this.client,
      onStatus: () => this.announce()
    })
  }

  /** Begin: a first pass soon, then a pass after each change. */
  start(): void {
    this.unsubscribe.push(onWalletChanged(identityKey => {
      if (identityKey === this.deps.identityKey) this.scheduler.noteChanged()
    }))
    // The monitor worker's updates (a proof, a status) reach the renderer as this event.
    if (typeof window !== 'undefined') {
      const onStatus = () => this.scheduler.noteChanged()
      window.addEventListener('tx-status-changed', onStatus)
      this.unsubscribe.push(() => window.removeEventListener('tx-status-changed', onStatus))
    }
    this.scheduler.start()
  }

  /** End for good, and wait for a pass in flight. Safe to call twice. */
  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.unsubscribe.splice(0).forEach(off => off())
    await this.scheduler.stop()
  }

  async info(): Promise<WalletBackupInfo> {
    const upload = await getBackupUploadState(this.chain, this.pseudonym, this.deps.identityKey)
    const status = this.scheduler.getStatus()
    const lastUploadAt = Math.max(upload.lastUploadAt ?? 0, status.lastPushAt ?? 0) || undefined
    return {
      enabled: upload.enabled,
      uploaded: upload.uploaded,
      ...(lastUploadAt != null ? { lastUploadAt } : {}),
      state: upload.enabled ? status.state : 'off',
      ...(status.error ? { error: status.error } : {}),
      chain: this.chain
    }
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await setBackupPushEnabled(enabled, this.deps.identityKey)
    if (enabled) this.scheduler.noteChanged()
    this.announce()
  }

  /** Back up now, and wait for the pass. Does nothing when backup is off. */
  async backUpNow(): Promise<void> {
    if (!(await isBackupPushEnabled(this.deps.identityKey))) return
    await this.scheduler.flush()
  }

  /** Delete this profile's copy on the service, and turn its backup off. The wallet is not touched. */
  async erase(): Promise<{ deleted: number }> {
    // Opt out first, then let a pass in flight finish: an append that lands after the delete
    // would leave wallet data on a service that just reported the erase as done.
    await setBackupPushEnabled(false, this.deps.identityKey)
    await this.scheduler.idle()
    const result = await eraseRemoteBackup({
      primaryKey: this.deps.primaryKey,
      identityKey: this.deps.identityKey,
      chain: this.chain,
      client: this.client
    })
    this.announce()
    return result
  }

  private announce(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(BACKUP_STATUS_EVENT))
  }
}
