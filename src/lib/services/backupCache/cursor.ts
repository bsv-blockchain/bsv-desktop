/**
 * Push cursor (port of BSV Wallet's `core/backup/cursor.ts`, kept in the renderer's local store).
 *
 * The toolbox normally keeps sync state on the *writer* — `EntitySyncState` is loaded from
 * whatever storage is receiving the data. Our writer is an opaque blob log that holds no
 * state at all, so the client keeps the equivalent bookkeeping here.
 *
 * The semantics mirror `EntitySyncState` exactly, because a divergence would either skip
 * records (a silent hole in a restore) or resend them forever:
 *
 *  · `offsets` are per-entity counts of items already consumed *within the current `since`
 *    window*, and grow as chunks are taken.
 *  · When a chunk comes back completely empty the window is exhausted: `since` advances to
 *    the greatest `updated_at` seen, and every offset resets to zero.
 */
import { cursorKey, cursorKeyPrefix, type BackupChain } from './constants'
import { getKeyValueStore } from './kvStore'

/** The twelve entity names used by `offsets`, singular and camelCase, as the toolbox emits them. */
export const ENTITY_NAMES = [
  'provenTx',
  'outputBasket',
  'outputTag',
  'txLabel',
  'transaction',
  'output',
  'txLabelMap',
  'outputTagMap',
  'certificate',
  'certificateField',
  'commission',
  'provenTxReq'
] as const

export type EntityName = (typeof ENTITY_NAMES)[number]

/** Maps an offset entity name to its plural array on a SyncChunk. */
export const ENTITY_TO_CHUNK_ARRAY: Record<EntityName, string> = {
  provenTx: 'provenTxs',
  outputBasket: 'outputBaskets',
  outputTag: 'outputTags',
  txLabel: 'txLabels',
  transaction: 'transactions',
  output: 'outputs',
  txLabelMap: 'txLabelMaps',
  outputTagMap: 'outputTagMaps',
  certificate: 'certificates',
  certificateField: 'certificateFields',
  commission: 'commissions',
  provenTxReq: 'provenTxReqs'
}

export interface PushCursor {
  /** Undefined on legacy logs, which must rotate before writing authenticated positions. */
  formatVersion?: 2
  /** Authenticated initial snapshot commitment, fixed when the first window closes. */
  initialHeadSha256?: string
  /** ISO timestamp; only records updated at or after this are considered. */
  since?: string
  /** Per-entity consumed counts within the current `since` window. */
  offsets: Record<EntityName, number>
  /** Greatest `updated_at` seen in this window; becomes `since` when the window closes. */
  maxUpdatedAt?: string
  /** Current generation. Generations are full snapshots; older ones get pruned. */
  generation: number
  /** Sequence of the last chunk appended in this generation. */
  seq: number
  /** sha256 of the last appended chunk, chaining the log so gaps are detectable. */
  prevSha256?: string
  /** Chunks appended in this generation, used to decide when to rotate. */
  chunksInGeneration: number
  /**
   * How many chunks made up this generation's initial snapshot, set the moment that first
   * window closes (the isEmptyChunk branch in pushOnce that advances `since`) to
   * `chunksInGeneration` as it stands at that instant.
   *
   * Undefined for a generation still mid-way through its first window — there is nothing
   * coherent to seal yet. Reset to undefined on rotation, same as every other per-generation
   * field. Every chunk appended once this is defined carries a seal referencing it (see
   * push.ts), so later deltas keep the generation provably complete rather than only its
   * first snapshot.
   */
  initialChunkCount?: number
  /**
   * The highest wall-clock value this device has ever observed at the start of a push
   * pass, independent of `since`/`maxUpdatedAt` — see pushOnce's own clock-regression guard.
   * Undefined for a cursor written before this field existed; pushOnce treats that as "no
   * known ceiling yet" rather than as evidence of a rollback.
   */
  maxObservedWallClock?: string
  /**
   * Desktop only. The identity of the local database this cursor describes (its settings'
   * `storageIdentityKey`, random per database file). A cursor is only valid for the database
   * that produced it: if the file was deleted or replaced, the cursor describes records the
   * new database does not hold, so the push starts a fresh generation instead.
   */
  storageIdentityKey?: string
  /** Desktop only. When the last chunk was appended (ms since epoch); shown in the status line. */
  lastPushAt?: number
}

