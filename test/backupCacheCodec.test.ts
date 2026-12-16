/**
 * The encrypted chunk codec: a round trip, the byte packing, and compatibility with the
 * phone. `fixtures/backupCachePhone.json` holds blobs written by BSV Wallet's own codec
 * (core/backup/codec.ts, run on a throwaway key). The desktop must read them, and the blob
 * the desktop writes must have the same envelope.
 */
import { describe, expect, it } from 'vitest'
import { PrivateKey, Utils } from '@bsv/sdk'
import phone from './fixtures/backupCachePhone.json'
import { decodeChunk, decodeEntry, emptyChunk, encodeChunk, estimateEncodedBytes, isEmptyChunk } from '../src/lib/services/backupCache/codec'
import { deriveBackupWallet } from '../src/lib/services/backupCache/derive'

const primary = new PrivateKey(1).toArray('be', 32)
const wallet = deriveBackupWallet(primary, 'main')
const hex = (s: string) => Array.from(Buffer.from(s, 'hex'))
const bytes = (n: number, seed: number) => Array.from({ length: n }, (_, i) => (i * 7 + seed) % 256)

/** The same records the phone fixture was made from. */
const sample = () => ({
  fromStorageIdentityKey: 'a'.repeat(32),
  toStorageIdentityKey: '03078c66c5f14fdaab3ab1ec6ce0cd4efd736ad35afeed09826dff11e7ce1b1bdb',
  userIdentityKey: '02' + 'ab'.repeat(32),
  provenTxs: [{ provenTxId: 1, txid: 'f'.repeat(64), height: 800000, index: 3, merklePath: bytes(64, 1), rawTx: bytes(250, 2), blockHash: 'e'.repeat(64), merkleRoot: 'd'.repeat(64), created_at: new Date('2026-01-02T03:04:05.678Z'), updated_at: new Date('2026-01-02T03:04:05.678Z') }],
  provenTxReqs: [], outputBaskets: [{ basketId: 1, userId: 1, name: 'default', numberOfDesiredUTXOs: 6, minimumDesiredUTXOValue: 10000, isDeleted: false, created_at: new Date('2026-01-02T00:00:00.000Z'), updated_at: new Date('2026-01-02T00:00:00.000Z') }],
  txLabels: [], outputTags: [],
  transactions: [{ transactionId: 1, userId: 1, status: 'completed', reference: 'abc', isOutgoing: true, satoshis: -1234, description: 'test', version: 1, lockTime: 0, txid: 'f'.repeat(64), inputBEEF: bytes(120, 3), rawTx: bytes(250, 2), created_at: new Date('2026-01-02T03:04:05.678Z'), updated_at: new Date('2026-01-02T03:04:06.000Z') }],
  txLabelMaps: [], commissions: [], outputs: [{ outputId: 1, userId: 1, transactionId: 1, spendable: true, change: true, outputDescription: '', vout: 0, satoshis: 1000, providedBy: 'you', purpose: 'change', type: 'P2PKH', txid: 'f'.repeat(64), lockingScript: bytes(25, 9), scriptLength: 25, scriptOffset: 8, derivationPrefix: 'cHJl', derivationSuffix: 'c3Vm', created_at: new Date('2026-01-02T03:04:05.678Z'), updated_at: new Date('2026-01-02T03:04:06.000Z') }],
  outputTagMaps: [], certificates: [], certificateFields: []
})

