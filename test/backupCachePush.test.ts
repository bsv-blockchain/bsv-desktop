/**
 * The push cursor and one push pass, against an in-memory service and wallet database.
 * (The paging rules of the real toolbox are checked on real SQLite in backupCacheSqlite.test.ts.)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { BackupHttpError, ERR_SEQ_CONFLICT } from '../src/lib/services/backupCache/client'
import { decodeEntry } from '../src/lib/services/backupCache/codec'
import { GENERATION_CHUNK_THRESHOLD, cursorKey } from '../src/lib/services/backupCache/constants'
import { freshCursor, loadCursor, saveCursor, clearCursorsForPseudonym } from '../src/lib/services/backupCache/cursor'
import { backupPseudonym, deriveBackupWallet } from '../src/lib/services/backupCache/derive'
import { resetDeviceIdCache, getDeviceId } from '../src/lib/services/backupCache/deviceId'
import { getKeyValueStore, memoryStore, setKeyValueStore } from '../src/lib/services/backupCache/kvStore'
import { isBackupPushEnabled, setBackupPushEnabled } from '../src/lib/services/backupCache/preference'
import { pushOnce } from '../src/lib/services/backupCache/push'
import { getBackupUploadState } from '../src/lib/services/backupCache/status'
import { FakeBackupServer, FakeWalletDb } from './helpers/backupFakes'

const primary = new PrivateKey(1).toArray('be', 32)
const identityKey = new PrivateKey(primary).toPublicKey().toString()
const pseudonym = backupPseudonym(primary, 'main')
const DEVICE = '0123456789abcdef0123456789abcdef'

let server: FakeBackupServer
let db: FakeWalletDb
const pass = () => pushOnce({ storage: db.storage() as any, primaryKey: primary, chain: 'main', identityKey, client: server.asClient(), deviceId: DEVICE })

beforeEach(() => {
  setKeyValueStore(memoryStore())
  resetDeviceIdCache()
  server = new FakeBackupServer()
  db = new FakeWalletDb()
})

describe('device id, opt-out and status', () => {
  it('makes a 32 hex device id once and keeps it', async () => {
    const id = await getDeviceId()
    expect(id).toMatch(/^[a-f0-9]{32}$/)
    resetDeviceIdCache()
    expect(await getDeviceId()).toBe(id)
  })

  it('is on unless the person turned it off, per profile', async () => {
    const other = '02' + 'cd'.repeat(32)
    expect(await isBackupPushEnabled(identityKey)).toBe(true)
    await setBackupPushEnabled(false, identityKey)
    expect(await isBackupPushEnabled(identityKey)).toBe(false)
    expect(await isBackupPushEnabled(other)).toBe(true)
    await setBackupPushEnabled(true, identityKey)
    expect(await isBackupPushEnabled(identityKey)).toBe(true)
  })

  it('reports an upload only for this pseudonym', async () => {
    expect((await getBackupUploadState('main', pseudonym, identityKey)).uploaded).toBe(false)
    await saveCursor('main', pseudonym, DEVICE, { ...freshCursor(), seq: 3, lastPushAt: 1234 })
    await saveCursor('main', '02' + 'ee'.repeat(32), DEVICE, { ...freshCursor(), seq: 9 })
    const state = await getBackupUploadState('main', pseudonym, identityKey)
    expect(state).toEqual({ enabled: true, uploaded: true, lastUploadAt: 1234 })
  })
})

describe('push cursor', () => {
  it('starts fresh, and survives a corrupt value', async () => {
    expect((await loadCursor('main', pseudonym, DEVICE)).seq).toBe(0)
    getKeyValueStore().setItem(cursorKey('main', pseudonym, DEVICE), '{not json')
    expect((await loadCursor('main', pseudonym, DEVICE)).generation).toBe(1)
  })

  it('clears every cursor of one pseudonym and no other', async () => {
    await saveCursor('main', pseudonym, 'a'.repeat(32), freshCursor())
    await saveCursor('main', pseudonym, 'b'.repeat(32), freshCursor())
    await saveCursor('main', '02' + 'ee'.repeat(32), 'a'.repeat(32), freshCursor())
    await clearCursorsForPseudonym('main', pseudonym)
    expect((await loadCursor('main', pseudonym, 'a'.repeat(32))).seq).toBe(0)
    const kept = await loadCursor('main', '02' + 'ee'.repeat(32), 'a'.repeat(32))
    expect(kept.chunksInGeneration).toBe(0)
    expect(getKeyValueStore().keys().filter(k => k.startsWith('backupCursor-main-02ee'))).toHaveLength(1)
  })
})
describe('one push pass', () => {
  it('sends nothing for an empty wallet, and closes the window', async () => {
    const result = await pass()
    expect(result).toMatchObject({ pushed: 0, windowClosed: true })
    expect(server.appends).toBe(0)
  })

  it('appends one encrypted chunk, then nothing new', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    db.addTransaction(2, '2026-01-01T00:00:01.000Z')
    expect(await pass()).toMatchObject({ pushed: 1 })
    expect(server.appends).toBe(1)
    // the server holds ciphertext only, readable with the backup key and nothing else
    const blob = Array.from(server.log.get(DEVICE)!.get(1)![0].bytes)
    const entry = await decodeEntry(deriveBackupWallet(primary, 'main'), blob, 'main')
    expect((entry.chunk as any).transactions).toHaveLength(2)
    expect(entry.position).toMatchObject({ deviceId: DEVICE, generation: 1, seq: 1 })
    // the next read is empty: the window closes and the cursor moves past what was sent
    expect(await pass()).toMatchObject({ pushed: 0, windowClosed: true })
    expect(server.appends).toBe(1)
    const cursor = await loadCursor('main', pseudonym, DEVICE)
    expect(cursor.since).toBe('2026-01-01T00:00:01.001Z')
    expect(cursor.seq).toBe(1)
    expect(cursor.initialChunkCount).toBe(1)
  })

  it('sends only what changed after the window closed, chained to the last blob', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    await pass(); await pass()
    db.addTransaction(2, '2026-01-02T00:00:00.000Z')
    expect(await pass()).toMatchObject({ pushed: 1 })
    const blobs = server.log.get(DEVICE)!.get(1)!
    expect(blobs).toHaveLength(2)
    expect(blobs[1].prevSha256).toBe(blobs[0].sha256)
    const entry = await decodeEntry(deriveBackupWallet(primary, 'main'), Array.from(blobs[1].bytes), 'main')
    expect((entry.chunk as any).transactions.map((t: any) => t.transactionId)).toEqual([2])
    // and carries a seal for the generation's initial snapshot
    expect(entry.seal).toMatchObject({ generation: 1, initialChunkCount: 1 })
  })

  it('pages a big window with offsets and loses nothing', async () => {
    for (let i = 1; i <= 450; i++) db.addTransaction(i, '2026-01-01T00:00:00.000Z') // one instant, many records
    let pushed = 0
    for (let i = 0; i < 6; i++) pushed += (await pass()).pushed
    expect(pushed).toBe(3) // 200 + 200 + 50
    const seen = new Set<number>()
    for (const blob of server.log.get(DEVICE)!.get(1)!) {
      const entry = await decodeEntry(deriveBackupWallet(primary, 'main'), Array.from(blob.bytes), 'main')
      for (const t of (entry.chunk as any).transactions) seen.add(t.transactionId)
    }
    expect(seen.size).toBe(450)
  })

  it('leaves the cursor alone when the upload fails, and retries the same chunk', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    server.failNextAppend = new Error('network down')
    await expect(pass()).rejects.toThrow('network down')
    expect((await loadCursor('main', pseudonym, DEVICE)).seq).toBe(0)
    expect(await pass()).toMatchObject({ pushed: 1 })
    expect((await loadCursor('main', pseudonym, DEVICE)).seq).toBe(1)
  })

  it('starts a new generation after a sequence conflict', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    server.failNextAppend = new BackupHttpError(409, ERR_SEQ_CONFLICT, 'conflict')
    expect(await pass()).toMatchObject({ pushed: 0 })
    expect((await loadCursor('main', pseudonym, DEVICE)).generation).toBe(2)
    expect(await pass()).toMatchObject({ pushed: 1 })
    expect(server.log.get(DEVICE)!.has(2)).toBe(true)
  })

  it('starts a new generation when the database file is not the one the cursor describes', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    await pass(); await pass()
    expect((await loadCursor('main', pseudonym, DEVICE)).generation).toBe(1)
    // a different file (deleted and recreated, or another wallet data file made active)
    db.settings = { ...db.settings, storageIdentityKey: 'db' + 'b'.repeat(62) }
    db.addTransaction(2, '2026-01-01T00:00:00.500Z')
    expect(await pass()).toMatchObject({ pushed: 1 })
    const cursor = await loadCursor('main', pseudonym, DEVICE)
    expect(cursor.generation).toBe(2)
    // a full snapshot again: both records, from the start
    const entry = await decodeEntry(deriveBackupWallet(primary, 'main'), Array.from(server.log.get(DEVICE)!.get(2)![0].bytes), 'main')
    expect((entry.chunk as any).transactions).toHaveLength(2)
  })

  it('rotates to a new generation once the current one is long, at a window boundary', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    await saveCursor('main', pseudonym, DEVICE, { ...freshCursor(), storageIdentityKey: db.settings.storageIdentityKey, chunksInGeneration: GENERATION_CHUNK_THRESHOLD, since: '2026-01-01T00:00:00.001Z', seq: GENERATION_CHUNK_THRESHOLD, prevSha256: 'a'.repeat(64), initialChunkCount: 1, initialHeadSha256: 'a'.repeat(64) })
    const result = await pass()
    expect(result).toMatchObject({ pushed: 0, windowClosed: true, rotated: true })
    expect((await loadCursor('main', pseudonym, DEVICE)).generation).toBe(2)
  })

  it('does not read the database when the person turned backup off', async () => {
    await setBackupPushEnabled(false, identityKey)
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    expect(await pass()).toMatchObject({ optedOut: true, pushed: 0 })
    expect(db.chunkReads).toBe(0)
    expect(server.appends).toBe(0)
    // turning it back on resumes from where the log stopped
    await setBackupPushEnabled(true, identityKey)
    expect(await pass()).toMatchObject({ pushed: 1 })
  })

  it('does not encrypt or send a chunk the server cannot take', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    server.maxBlobBytes = 10
    expect(await pass()).toMatchObject({ oversized: true, pushed: 0 })
    expect(server.appends).toBe(0)
    expect((await loadCursor('main', pseudonym, DEVICE)).seq).toBe(0)
  })

  it('starts a new generation when the clock moved back', async () => {
    db.addTransaction(1, '2026-01-01T00:00:00.000Z')
    await saveCursor('main', pseudonym, DEVICE, { ...freshCursor(), storageIdentityKey: db.settings.storageIdentityKey, maxObservedWallClock: '2999-01-01T00:00:00.000Z' })
    expect(await pass()).toMatchObject({ pushed: 1 })
    expect((await loadCursor('main', pseudonym, DEVICE)).generation).toBe(2)
  })
})
