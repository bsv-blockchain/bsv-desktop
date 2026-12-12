/**
 * The proof that matters: seed a real wallet database (the toolbox's own migrations and
 * StorageKnex, as the Electron main process runs them), push it to an in-memory backup
 * service, restore into a second fresh database, and compare what the wallet would see.
 *
 * It also pins the `since` / `offsets` / empty-chunk behaviour of the installed toolbox's
 * `getSyncChunk`, which the push cursor depends on, against the real thing.
 *
 * better-sqlite3 is rebuilt for Electron's ABI by `postinstall`; the suite skips when plain
 * Node cannot load it (run `npm rebuild better-sqlite3` for a Node run, then
 * `npm run rebuild:electron` to put it back).
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex, { type Knex } from 'knex'
import { afterAll, describe, expect, test } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { KnexMigrations, StorageKnex } from '@bsv/wallet-toolbox'
import { memoryStore, setKeyValueStore } from '../src/lib/services/backupCache/kvStore'
import { pushOnce } from '../src/lib/services/backupCache/push'
import { restoreOnImport } from '../src/lib/services/backupCache/restoreOnImport'
import type { BackupStorage } from '../src/lib/services/backupCache/storageAdapter'
import { loadCursor } from '../src/lib/services/backupCache/cursor'
import { backupPseudonym } from '../src/lib/services/backupCache/derive'
import { FakeBackupServer } from './helpers/backupFakes'
import { seedBaskets, seedOutputs, seedTransactions } from './helpers/seed-data'

async function canUseBetterSqlite3(): Promise<boolean> {
  try {
    const probe = knex({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
    await probe.raw('SELECT 1')
    await probe.destroy()
    return true
  } catch {
    return false
  }
}

const sqliteAvailable = await canUseBetterSqlite3()
const chain = 'test' as const
const primary = new PrivateKey(1).toArray('be', 32)
const identityKey = new PrivateKey(primary).toPublicKey().toString()
const DEVICE = '0123456789abcdef0123456789abcdef'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bsv-backup-cache-'))
const openDbs: Knex[] = []

async function openWalletDb(name: string): Promise<{ storage: StorageKnex; db: Knex }> {
  const db = knex({ client: 'better-sqlite3', connection: { filename: path.join(tmpRoot, `${name}.db`) }, useNullAsDefault: true })
  openDbs.push(db)
  // a distinct provider identity per file, as the app gives each database
  await db.migrate.latest({ migrationSource: new KnexMigrations(chain, name, `03${name.length.toString(16).padStart(2, '0')}${'12'.repeat(31)}`.slice(0, 66), 10000) })
  const storage = new StorageKnex({ knex: db, chain, feeModel: { model: 'sat/kb', value: 100 }, commissionSatoshis: 0 })
  await storage.makeAvailable()
  return { storage, db }
}

/**
 * The surface the backup code uses, over a real StorageKnex, the way the Electron bridge calls it:
 * arguments and results go through the structured clone that `ipcRenderer.invoke` applies, so a
 * `Date` (`since`) and a typed array keep their types and a class instance would lose them.
 */
function backupStorageOf(storage: StorageKnex): BackupStorage {
  const bridge = async <T>(fn: (...args: any[]) => Promise<T>, ...args: unknown[]): Promise<T> => structuredClone(await fn.apply(storage, structuredClone(args)))
  return {
    makeAvailable: async () => structuredClone(await storage.makeAvailable()) as any,
    getSyncChunk: args => bridge(storage.getSyncChunk, args) as any,
    processSyncChunk: (args, chunk) => bridge(storage.processSyncChunk, args, chunk) as any,
    findOrInsertUser: key => bridge(storage.findOrInsertUser, key) as any,
    findOrInsertSyncStateAuth: (auth, key, name) => bridge(storage.findOrInsertSyncStateAuth, auth, key, name) as any,
    hasTransactions: async () => (await bridge(storage.findTransactions, { partial: {}, paged: { limit: 1, offset: 0 }, noRawTx: true })).length > 0,
    findProvenTxReqs: args => bridge(storage.findProvenTxReqs, args) as any,
    findProvenTxs: args => bridge(storage.findProvenTxs, args) as any,
    updateProvenTxReqWithNewProvenTx: args => bridge(storage.updateProvenTxReqWithNewProvenTx, args) as any
  }
}