describe('backup chunk codec', () => {
  it('round-trips a chunk, with bytes as number[] and dates as Date', async () => {
    const ct = await encodeChunk(wallet, sample() as any, 'main')
    const back: any = await decodeChunk(wallet, ct, 'main')
    expect(back).toEqual(sample())
    expect(back.provenTxs[0].created_at).toBeInstanceOf(Date)
    expect(Array.isArray(back.transactions[0].rawTx)).toBe(true)
  })

  it('keeps a short numeric array (ids) exactly as it was', async () => {
    const chunk: any = { ...sample(), transactions: [], outputs: [], provenTxs: [], outputBaskets: [], ids: [1, 2, 300, 4] }
    const back: any = await decodeChunk(wallet, await encodeChunk(wallet, chunk, 'main'), 'main')
    expect(back.ids).toEqual([1, 2, 300, 4])
  })

  it('passes a typed array that crossed the Electron bridge through as bytes', async () => {
    const raw = Uint8Array.from(bytes(100, 5))
    const chunk: any = { ...sample(), transactions: [{ ...sample().transactions[0], rawTx: raw }] }
    const back: any = await decodeChunk(wallet, await encodeChunk(wallet, chunk, 'main'), 'main')
    expect(back.transactions[0].rawTx).toEqual(Array.from(raw))
    expect(estimateEncodedBytes(chunk)).toBeGreaterThan(130)
  })

  it('refuses a blob labelled for another chain', async () => {
    const ct = await encodeChunk(wallet, sample() as any, 'main')
    // same key, wrong chain label: decrypt works only on the matching keyID, so rebuild with the main key under 'test'
    await expect(decodeChunk(wallet, ct, 'test')).rejects.toThrow()
  })

  it('carries an authenticated position, and reads it back', async () => {
    const position = { deviceId: '0123456789abcdef0123456789abcdef', generation: 2, seq: 1 }
    const entry = await decodeEntry(wallet, await encodeChunk(wallet, sample() as any, 'main', undefined, undefined, position), 'main')
    expect(entry.position).toEqual({ ...position, prevSha256: undefined })
  })

  it('treats an all-empty chunk as the end', () => {
    expect(isEmptyChunk(emptyChunk('a', 'b', 'c'))).toBe(true)
    expect(isEmptyChunk(sample() as any)).toBe(false)
  })
})

describe('compatibility with the phone codec', () => {
  it('reads a v2 blob the phone wrote', async () => {
    const entry = await decodeEntry(wallet, hex(phone.phoneV2), 'main')
    expect(entry.chunk).toEqual(sample())
    expect(entry.position).toEqual({ deviceId: phone.deviceId, generation: 1, seq: 1, prevSha256: undefined })
  })

  it('reads a legacy blob (no position) the phone wrote', async () => {
    const entry = await decodeEntry(wallet, hex(phone.phoneLegacy), 'main')
    expect(entry.chunk).toEqual(sample())
    expect(entry.position).toBeUndefined()
  })

  it('reads a blob that carries the phone-only appData, and drops nothing it needs', async () => {
    const entry = await decodeEntry(wallet, hex(phone.phoneAppData), 'main')
    expect(entry.chunk).toEqual(sample())
    expect(entry.appData?.localpayPending).toBe('[]')
    expect(entry.appData?.receiveIssuedDates).toEqual(['2026-01-01'])
  })

  it('writes the envelope the phone reads: a desktop blob decodes with the same wallet key and keyID', async () => {
    // The decrypted bytes are the phone envelope: { version, chain, chunk, position }.
    const position = { deviceId: phone.deviceId, generation: 1, seq: 1 }
    const ct = await encodeChunk(wallet, sample() as any, 'main', undefined, undefined, position)
    const { plaintext } = await wallet.decrypt({ ciphertext: ct, protocolID: [2, 'wallet backup log'], keyID: '1 main', counterparty: 'self' })
    const envelope = JSON.parse(Utils.toUTF8(plaintext))
    expect(Object.keys(envelope).sort()).toEqual(['chain', 'chunk', 'position', 'version'])
    expect(envelope.version).toBe(2)
    expect(envelope.chain).toBe('main')
    // bytes are tagged base64, exactly as the phone's serializer writes them
    expect(envelope.chunk.provenTxs[0].rawTx).toEqual({ $bsvBinary: 'base64', data: expect.any(String) })
  })
})
