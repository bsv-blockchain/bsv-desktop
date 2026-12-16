/**
 * Restore a profile's history the first time this install opens it (desktop only).
 *
 * The phone restores a profile's backup "the first time the profile is built". The desktop
 * does the same, from `WalletService._buildWallet`, BEFORE the storage services (and so the
 * monitor worker) start: a replayed, unsent proof request must never reach a running monitor.
 * One rule covers every way a profile first appears here: an imported phrase, a profile
 * added or found later (also one the phone made), or the same profile on another network.
 *
 * A profile is looked at until it is settled. Two markers keep that state, per identity and
 * network, and both survive logout:
 *  - `backupRestoreChecked-…`: settled. Nothing is read or changed again.
 *  - `backupRestorePending-…`: not settled. A restore began or could not start (the service
 *    was out of reach), so the next open tries again even though the database now holds
 *    transactions. Without it, one transaction received between two opens would make a half
 *    restored database look like an existing wallet.
 *
 * With neither marker, the restore runs only when the local database holds no transaction
 * (an existing wallet is never replayed over) and the service lists a log for the profile.
 *
 * A restore that fails after it began STOPS the wallet from opening (the caller throws), as
 * on the phone: a wallet that looks healthy while missing the outputs it needs to spend is
 * worse than one that plainly failed to open. After MAX_RESTORE_FAILURES failures in a row
 * (a log that cannot be read at all) the profile opens without its history, so a bad log can
 * never lock a wallet out of its own coins. An unreachable service never stops the open.
 */
import type { WalletNetwork } from '../../networkConfig'
import { BackupClient } from './client'
import { DEFAULT_BACKUP_URL, toBackupChain } from './constants'
import { getKeyValueStore } from './kvStore'
import { listBackups, reconcileRestoredProofs } from './restore'
import { restoreOnImport } from './restoreOnImport'
import { electronBackupStorage, type BackupStorage } from './storageAdapter'

const checkedKey = (identityKey: string, network: WalletNetwork): string => `backupRestoreChecked-${network}-${identityKey}`
const pendingKey = (identityKey: string, network: WalletNetwork): string => `backupRestorePending-${network}-${identityKey}`

/** Failed restores in a row before the profile opens without its history. */
export const MAX_RESTORE_FAILURES = 3
/** How long the first look at the service may take before the wallet opens without waiting for it. */
export const PROBE_DEADLINE_MS = 8_000

export const isRestoreChecked = (identityKey: string, network: WalletNetwork): boolean =>
  getKeyValueStore().getItem(checkedKey(identityKey, network)) === 'true'

/**
 * Mark a profile on a network as settled. Used for a new phrase (there is nothing to restore)
 * and by profile discovery for a profile it restored by other means.
 */
export const markRestoreChecked = (identityKey: string, network: WalletNetwork): void => {
  const store = getKeyValueStore()
  store.setItem(checkedKey(identityKey, network), 'true')
  store.removeItem(pendingKey(identityKey, network))
}

/** The failures so far of an unsettled profile; undefined when it is not pending. */
function readPending(identityKey: string, network: WalletNetwork): { failures: number } | undefined {
  const raw = getKeyValueStore().getItem(pendingKey(identityKey, network))
  if (raw == null) return undefined
  try {
    const failures = Number((JSON.parse(raw) as { failures?: unknown }).failures)
    return { failures: Number.isInteger(failures) && failures > 0 ? failures : 0 }
  } catch {
    return { failures: 0 }
  }
}

const writePending = (identityKey: string, network: WalletNetwork, failures: number): void =>
  getKeyValueStore().setItem(pendingKey(identityKey, network), JSON.stringify({ failures }))

export type FirstOpenOutcome =
  | { outcome: 'skipped' }
  | { outcome: 'has-history' }
  | { outcome: 'no-backup' }
  | { outcome: 'restored'; chunks: number; verified: boolean }
  /** The service could not be reached in time. The wallet opens; the next open looks again. */
  | { outcome: 'unreachable'; error: string }
  /** The restore began and failed. The caller must not open the wallet. */
  | { outcome: 'failed'; error: string; failures: number }
  /** The restore failed MAX_RESTORE_FAILURES times. The wallet opens without its history. */
  | { outcome: 'gave-up'; error: string }

export interface FirstOpenDeps {
  identityKey: string
  /** The profile's primary key (m/0'/n'). */
  primaryKey: number[]
  network: WalletNetwork
  baseUrl?: string
  /** Tests. */
  storage?: BackupStorage
  client?: BackupClient
  probeDeadlineMs?: number
  /** Called once, when a log was found and the replay begins. */
  onRestoreStart?: () => void
  onProgress?: (chunks: number, total: number) => void
}

export async function restoreOnFirstOpen(deps: FirstOpenDeps): Promise<FirstOpenOutcome> {
  const { identityKey, network } = deps
  const chain = toBackupChain(network)
  if (chain == null || isRestoreChecked(identityKey, network)) return { outcome: 'skipped' }

  const storage = deps.storage ?? electronBackupStorage(identityKey, network)
  const client = deps.client ?? new BackupClient(deps.baseUrl ?? DEFAULT_BACKUP_URL, deps.primaryKey, chain)
  const pending = readPending(identityKey, network)

  // The first look: a short deadline, because the wallet waits for it.
  let probe: boolean | null
  try {
    probe = await withDeadline(async () => {
      // The user row first: the history check and the replay both need it, and the wallet
      // would create it on its first open anyway.
      await storage.makeAvailable()
      await storage.findOrInsertUser(identityKey)
      // null: a wallet that already has transactions and was never half restored
      if (pending == null && (await storage.hasTransactions())) return null
      return (await listBackups({ primaryKey: deps.primaryKey, chain, client })).length > 0
    }, deps.probeDeadlineMs ?? PROBE_DEADLINE_MS)
  } catch (error) {
    // An outage is not evidence that there is no backup. If the database is empty now, a
    // payment may arrive before the next open: keep the profile pending so it is looked at again.
    if (pending == null) writePending(identityKey, network, 0)
    return { outcome: 'unreachable', error: messageOf(error) }
  }
  if (probe === null) {
    markRestoreChecked(identityKey, network)
    return { outcome: 'has-history' }
  }
  const found = probe
  if (!found) {
    markRestoreChecked(identityKey, network)
    return { outcome: 'no-backup' }
  }

  // From here the database may hold part of the log: pending until the replay finishes.
  const failures = pending?.failures ?? 0
  writePending(identityKey, network, failures)
  try {
    deps.onRestoreStart?.()
    const result = await restoreOnImport({
      storage,
      primaryKey: deps.primaryKey,
      chain,
      identityKey,
      client,
      onProgress: deps.onProgress
    })
    markRestoreChecked(identityKey, network)
    return { outcome: 'restored', chunks: result.chunks, verified: result.verified ?? false }
  } catch (error) {
    const next = failures + 1
    if (next < MAX_RESTORE_FAILURES) {
      writePending(identityKey, network, next)
      return { outcome: 'failed', error: messageOf(error), failures: next }
    }
    // Give up on the history, but finish what landed so the monitor never meets a half-replayed request.
    try { await reconcileRestoredProofs(storage) } catch { /* best effort */ }
    markRestoreChecked(identityKey, network)
    return { outcome: 'gave-up', error: messageOf(error) }
  }
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

async function withDeadline<T>(work: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('The backup service did not answer in time.')), ms) })
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
