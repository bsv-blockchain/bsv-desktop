/**
 * Restore: replay a pushed log into a fresh database, on first open and on import, and the
 * ways a log can be wrong. In-memory service and database; the real SQLite round trip is in
 * backupCacheSqlite.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { BackupChainError } from '../src/lib/services/backupCache/RemoteSyncReader'
import { backupPseudonym } from '../src/lib/services/backupCache/derive'
import { isRestoreChecked, markRestoreChecked, restoreOnFirstOpen } from '../src/lib/services/backupCache/firstOpen'
import { getKeyValueStore, memoryStore, setKeyValueStore } from '../src/lib/services/backupCache/kvStore'
import { pushOnce } from '../src/lib/services/backupCache/push'
import { hasBackup, listBackups, restoreFromBackup } from '../src/lib/services/backupCache/restore'
import { restoreOnImport } from '../src/lib/services/backupCache/restoreOnImport'
import { resetDeviceIdCache } from '../src/lib/services/backupCache/deviceId'
import { FakeBackupServer, FakeWalletDb } from './helpers/backupFakes'

const primary = new PrivateKey(1).toArray('be', 32)
const other = new PrivateKey(2).toArray('be', 32)
const identityKey = new PrivateKey(primary).toPublicKey().toString()
const DEVICE = '0123456789abcdef0123456789abcdef'

let server: FakeBackupServer
let source: FakeWalletDb
let target: FakeWalletDb

const push = (db: FakeWalletDb, deviceId = DEVICE) =>
  pushOnce({ storage: db.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient(), deviceId })

async function pushAll(db: FakeWalletDb, deviceId = DEVICE) {
  for (let i = 0; i < 10; i++) await push(db, deviceId)
}

beforeEach(() => {
  setKeyValueStore(memoryStore())
  resetDeviceIdCache()
  server = new FakeBackupServer()
  source = new FakeWalletDb()
  target = new FakeWalletDb()
  target.settings = { ...target.settings, storageIdentityKey: 'db' + 'c'.repeat(62) }
  for (let i = 1; i <= 450; i++) source.addTransaction(i, `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`)
})

describe('restore from the backup log', () => {
  it('lists nothing for a key that never pushed', async () => {
    await pushAll(source)
    expect(await listBackups({ primaryKey: primary, chain: 'main', client: server.asClient() })).toHaveLength(1)
    expect(await listBackups({ primaryKey: other, chain: 'main', client: { manifest: async () => [] } as any })).toHaveLength(0)
    expect(backupPseudonym(primary, 'main')).not.toBe(backupPseudonym(primary, 'test'))
  })

  it('says whether a profile has a backup, for discovery', async () => {
    expect(await hasBackup(primary, 'main', { client: server.asClient() })).toBe(false)
    await pushAll(source)
    expect(await hasBackup(primary, 'main', { client: server.asClient() })).toBe(true)
    expect(await hasBackup(primary, 'tstn', { client: server.asClient() })).toBe(false) // no backup chain
    await expect(hasBackup(primary, 'main', { client: { manifest: async () => { throw new Error('offline') } } as any })).rejects.toThrow('offline')
  })

  it('replays every record into a fresh database', async () => {
    await pushAll(source)
    // The seal that proves a generation complete rides on a chunk sent after the first snapshot.
    source.addTransaction(9000, '2026-02-01T00:00:00.000Z')
    await pushAll(source)
    const progress: Array<[number, number]> = []
    const result = await restoreOnImport({ storage: target.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient(), onProgress: (c, t) => progress.push([c, t]) })
    expect(result).toMatchObject({ restored: true, chunks: 4, verified: true })
    expect(target.tables.transactions).toHaveLength(451)
    expect(target.tables.transactions.map(t => t.transactionId).sort((a, b) => a - b)).toEqual(source.tables.transactions.map(t => t.transactionId).sort((a, b) => a - b))
    // dates and bytes came back as dates and bytes
    expect(target.tables.transactions[0].created_at).toBeInstanceOf(Date)
    expect(Array.isArray(target.tables.transactions[0].rawTx)).toBe(true)
    expect(progress[progress.length - 1]).toEqual([4, 4])
  })

  it('reports no backup instead of failing', async () => {
    const result = await restoreOnImport({ storage: target.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient() })
    expect(result).toMatchObject({ restored: false, reason: 'no-backup' })
  })

  it('replays every device in the manifest', async () => {
    await pushAll(source)
    const second = new FakeWalletDb()
    second.settings = { ...second.settings, storageIdentityKey: 'db' + 'd'.repeat(62) }
    second.addTransaction(9001, '2026-02-01T00:00:00.000Z')
    await pushAll(second, 'f'.repeat(32))
    const result = await restoreOnImport({ storage: target.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient() })
    expect(result.chunks).toBe(4)
    expect(target.tables.transactions.some(t => t.transactionId === 9001)).toBe(true)
  })

  it('refuses a log with a gap', async () => {
    await pushAll(source)
    const blobs = server.log.get(DEVICE)!.get(1)!
    blobs.splice(1, 1)
    await expect(restoreOnImport({ storage: target.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient() })).rejects.toBeInstanceOf(BackupChainError)
  })

  it('refuses a blob that was changed on the server', async () => {
    await pushAll(source)
    const blobs = server.log.get(DEVICE)!.get(1)!
    blobs[0].bytes = new Uint8Array(blobs[0].bytes.map(b => b ^ 1))
    await expect(restoreFromBackup({ storage: target.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient() })).rejects.toThrow()
    expect(target.tables.transactions).toHaveLength(0)
  })

  it('reads nothing with another key', async () => {
    await pushAll(source)
    await expect(restoreFromBackup({ storage: target.storage() as any, primaryKey: other, chain: 'main', identityKey, client: server.asClient(), deviceId: DEVICE })).rejects.toThrow()
  })

  it('converges when a restore runs twice', async () => {
    await pushAll(source)
    const deps = { storage: target.storage() as any, primaryKey: primary, chain: 'main' as const, identityKey, client: server.asClient() }
    await restoreOnImport(deps)
    await restoreOnImport(deps)
    expect(target.tables.transactions).toHaveLength(450)
  })
})

const markRestoreCheckedReset = () => { for (const key of getKeyValueStore().keys()) if (key.startsWith('backupRestore')) getKeyValueStore().removeItem(key) }

describe('restore on first open', () => {
  const run = (db: FakeWalletDb, extra: Record<string, unknown> = {}) =>
    restoreOnFirstOpen({ identityKey, primaryKey: primary, network: 'main', storage: db.storage() as any, client: server.asClient(), ...extra })

  it('restores a profile this install has not opened, once', async () => {
    await pushAll(source)
    let started = 0
    const out = await run(target, { onRestoreStart: () => { started++ } })
    expect(out).toMatchObject({ outcome: 'restored', chunks: 3 })
    expect(started).toBe(1)
    expect(isRestoreChecked(identityKey, 'main')).toBe(true)
    expect(await run(new FakeWalletDb())).toEqual({ outcome: 'skipped' })
  })

  it('does not replay over a wallet that already has transactions', async () => {
    await pushAll(source)
    target.addTransaction(1, '2026-03-01T00:00:00.000Z')
    expect(await run(target)).toEqual({ outcome: 'has-history' })
    expect(target.processed).toHaveLength(0)
    expect(isRestoreChecked(identityKey, 'main')).toBe(true)
  })

  it('marks a profile with no backup as checked', async () => {
    expect(await run(target)).toEqual({ outcome: 'no-backup' })
    expect(isRestoreChecked(identityKey, 'main')).toBe(true)
  })

  it('tries again next time when the service cannot be reached, even after a payment arrived', async () => {
    const client = { manifest: async () => { throw new Error('offline') }, limits: async () => ({}) } as any
    expect(await run(target, { client })).toMatchObject({ outcome: 'unreachable' })
    expect(isRestoreChecked(identityKey, 'main')).toBe(false)
    // one payment arrives before the next open: the database no longer looks empty
    target.addTransaction(7001, '2026-03-01T00:00:00.000Z')
    await pushAll(source)
    expect(await run(target)).toMatchObject({ outcome: 'restored' })
    expect(target.tables.transactions).toHaveLength(451) // 450 restored + the payment
  })

  it('does not wait long for a service that does not answer', async () => {
    const client = { manifest: () => new Promise(() => {}) } as any
    const started = Date.now()
    expect(await run(target, { client, probeDeadlineMs: 50 })).toMatchObject({ outcome: 'unreachable' })
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('stops the open when a restore fails half way, and finishes it on the next open', async () => {
    await pushAll(source)
    // count the blob reads of a clean restore, then fail the last one: that read is in the replay itself
    const counting = server.asClient()
    const realBlob = counting.blob.bind(counting)
    let total = 0
    ;(counting as any).blob = async (...args: any[]) => { total++; return await (realBlob as any)(...args) }
    await run(new FakeWalletDb(), { client: counting })
    markRestoreCheckedReset()
    const client = server.asClient()
    const failingBlob = client.blob.bind(client)
    let calls = 0
    ;(client as any).blob = async (...args: any[]) => { if (++calls === total) throw new Error('timed out'); return await (failingBlob as any)(...args) }
    const first = await run(target, { client })
    expect(first).toMatchObject({ outcome: 'failed', failures: 1 })
    expect(isRestoreChecked(identityKey, 'main')).toBe(false)
    // part of the history is already in the database: the next open must still replay the log
    const second = await run(target, { client })
    expect(second).toMatchObject({ outcome: 'restored' })
    expect(target.tables.transactions).toHaveLength(450)
    expect(isRestoreChecked(identityKey, 'main')).toBe(true)
  })

  it('opens the wallet without its history after three failures in a row, so a bad log cannot lock it out', async () => {
    await pushAll(source)
    server.log.get(DEVICE)!.get(1)!.splice(1, 1) // a gap: this log can never be read
    expect(await run(target)).toMatchObject({ outcome: 'failed', failures: 1 })
    expect(await run(target)).toMatchObject({ outcome: 'failed', failures: 2 })
    expect(await run(target)).toMatchObject({ outcome: 'gave-up' })
    expect(isRestoreChecked(identityKey, 'main')).toBe(true)
    expect(await run(target)).toEqual({ outcome: 'skipped' })
  })

  it('does nothing on a network without a backup chain', async () => {
    expect(await run(target, { network: 'tstn' })).toEqual({ outcome: 'skipped' })
  })

  it('keeps each network separate', async () => {
    markRestoreChecked(identityKey, 'main')
    expect(isRestoreChecked(identityKey, 'test')).toBe(false)
  })
})
