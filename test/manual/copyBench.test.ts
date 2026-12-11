/**
 * How long a copy takes for a big wallet (dev only). Seeds a storage that looks like a heavy
 * wallet (transactions with their raw bytes, proofs with merkle paths, two outputs each, labels,
 * certificates with fields), then times, with the real toolbox on both sides:
 *  - a live copy over the real protocol (Noise, parts) in memory, into an empty storage;
 *  - the file path: reading every chunk, sealing, opening, replaying.
 * Network time isn't included (in-memory pipes); bytes on the wire are reported so it can be
 * estimated. Needs Electron's Node (better-sqlite3):
 *   BENCH_TX=20000 ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *     --config vitest.config.electron.ts test/manual/copyBench.test.ts
 * Results go to /tmp/dmg-build/bench2.log.
 */
import { it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { KnexMigrations, StorageKnex, WalletStorageManager } from '@bsv/wallet-toolbox'
import { secp256k1Suite, webCryptoAead } from '../../src/lib/services/walletCopy/suite'
import { acceptAsResponder, connectAsInitiator, makeInvite, type FramePipe } from '../../src/lib/services/walletCopy/protocol'
import { runReceiver, runSender } from '../../src/lib/services/walletCopy/session'
import { openCopyFile, readAllChunks, replayReader, sealCopyFile } from '../../src/lib/services/walletCopy/copyFile'

const require = createRequire(import.meta.url)
const N = Number(process.env.BENCH_TX || 20000)
const log = (m: string) => { fs.appendFileSync('/tmp/dmg-build/bench2.log', m + '\n') }
const IDENTITY = '02' + 'ab'.repeat(32)

async function storageAt (file: string, sik: string) {
  const knex = require('knex')({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true, pool: { afterCreate: (c: any, cb: any) => { c.pragma('journal_mode = WAL'); cb(null, c) } } })
  await knex.migrate.latest({ migrationSource: new KnexMigrations('main', path.basename(file), sik, 10000) })
  const storage = new StorageKnex({ knex, chain: 'main', feeModel: { model: 'sat/kb', value: 100 }, commissionSatoshis: 0 })
  const settings = await storage.makeAvailable()
  return { knex, storage, settings }
}

async function seed (knex: any, userId: number) {
  const now = new Date().toISOString()
  const bytes = (n: number) => crypto.randomBytes(n)
  const basketIds: number[] = []
  for (const name of ['default', 'tokens', 'collectibles', 'app-data']) basketIds.push((await knex('output_baskets').where({ userId, name }).first())?.basketId ?? (await knex('output_baskets').insert({ created_at: now, updated_at: now, userId, name, numberOfDesiredUTXOs: 6, minimumDesiredUTXOValue: 10000, isDeleted: 0 }))[0])
  const labelIds: number[] = []
  for (let i = 0; i < 40; i++) labelIds.push((await knex('tx_labels').insert({ created_at: now, updated_at: now, userId, label: `label-${i}`, isDeleted: 0 }))[0])
  for (let start = 0; start < N; start += 400) {
    const end = Math.min(N, start + 400)
    const proofs: any[] = []; const txs: any[] = []
    for (let i = start; i < end; i++) {
      const txid = crypto.createHash('sha256').update(`tx${i}`).digest('hex')
      if (i % 10 !== 0) proofs.push({ created_at: now, updated_at: now, txid, height: 800000 + Math.floor(i / 50), index: i % 3000, merklePath: bytes(900), rawTx: bytes(600), blockHash: bytes(32).toString('hex'), merkleRoot: bytes(32).toString('hex') })
      txs.push({ created_at: now, updated_at: now, userId, status: i % 10 ? 'completed' : 'unproven', reference: crypto.randomBytes(9).toString('base64'), isOutgoing: i % 2, satoshis: 1000 + i, description: `Payment ${i} for something`, txid, version: 1, lockTime: 0, rawTx: i % 10 ? null : bytes(600) })
    }
    const proofIds: Record<string, number> = {}
    for (const p of proofs) proofIds[p.txid] = (await knex('proven_txs').insert(p))[0]
    for (const t of txs) t.provenTxId = proofIds[t.txid] ?? null
    const ids: number[] = []
    for (const t of txs) ids.push((await knex('transactions').insert(t))[0])
    const outputs: any[] = []; const maps: any[] = []
    ids.forEach((transactionId, k) => {
      const i = start + k
      for (let vout = 0; vout < 2; vout++) outputs.push({ created_at: now, updated_at: now, userId, transactionId, basketId: basketIds[(i + vout) % basketIds.length], spendable: vout === 0 ? 1 : 0, change: vout, vout, satoshis: 500 + i, providedBy: 'you', purpose: 'change', type: 'P2PKH', txid: txs[k].txid, lockingScript: bytes(25), outputDescription: 'output', scriptLength: 25, scriptOffset: 0 })
      maps.push({ created_at: now, updated_at: now, txLabelId: labelIds[i % labelIds.length], transactionId, isDeleted: 0 })
    })
    for (let o = 0; o < outputs.length; o += 200) await knex('outputs').insert(outputs.slice(o, o + 200))
    for (let o = 0; o < maps.length; o += 200) await knex('tx_labels_map').insert(maps.slice(o, o + 200))
  }
  for (let c = 0; c < 200; c++) {
    const certificateId = (await knex('certificates').insert({ created_at: now, updated_at: now, userId, type: bytes(32).toString('base64'), serialNumber: bytes(32).toString('base64'), certifier: '02' + bytes(32).toString('hex'), subject: IDENTITY, revocationOutpoint: bytes(32).toString('hex') + '.0', signature: bytes(70).toString('hex'), isDeleted: 0 }))[0]
    for (const f of ['name', 'email', 'phone']) await knex('certificate_fields').insert({ created_at: now, updated_at: now, userId, certificateId, fieldName: f, fieldValue: bytes(48).toString('base64'), masterKey: bytes(48).toString('base64') })
  }
}

function pipePair (count: { bytes: number, frames: number }): [FramePipe, FramePipe] {
  const make = (inbox: Uint8Array[], waiters: Array<(f: Uint8Array) => void>, peer: { inbox: Uint8Array[], waiters: Array<(f: Uint8Array) => void> }): FramePipe => ({
    async send (f) { count.bytes += f.length + 4; count.frames++; const w = peer.waiters.shift(); if (w) w(f); else peer.inbox.push(f) },
    next: async () => inbox.shift() ?? await new Promise(resolve => waiters.push(resolve)),
    close () {},
  })
  const a = { inbox: [] as Uint8Array[], waiters: [] as Array<(f: Uint8Array) => void> }
  const b = { inbox: [] as Uint8Array[], waiters: [] as Array<(f: Uint8Array) => void> }
  return [make(a.inbox, a.waiters, b), make(b.inbox, b.waiters, a)]
}

const count = async (knex: any, table: string) => Number((await knex(table).count({ n: '*' }))[0].n)

it.skipIf(!process.env.BENCH_TX)('copy a big wallet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copy-bench-'))
  const t0 = Date.now()
  const src = await storageAt(path.join(dir, 'desktop.db'), '03' + 'cd'.repeat(32))
  const { user } = await src.storage.findOrInsertUser(IDENTITY)
  await seed(src.knex, user.userId)
  const dbSize = fs.statSync(path.join(dir, 'desktop.db')).size + (fs.existsSync(path.join(dir, 'desktop.db-wal')) ? fs.statSync(path.join(dir, 'desktop.db-wal')).size : 0)
  log(`\n== ${N} transactions (page ${process.env.BENCH_PAGE || 'default'}): seeded in ${((Date.now() - t0) / 1000).toFixed(1)} s; ${await count(src.knex, 'outputs')} outputs, ${await count(src.knex, 'proven_txs')} proofs, 200 certificates; database ${(dbSize / 1e6).toFixed(1)} MB`)

  // live: the real protocol in memory, into an empty storage
  const dst = await storageAt(path.join(dir, 'phone.db'), '03' + 'ef'.repeat(32))
  const suite = secp256k1Suite(webCryptoAead)
  const { invite, staticKeyPair } = makeInvite(suite, 'pull', 'Mac')
  const wire = { bytes: 0, frames: 0 }
  const [phonePipe, deskPipe] = pipePair(wire)
  const [rx, tx] = await Promise.all([connectAsInitiator(suite, phonePipe, invite, { name: 'p', platform: 'ios' }), acceptAsResponder(suite, deskPipe, invite, staticKeyPair, { name: 'd', platform: 'macos' })])
  let readMs = 0; let chunks = 0
  const t1 = Date.now()
  await Promise.all([
    runSender(tx, {
      approve: async () => true,
      offer: async () => ({ identityKey: IDENTITY, chain: 'main', profiles: [{ index: 0, name: 'main', identityKey: IDENTITY, settings: src.settings }], includes: [] }),
      mnemonic: async () => 'x',
      syncChunk: async (_p, args) => { const s = Date.now(); const big = Number(process.env.BENCH_PAGE || 0); const c = await src.storage.getSyncChunk((big ? { ...(args as any), maxItems: Math.max((args as any).maxItems ?? 0, big) } : args) as any); readMs += Date.now() - s; chunks++; return c },
      localBundle: async () => ({}),
    }),
    runReceiver(rx, {
      showCode: () => {}, confirmWallet: async () => true, createWallet: async () => {}, applyLocal: async () => {},
      syncProfile: async (profile, reader) => { const m = new WalletStorageManager(IDENTITY, dst.storage); await m.makeAvailable(); const r = await m.syncFromReader(IDENTITY, reader as any); return { inserts: r.inserts, updates: r.updates } },
    }),
  ])
  const liveMs = Date.now() - t1
  const ok = await count(dst.knex, 'outputs') === await count(src.knex, 'outputs') && await count(dst.knex, 'proven_txs') === await count(src.knex, 'proven_txs')
  log(`live copy: ${(liveMs / 1000).toFixed(1)} s total (${chunks} chunks; desktop reading ${(readMs / 1000).toFixed(1)} s, the rest is encryption, parts and the receiver writing); ${(wire.bytes / 1e6).toFixed(1)} MB in ${wire.frames} frames; complete: ${ok}`)
  for (const mbps of [5, 20]) log(`  + the network at ${mbps} MB/s: ~${(wire.bytes / 1e6 / mbps).toFixed(0)} s`)

  // the file path
  const t2 = Date.now()
  const all = await readAllChunks(args => src.storage.getSyncChunk(args as any), { identityKey: IDENTITY, fromStorageIdentityKey: src.settings.storageIdentityKey, toStorageIdentityKey: 'file' }, { maxItems: Number(process.env.BENCH_PAGE || 1000) })
  const t3 = Date.now()
  const key = crypto.randomBytes(32)
  const file = await sealCopyFile(webCryptoAead, key, { offer: { t: 'offer', identityKey: IDENTITY, chain: 'main', profiles: [{ index: 0, name: 'main', identityKey: IDENTITY, settings: src.settings }], includes: [], createdAt: 1 }, chunks: new Map([[0, all]]), bundle: null })
  const t4 = Date.now()
  const opened = await openCopyFile(webCryptoAead, key, file)
  const t5 = Date.now()
  const dst2 = await storageAt(path.join(dir, 'phone2.db'), '03' + '12'.repeat(32))
  const m2 = new WalletStorageManager(IDENTITY, dst2.storage); await m2.makeAvailable()
  await m2.syncFromReader(IDENTITY, replayReader(src.settings, opened.chunks.get(0)!) as any)
  const t6 = Date.now()
  log(`file: read ${((t3 - t2) / 1000).toFixed(1)} s (${all.length} chunks), seal ${((t4 - t3) / 1000).toFixed(1)} s, ${(file.length / 1e6).toFixed(1)} MB; open ${((t5 - t4) / 1000).toFixed(1)} s, replay ${((t6 - t5) / 1000).toFixed(1)} s; complete: ${await count(dst2.knex, 'outputs') === await count(src.knex, 'outputs')}`)
  for (const s of [src, dst, dst2]) await s.knex.destroy()
  fs.rmSync(dir, { recursive: true, force: true })
}, 3_600_000)