export function freshCursor(generation = 1, storageIdentityKey?: string): PushCursor {
  return {
    storageIdentityKey,
    formatVersion: 2,
    initialHeadSha256: undefined,
    since: undefined,
    offsets: zeroOffsets(),
    maxUpdatedAt: undefined,
    generation,
    seq: 0,
    prevSha256: undefined,
    chunksInGeneration: 0,
    initialChunkCount: undefined,
    maxObservedWallClock: undefined
  }
}

export function zeroOffsets(): Record<EntityName, number> {
  const out = {} as Record<EntityName, number>
  for (const name of ENTITY_NAMES) out[name] = 0
  return out
}

/** Offsets in the array-of-pairs shape `RequestSyncChunkArgs` expects. */
// eslint-disable-next-line @typescript-eslint/array-type -- matches the SDK's own signature
export function offsetsToArgs(offsets: Record<EntityName, number>): Array<{ name: string; offset: number }> {
  return ENTITY_NAMES.map(name => ({ name, offset: offsets[name] ?? 0 }))
}

export async function loadCursor(chain: BackupChain, pseudonym: string, deviceId: string): Promise<PushCursor> {
  const raw = getKeyValueStore().getItem(cursorKey(chain, pseudonym, deviceId))
  if (raw == null) return freshCursor()

  try {
    const parsed = JSON.parse(raw) as Partial<PushCursor>
    return {
      formatVersion: parsed.formatVersion,
      initialHeadSha256: parsed.initialHeadSha256,
      since: parsed.since,
      // Merge over a zeroed base so a cursor written by an older build, before a new
      // entity existed, does not produce an undefined offset.
      offsets: { ...zeroOffsets(), ...(parsed.offsets ?? {}) },
      maxUpdatedAt: parsed.maxUpdatedAt,
      generation: parsed.generation ?? 1,
      seq: parsed.seq ?? 0,
      prevSha256: parsed.prevSha256,
      chunksInGeneration: parsed.chunksInGeneration ?? 0,
      // Absent on every cursor written before sealing existed — that is exactly the
      // back-fill case push.ts's pushOnce checks for, so it must default to undefined,
      // never to chunksInGeneration here (the back-fill only happens once `since` is
      // known to be set too, which pushOnce itself checks).
      initialChunkCount: parsed.initialChunkCount,
      // Absent on every cursor written before the clock-regression guard existed — treated
      // as "no known ceiling yet" by pushOnce, never as evidence of a rollback.
      maxObservedWallClock: parsed.maxObservedWallClock,
      storageIdentityKey: parsed.storageIdentityKey,
      lastPushAt: typeof parsed.lastPushAt === 'number' ? parsed.lastPushAt : undefined
    }
  } catch {
    // A corrupt cursor must not wedge backups forever. Starting a fresh generation costs
    // one full snapshot and is always safe.
    return freshCursor()
  }
}

export async function saveCursor(
  chain: BackupChain,
  pseudonym: string,
  deviceId: string,
  c: PushCursor
): Promise<void> {
  getKeyValueStore().setItem(cursorKey(chain, pseudonym, deviceId), JSON.stringify(c))
}

export async function clearCursor(chain: BackupChain, pseudonym: string, deviceId: string): Promise<void> {
  getKeyValueStore().removeItem(cursorKey(chain, pseudonym, deviceId))
}

/**
 * Drop every cursor belonging to one pseudonym, whichever device wrote it.
 *
 * For erasure: after the server's log is gone, a cursor still claiming "generation 3, seq 9"
 * describes a log that no longer exists, and the next append would conflict with a head the
 * server has never heard of instead of starting a fresh generation. Scoped by prefix so a
 * second wallet on the same device keeps its own bookkeeping.
 */
export async function clearCursorsForPseudonym(chain: BackupChain, pseudonym: string): Promise<void> {
  const store = getKeyValueStore()
  const prefix = cursorKeyPrefix(chain, pseudonym)
  for (const key of store.keys().filter(k => k.startsWith(prefix))) store.removeItem(key)
}
