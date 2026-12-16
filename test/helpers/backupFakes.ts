/**
 * Fakes for the backup cache tests: an in-memory backup service (the same rules as the real
 * one: contiguous sequence numbers, a 409 on a conflict, one account per pseudonym) and an
 * in-memory wallet database that pages like the toolbox's `getSyncChunk`.
 */
import { Hash, Utils } from '@bsv/sdk'
import { BackupHttpError, ERR_SEQ_CONFLICT, type BackupClient, type DeviceSummary, type LogEntry } from '../../src/lib/services/backupCache/client'

interface StoredBlob { bytes: Uint8Array; sha256: string; prevSha256?: string; createdAt: string }

export class FakeBackupServer {
  /** deviceId -> generation -> seq -> blob */
  readonly log = new Map<string, Map<number, StoredBlob[]>>()
  appends = 0
  failNextAppend: Error | undefined
  maxBlobBytes = 200 * 1024 * 1024

  asClient(): BackupClient {
    const server = this
    return {
      async limits() { return { maxBlobBytes: server.maxBlobBytes, maxBodyBytes: server.maxBlobBytes, serverIdentityKey: '02' + '11'.repeat(32) } },
      async append(deviceId: string, generation: number, seq: number, prevSha256: string | undefined, body: Uint8Array | number[]) {
        if (server.failNextAppend) { const e = server.failNextAppend; server.failNextAppend = undefined; throw e }
        const bytes = Array.isArray(body) ? new Uint8Array(body) : body
        const gens = server.log.get(deviceId) ?? new Map<number, StoredBlob[]>()
        const blobs = gens.get(generation) ?? []
        if (seq !== blobs.length + 1) throw new BackupHttpError(409, ERR_SEQ_CONFLICT, 'sequence conflict')
        const sha256 = Utils.toHex(Hash.sha256(Array.from(bytes)))
        blobs.push({ bytes, sha256, prevSha256, createdAt: new Date().toISOString() })
        gens.set(generation, blobs)
        server.log.set(deviceId, gens)
        server.appends++
        return { seq, sha256, size: bytes.length }
      },
      async manifest(): Promise<DeviceSummary[]> {
        const out: DeviceSummary[] = []
        for (const [deviceId, gens] of server.log) {
          for (const [generation, blobs] of gens) {
            const head = blobs[blobs.length - 1]
            out.push({ deviceId, generation, headSeq: blobs.length, headSha256: head.sha256, totalBytes: blobs.reduce((n, b) => n + b.bytes.length, 0), updatedAt: head.createdAt })
          }
        }
        return out
      },
      async index(deviceId: string, generation: number, from = 1, limit = 500): Promise<LogEntry[]> {
        const blobs = server.log.get(deviceId)?.get(generation) ?? []
        return blobs.slice(from - 1, from - 1 + limit).map((b, i) => ({ seq: from + i, sha256: b.sha256, prevSha256: b.prevSha256, size: b.bytes.length, createdAt: b.createdAt }))
      },
      async blob(deviceId: string, generation: number, seq: number) {
        const b = server.log.get(deviceId)?.get(generation)?.[seq - 1]
        if (!b) throw new BackupHttpError(404, 'ERR_BLOB_NOT_FOUND', 'no such blob')
        return b.bytes
      },
      async pruneGeneration() { /* not needed */ },
      async deleteAccount() {
        let deleted = 0
        for (const gens of server.log.values()) for (const blobs of gens.values()) deleted += blobs.length
        server.log.clear()
        return { deleted }
      }
    } as unknown as BackupClient
  }
}

const ENTITIES = ['provenTxs', 'provenTxReqs', 'outputBaskets', 'txLabels', 'outputTags', 'transactions', 'txLabelMaps', 'commissions', 'outputs', 'outputTagMaps', 'certificates', 'certificateFields'] as const
const OFFSET_NAME: Record<string, string> = { provenTx: 'provenTxs', provenTxReq: 'provenTxReqs', outputBasket: 'outputBaskets', txLabel: 'txLabels', outputTag: 'outputTags', transaction: 'transactions', txLabelMap: 'txLabelMaps', commission: 'commissions', output: 'outputs', outputTagMap: 'outputTagMaps', certificate: 'certificates', certificateField: 'certificateFields' }

/** A wallet database in memory. Records of `transactions` and `outputs` page like the toolbox's `getSyncChunk`. */
export class FakeWalletDb {
  settings = { storageIdentityKey: 'db' + 'a'.repeat(62), storageName: 'fake', chain: 'test' }
  tables: Record<string, any[]> = Object.fromEntries(ENTITIES.map(name => [name, []]))
  chunkReads = 0
  processed: any[] = []
  users = new Map<string, number>()
  failReads: Error | undefined
  reads: any[] = []

  addTransaction(id: number, updatedAt: string, extra: Record<string, unknown> = {}): void {
    this.tables.transactions.push({ transactionId: id, txid: id.toString(16).padStart(64, '0'), status: 'completed', rawTx: Array.from({ length: 100 }, (_, i) => (i + id) % 256), created_at: new Date(updatedAt), updated_at: new Date(updatedAt), ...extra })
  }

  storage() {
    const db = this
    return {
      makeAvailable: async () => db.settings,
      async getSyncChunk(args: any) {
        if (db.failReads) throw db.failReads
        db.chunkReads++
        db.reads.push(args)
        const since = args.since instanceof Date ? args.since.getTime() : undefined
        const offsets: Record<string, number> = {}
        for (const o of args.offsets ?? []) offsets[OFFSET_NAME[o.name] ?? o.name] = o.offset
        const chunk: any = { fromStorageIdentityKey: args.fromStorageIdentityKey, toStorageIdentityKey: args.toStorageIdentityKey, userIdentityKey: args.identityKey }
        let budget = args.maxItems ?? 1000
        for (const name of ENTITIES) {
          const rows = db.tables[name].filter(r => since == null || r.updated_at.getTime() >= since).sort((a, b) => a.updated_at.getTime() - b.updated_at.getTime())
          const take = rows.slice(offsets[name] ?? 0, (offsets[name] ?? 0) + budget)
          budget -= take.length
          chunk[name] = take
        }
        return chunk
      },
      async processSyncChunk(_args: any, chunk: any) {
        const empty = ENTITIES.every(name => (chunk[name]?.length ?? 0) === 0)
        if (!empty) {
          db.processed.push(chunk)
          for (const name of ENTITIES) for (const row of chunk[name] ?? []) {
            const existing = db.tables[name].findIndex(r => JSON.stringify(r) === JSON.stringify(row))
            if (existing < 0) db.tables[name].push(row)
          }
        }
        return { done: empty }
      },
      async findOrInsertUser(identityKey: string) { if (!db.users.has(identityKey)) db.users.set(identityKey, db.users.size + 1); return { user: { userId: db.users.get(identityKey)! } } },
      async findOrInsertSyncStateAuth() { return {} },
      async hasTransactions() { return db.tables.transactions.length > 0 },
      async findProvenTxReqs() { return [] },
      async findProvenTxs() { return [] },
      async updateProvenTxReqWithNewProvenTx() { return {} }
    }
  }
}
