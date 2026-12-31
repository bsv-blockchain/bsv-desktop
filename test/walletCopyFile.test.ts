/**
 * Copy with a file (src/lib/services/walletCopy/copyFile.ts, docs/copy-to-phone.md §5.3).
 *
 * - The container: what's sealed opens with the same key, in order; a wrong key, a changed byte,
 *   a dropped or reordered frame, or a file cut short is refused.
 * - The records, end to end through the real wallet toolbox: a desktop storage with baskets,
 *   transactions, labels and outputs is read into chunks (small pages, so there are several),
 *   sealed into a file, opened, and replayed into an empty storage with the toolbox's own
 *   syncFromReader. The copy has everything the original has.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, describe, expect, it } from 'vitest'
import { KnexMigrations, StorageKnex, WalletStorageManager } from '@bsv/wallet-toolbox'
import { CopyFileError, openCopyFile, readAllChunks, replayReader, sealCopyFile, type CopyFileContents } from '../src/lib/services/walletCopy/copyFile'
import { webCryptoAead } from '../src/lib/services/walletCopy/suite'
import { randomBytes } from '../src/lib/services/walletCopy/protocol'
import { createTestDb } from './helpers/create-test-db'
import { seedBaskets, seedOutputs, seedTransactions, seedTxLabels } from './helpers/seed-data'

const require = createRequire(import.meta.url)

async function sqliteWorks (): Promise<boolean> {
  try {
    const probe = require('knex')({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
    await probe.raw('SELECT 1'); await probe.destroy(); return true
  } catch (error) {
    if (process.env.CI) throw error
    return false
  }
}

const offer = (profiles = [0, 1]): CopyFileContents['offer'] => ({
  t: 'offer', identityKey: '02'.padEnd(66, '1'), chain: 'main', includes: ['records'], createdAt: 1,
  profiles: profiles.map(index => ({ index, name: `p${index}`, identityKey: '02'.padEnd(66, String(index)), settings: { storageIdentityKey: 's' } })),
})

describe('copy file: the container', () => {
  const key = randomBytes(32)
  const contents: CopyFileContents = { offer: offer(), chunks: new Map([[0, [{ a: 1 }, { a: 2 }]], [1, [{ b: 'x'.repeat(5000) }]]]), bundle: { notes: 1 } }

  it('opens what it sealed', async () => {
    const opened = await openCopyFile(webCryptoAead, key, await sealCopyFile(webCryptoAead, key, contents))
    expect(opened.offer.profiles.map(p => p.index)).toEqual([0, 1])
    expect(opened.chunks.get(0)).toEqual([{ a: 1 }, { a: 2 }])
    expect(opened.chunks.get(1)).toEqual([{ b: 'x'.repeat(5000) }])
    expect(opened.bundle).toEqual({ notes: 1 })
  })

  it('refuses a wrong key, a changed byte, a missing or swapped frame, and a file cut short', async () => {
    const file = await sealCopyFile(webCryptoAead, key, contents)
    const reason = async (bytes: Uint8Array, k = key) => { try { await openCopyFile(webCryptoAead, k, bytes); return 'opened' } catch (e) { return (e as CopyFileError).reason } }

    expect(await reason(file, randomBytes(32))).toBe('wrong-key')
    expect(await reason(new TextEncoder().encode('hello'))).toBe('not-a-copy')
    const changed = file.slice(); changed[changed.length - 20] ^= 1
    expect(await reason(changed)).toBe('damaged')
    expect(await reason(file.subarray(0, file.length - 10))).toBe('damaged')

    // split into frames, then drop one or swap two
    const frames: Uint8Array[] = []
    for (let at = 8; at < file.length;) { const n = new DataView(file.buffer, file.byteOffset + at).getUint32(0); frames.push(file.subarray(at, at + 4 + n)); at += 4 + n }
    const join = (list: Uint8Array[]) => { const out = new Uint8Array(8 + list.reduce((s, f) => s + f.length, 0)); out.set(file.subarray(0, 8)); let at = 8; for (const f of list) { out.set(f, at); at += f.length } return out }
    expect(await reason(join(frames))).toBe('opened')
    expect(await reason(join([frames[0], ...frames.slice(2)]))).toBe('damaged')
    expect(await reason(join([frames[0], frames[2], frames[1], ...frames.slice(3)]))).toBe('damaged')
    expect(await reason(join(frames.slice(0, -1)))).toBe('damaged') // no `done`
  })
})

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bsv-copy-file-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe.skipIf(!(await sqliteWorks()))('copy file: the records, through the wallet toolbox', () => {
  it('a storage replayed from the file has everything the original has', async () => {
    const source = await createTestDb()
    try {
      const baskets = await seedBaskets(source.storage, source.userId, ['default', 'tokens', 'collectibles'])
      const txs = await seedTransactions(source.storage, source.userId, 41)
      await seedTxLabels(source.storage, source.userId, txs, ['coffee', 'rent'])
      await seedOutputs(source.storage, source.userId, 60, baskets, txs)
      const sourceSettings = source.storage.getSettings()

      // the receiver: an empty storage of its own (its own storage identity), for the same wallet
      const knex = require('knex')({ client: 'better-sqlite3', connection: { filename: path.join(tmp, 'phone.db') }, useNullAsDefault: true })
      await knex.migrate.latest({ migrationSource: new KnexMigrations('test', 'phone', '03'.padEnd(66, 'c'), 10000) })
      const target = new StorageKnex({ knex, chain: 'test', feeModel: { model: 'sat/kb', value: 100 }, commissionSatoshis: 0 })
      const targetSettings = await target.makeAvailable()
      try {
        const chunks = await readAllChunks(args => source.storage.getSyncChunk(args as any), {
          identityKey: source.identityKey, fromStorageIdentityKey: sourceSettings.storageIdentityKey, toStorageIdentityKey: targetSettings.storageIdentityKey,
        }, { maxItems: 25 })
        expect(chunks.length).toBeGreaterThan(3)

        const key = randomBytes(32)
        const file = await sealCopyFile(webCryptoAead, key, { offer: offer([0]), chunks: new Map([[0, chunks]]), bundle: null })
        const opened = await openCopyFile(webCryptoAead, key, file)

        const manager = new WalletStorageManager(source.identityKey, target)
        await manager.makeAvailable()
        const result = await manager.syncFromReader(source.identityKey, replayReader(sourceSettings, opened.chunks.get(0)!))
        expect(result.inserts).toBeGreaterThan(0)

        const count = async (db: any, table: string) => Number((await db(table).count({ n: '*' }))[0].n)
        for (const table of ['output_baskets', 'transactions', 'outputs', 'tx_labels', 'tx_labels_map']) {
          expect([table, await count(knex, table)]).toEqual([table, await count(source.db, table)])
        }
        // copying the same file again changes nothing
        const again = await manager.syncFromReader(source.identityKey, replayReader(sourceSettings, opened.chunks.get(0)!))
        expect(again.inserts).toBe(0)
        expect(await count(knex, 'outputs')).toBe(await count(source.db, 'outputs'))
      } finally { await knex.destroy() }
    } finally { await source.cleanup() }
  }, 60_000)
})