afterAll(async () => {
  await Promise.all(openDbs.map(db => db.destroy().catch(() => undefined)))
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

const view = async (storage: StorageKnex, userId: number) => {
  const txs = await storage.findTransactions({ partial: { userId } })
  const outs = await storage.findOutputs({ partial: { userId } })
  const baskets = await storage.findOutputBaskets({ partial: { userId } })
  return {
    txs: txs.map(t => `${t.txid}|${t.status}|${t.satoshis}|${t.isOutgoing}|${(t.rawTx ?? []).join(',')}`).sort(),
    outs: outs.map(o => `${o.txid}|${o.vout}|${o.satoshis}|${o.spendable}|${o.change}|${o.type}`).sort(),
    baskets: baskets.map(b => b.name).sort()
  }
}

describe.skipIf(!sqliteAvailable)('backup round trip on real wallet databases', () => {
  test('push, then restore into a fresh database: the wallet sees the same history', async () => {
    setKeyValueStore(memoryStore())
    const server = new FakeBackupServer()
    const source = await openWalletDb('source')
    const { user } = await source.storage.findOrInsertUser(identityKey)
    const baskets = await seedBaskets(source.storage, user.userId, ['default', 'tokens'])
    // Every record at ONE instant: the case that needs offsets within a `since` window.
    const txIds = await seedTransactions(source.storage, user.userId, 450)
    await seedOutputs(source.storage, user.userId, 450, baskets, txIds)
    // some real transaction bytes, so the byte columns travel too
    const raw = Array.from({ length: 180 }, (_, i) => (i * 13 + 7) % 256)
    await source.db('transactions').where({ transactionId: txIds[0] }).update({ rawTx: Buffer.from(raw) })

    const push = () => pushOnce({ storage: backupStorageOf(source.storage), primaryKey: primary, chain, identityKey, client: server.asClient(), deviceId: DEVICE })
    let pushed = 0
    for (let i = 0; i < 12; i++) pushed += (await push()).pushed
    expect(pushed).toBeGreaterThanOrEqual(3) // 450 transactions and 450 outputs do not fit one chunk of 200
    // nothing is left: the next pass reads an empty chunk
    expect(await push()).toMatchObject({ pushed: 0, windowClosed: true })

    const target = await openWalletDb('target')
    const result = await restoreOnImport({ storage: backupStorageOf(target.storage), primaryKey: primary, chain, identityKey, client: server.asClient() })
    expect(result.restored).toBe(true)
    expect(result.chunks).toBe(pushed)
    const { user: restoredUser } = await target.storage.findOrInsertUser(identityKey)
    const before = await view(source.storage, user.userId)
    const after = await view(target.storage, restoredUser.userId)
    expect(after.txs).toHaveLength(450)
    expect(after).toEqual(before)
    expect(after.txs.some(t => t.endsWith(raw.join(',')))).toBe(true)
  })

  test('a change after the first backup is sent as a delta and restores with it', async () => {
    setKeyValueStore(memoryStore())
    const server = new FakeBackupServer()
    const source = await openWalletDb('source2')
    const { user } = await source.storage.findOrInsertUser(identityKey)
    await seedTransactions(source.storage, user.userId, 30)
    const push = () => pushOnce({ storage: backupStorageOf(source.storage), primaryKey: primary, chain, identityKey, client: server.asClient(), deviceId: DEVICE })
    for (let i = 0; i < 4; i++) await push()
    const cursor = await loadCursor(chain === 'test' ? 'test' : 'main', backupPseudonym(primary, 'test'), DEVICE)
    expect(cursor.since).toBeDefined()
    const appendsBefore = server.appends

    // a later change: one status update, stamped after the closed window
    await new Promise(resolve => setTimeout(resolve, 5))
    await source.storage.updateTransaction(1, { status: 'failed' } as any)
    for (let i = 0; i < 4; i++) await push()
    expect(server.appends).toBe(appendsBefore + 1)

    const target = await openWalletDb('target2')
    const result = await restoreOnImport({ storage: backupStorageOf(target.storage), primaryKey: primary, chain, identityKey, client: server.asClient() })
    expect(result).toMatchObject({ restored: true, verified: true })
    const { user: restoredUser } = await target.storage.findOrInsertUser(identityKey)
    expect(await view(target.storage, restoredUser.userId)).toEqual(await view(source.storage, user.userId))
  })
})
