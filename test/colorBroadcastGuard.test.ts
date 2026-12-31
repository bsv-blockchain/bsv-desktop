/**
 * Broadcast guard for 1Color transactions (contract §8.2): no transaction with
 * a BRC-162 output, and no descendant of one this wallet holds, reaches ARC
 * before the renderer has released it after `module.isSettled(txid)`.
 *
 * Stability cases pinned here:
 * - crash after `markHeld` and before parking: the journal entry exists, the
 *   drain releases it normally;
 * - crash after the release write and before the post: `.held` stays, so the
 *   next release redoes the post;
 * - double submit: two concurrent releases post once; a receipt internalized
 *   twice is held twice without error (markHeld is idempotent);
 * - multi-window: releases are serialized per namespace in main;
 * - stale cache: none, every journal read goes to disk;
 * - retry: a withheld req is reported `serviceError`, which raises its
 *   `attempts`; past the toolbox's unproven-attempts limit `TaskCheckForProofs`
 *   would fail a never-broadcast req as `invalid`. So every list call (each
 *   drain) re-parks a withheld req at `nosend`, where no task counts attempts,
 *   and attempts grow only in the window between a withhold and the next drain;
 * - children: a req withheld because an ancestor is held is parked the same
 *   way and un-parked once no ancestor is held any more;
 * - guard fault: a classifier or journal fault posts nothing.
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Beef, LockingScript, MerklePath, P2PKH, Transaction, UnlockingScript } from '@bsv/sdk'
import { OneColor } from '@bsv/templates'
import {
  ColorGuardJournal,
  createColorHeldSweeper,
  guardPostBeef,
  installColorBroadcastGuard,
  loadColorClassifier,
  registerColorGuardIpc,
  sweepColorGuard,
  txHasColorOutput
} from '../electron/colorBroadcastGuard.js'

const A = '02' + 'aa'.repeat(32)
const ID = 'ab'.repeat(32) + '_0'
const PKH = Array.from({ length: 20 }, (_, i) => i + 1)

let root: string
let journal: ColorGuardJournal
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bsv-desktop-color-guard-'))
  journal = new ColorGuardJournal({ root })
})
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

let nonce = 0
function mkTx (inputs: Array<{ txid: string, vout: number }>, outputs: LockingScript[]): Transaction {
  const tx = new Transaction()
  for (const i of inputs) {
    tx.addInput({ sourceTXID: i.txid, sourceOutputIndex: i.vout, unlockingScript: new UnlockingScript(), sequence: 0xffffffff })
  }
  for (const o of outputs) tx.addOutput({ lockingScript: o, satoshis: 1 })
  tx.lockTime = ++nonce
  return tx
}
const colorLock = (): LockingScript => new OneColor().lock(ID, 1500n, PKH)
const plainLock = (): LockingScript => new P2PKH().lock(PKH)
const fundingTxid = (): string => (++nonce).toString(16).padStart(64, '0')

// T: token tx (output 0 = 1Color, output 1 = BSV change). P: plain. C spends T:1.
function scenario () {
  const T = mkTx([{ txid: fundingTxid(), vout: 0 }], [colorLock(), plainLock()])
  const P = mkTx([{ txid: fundingTxid(), vout: 0 }], [plainLock()])
  const C = mkTx([{ txid: T.id('hex'), vout: 1 }], [plainLock()])
  return { T, P, C, t: T.id('hex'), p: P.id('hex'), c: C.id('hex') }
}

let nextTransactionId = 1
function mkReq (tx: Transaction, status = 'unsent', parents: Transaction[] = []) {
  const inputBeef = new Beef()
  for (const parent of parents) inputBeef.mergeTransaction(parent)
  const req: any = {
    txid: tx.id('hex'),
    rawTx: tx.toBinary(),
    status,
    attempts: 0,
    notify: { transactionIds: [nextTransactionId++] },
    inputBEEF: inputBeef.toBinary(),
    history: { notes: [] as any[] },
    addHistoryNote: vi.fn((n: any) => { req.history.notes.push(n) }),
    updateStorageDynamicProperties: vi.fn(async () => {})
  }
  return req
}

/** The network: records every BEEF and txid list it is handed. */
function mkArc () {
  const calls: Array<{ txids: string[], beefTxids: string[] }> = []
  const postBeef = vi.fn(async (beef: Beef, txids: string[]) => {
    calls.push({ txids: [...txids], beefTxids: beef.txs.map(t => t.txid) })
    return [{ name: 'FakeArc', status: 'success' as const, txidResults: txids.map(txid => ({ txid, status: 'success' as const })) }]
  })
  return { postBeef, calls, sawTxid: (txid: string) => calls.some(c => c.beefTxids.includes(txid) || c.txids.includes(txid)) }
}

/**
 * A StorageKnex stand-in. Its original `attemptToPostReqsToNetwork` does what the
 * toolbox does: merge every req's BEEF, post it through `getServices().postBeef`,
 * and report each txid's aggregate.
 */
function mkStorage (o: { txStatus?: Record<string, string>, reqRows?: any[], arc?: ReturnType<typeof mkArc> } = {}) {
  const arc = o.arc ?? mkArc()
  const services: any = { postBeef: arc.postBeef }
  const statusByTransactionId = new Map<number, string>()
  const storage: any = {
    services,
    arc,
    reqRows: o.reqRows ?? [],
    setTxStatus (req: any, status: string) { statusByTransactionId.set(req.notify.transactionIds[0], status) },
    getServices: () => services,
    findTransactions: vi.fn(async ({ partial }: any) => {
      const status = statusByTransactionId.get(partial.transactionId)
      return status === undefined ? [] : [{ transactionId: partial.transactionId, status }]
    }),
    findProvenTxReqs: vi.fn(async ({ partial, status }: any) => storage.reqRows.filter((r: any) =>
      (partial?.txid === undefined || r.txid === partial.txid) &&
      (status === undefined || status.includes(r.status))))
  }
  const original = vi.fn(async (reqs: any[], _trx?: unknown, _logger?: unknown) => {
    const beef = new Beef()
    const invalid: any[] = []
    const valid: any[] = []
    for (const req of reqs) {
      try {
        beef.mergeBeef(req.inputBEEF)
        beef.mergeRawTx(req.rawTx)
        valid.push(req)
      } catch {
        invalid.push({ txid: req.txid, req, status: 'invalid' })
      }
    }
    if (valid.length === 0) return { status: 'success', details: invalid, log: '' }
    const rs = await storage.getServices().postBeef(beef, valid.map(r => r.txid))
    const details = valid.map(req => {
      const results = rs.flatMap((r: any) => r.txidResults.filter((t: any) => t.txid === req.txid))
      const status = results.some((t: any) => t.status === 'success') ? 'success' : 'serviceError'
      if (status === 'success') req.status = 'unmined'
      else req.status = 'sending'
      return { txid: req.txid, req, status }
    })
    return { status: 'success', details: [...details, ...invalid], log: '' }
  })
  storage.attemptToPostReqsToNetwork = original
  storage.original = original
  return storage
}

const notifyHeld = vi.fn()
async function guarded (storage: any) {
  notifyHeld.mockReset()
  const classify = () => loadColorClassifier()
  guardPostBeef(storage.services, { identityKey: A, chain: 'test', journal, classify, storage })
  installColorBroadcastGuard(storage, { identityKey: A, chain: 'test', journal, classify, notifyHeld })
  return storage
}

describe('classifier', () => {
  test('a 1Color output with any remainder is BRC-162; a plain output is not', async () => {
    const classify = await loadColorClassifier()
    expect(classify(colorLock())).toBe(true)
    // 0162:102-104: any remainder, not only P2PKH (CG-DESK-CLS)
    const multisigLike = new LockingScript([{ op: 0x51 }, { op: 0x51 }, { op: 0xae }])
    expect(classify(OneColor.lockRemainder(ID, 7n, multisigLike))).toBe(true)
    expect(classify(plainLock())).toBe(false)
    expect(classify(colorLock().toHex())).toBe(true)
    const { T, P } = scenario()
    expect(txHasColorOutput(T, classify)).toBe(true)
    expect(txHasColorOutput(P, classify)).toBe(false)
  })

  test('a 1Color-shaped output that does not decode is still held (fail closed)', async () => {
    const classify = await loadColorClassifier()
    const p2pkhTail = new P2PKH().lock(PKH).chunks
    // 0162:86 shape `<push> <push> OP_2DROP`, but a 31-byte token id
    const badId = new LockingScript([{ op: 31, data: new Array(31).fill(7) }, { op: 0x51 }, { op: 0x6d }, ...p2pkhTail])
    // a non-minimal amount push (0 must be OP_0)
    const badAmount = new LockingScript([{ op: 32, data: new Array(32).fill(7) }, { op: 1, data: [0] }, { op: 0x6d }, ...p2pkhTail])
    for (const s of [badId, badAmount]) {
      expect(() => OneColor.decode(s)).toThrow()
      expect(classify(s)).toBe(true)
      expect(classify(s.toHex())).toBe(true)
    }
    // not the shape: a push, then a non-push, then OP_2DROP
    expect(classify(new LockingScript([{ op: 0x51 }, { op: 0x76 }, { op: 0x6d }]))).toBe(false)
  })
})

describe('journal', () => {
  test('held() removes stale temp files from an interrupted write and keeps fresh ones', async () => {
    const t = 'cd'.repeat(32)
    await journal.markHeld(A, 'test', t)
    const dir = path.join(root, `${A}-test`)
    const stale = path.join(dir, `${t}.held.1111.tmp`)
    const fresh = path.join(dir, `${t}.released.2222.tmp`)
    fs.writeFileSync(stale, 'x')
    fs.writeFileSync(fresh, 'x')
    const old = new Date(Date.now() - 5 * 60_000)
    fs.utimesSync(stale, old, old)
    expect(await journal.held(A, 'test')).toEqual([t])
    expect(fs.existsSync(stale)).toBe(false)
    expect(fs.existsSync(fresh)).toBe(true)
  })
})

describe('storage layer (main)', () => {
  test("parks a delayed token send whose transaction row is 'sending'", async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T, 'unsent')
    reqT.attempts = 150
    storage.setTxStatus(reqT, 'sending')
    const r = await storage.attemptToPostReqsToNetwork([reqT])
    expect(r.details).toEqual([{ txid: t, req: reqT, status: 'success' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqT.status).toBe('nosend')
    // TaskCheckNoSends applies the proof timeout to nosend reqs too (ignoreStatus false)
    expect(reqT.attempts).toBe(0)
    expect(await journal.held(A, 'test')).toEqual([t])
  })

  test('holds an offline 1Color receipt and reports success', async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unproven')
    const r = await storage.attemptToPostReqsToNetwork([reqT])
    expect(r.details).toEqual([{ txid: t, req: reqT, status: 'success' }])
    expect(storage.original).not.toHaveBeenCalled()
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqT.status).toBe('nosend')
    expect(reqT.history.notes).toEqual([expect.objectContaining({ what: 'colorGuardHold' })])
    expect(reqT.updateStorageDynamicProperties).toHaveBeenCalled()
    expect(await journal.held(A, 'test')).toEqual([t])
    expect(notifyHeld).toHaveBeenCalledWith(t)
  })

  test('the same receipt held twice is idempotent', async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unproven')
    await storage.attemptToPostReqsToNetwork([reqT])
    reqT.status = 'nosend'
    const r = await storage.attemptToPostReqsToNetwork([reqT])
    expect(r.details[0].status).toBe('success')
    expect(await journal.held(A, 'test')).toEqual([t])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
  })

  test('plain BSV passes through with the original arguments', async () => {
    const storage = await guarded(mkStorage())
    const { P, p } = scenario()
    const reqP = mkReq(P)
    storage.setTxStatus(reqP, 'unprocessed')
    const trx = { trx: true }
    const logger = { log: () => {} }
    const r = await storage.attemptToPostReqsToNetwork([reqP], trx, logger)
    expect(storage.original).toHaveBeenCalledWith([reqP], trx, logger)
    expect(r.details).toEqual([{ txid: p, req: reqP, status: 'success' }])
    expect(storage.arc.calls).toEqual([{ txids: [p], beefTxids: [p] }])
    expect(await journal.held(A, 'test')).toEqual([])
    expect(notifyHeld).not.toHaveBeenCalled()
  })

  test('a mixed batch splits: token parked, plain posted, details merged', async () => {
    const storage = await guarded(mkStorage())
    const { T, P, t, p } = scenario()
    const reqT = mkReq(T)
    const reqP = mkReq(P)
    storage.setTxStatus(reqT, 'unproven')
    storage.setTxStatus(reqP, 'unproven')
    const r = await storage.attemptToPostReqsToNetwork([reqT, reqP])
    expect(storage.original).toHaveBeenCalledTimes(1)
    expect(storage.original.mock.calls[0][0]).toEqual([reqP])
    expect(r.details).toHaveLength(2)
    expect(r.details).toEqual(expect.arrayContaining([
      { txid: t, req: reqT, status: 'success' },
      { txid: p, req: reqP, status: 'success' }
    ]))
    expect(storage.arc.sawTxid(t)).toBe(false)
    expect(storage.arc.sawTxid(p)).toBe(true)
    expect(reqT.status).toBe('nosend')
    expect(await journal.held(A, 'test')).toEqual([t])
  })

  test('an unparseable rawTx is held', async () => {
    const storage = await guarded(mkStorage())
    const { P } = scenario()
    const bad = mkReq(P)
    bad.rawTx = [1, 2, 3]
    storage.setTxStatus(bad, 'unproven')
    const r = await storage.attemptToPostReqsToNetwork([bad])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(r.details[0].status).not.toBe('success')
  })

  test('a child of a held tx is held; a child of a released tx is not', async () => {
    const storage = await guarded(mkStorage())
    const { T, C, t, c } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unproven')
    await storage.attemptToPostReqsToNetwork([reqT])

    const reqC = mkReq(C, 'unsent', [T])
    storage.setTxStatus(reqC, 'unprocessed')
    const r1 = await storage.attemptToPostReqsToNetwork([reqC])
    expect(r1.details).toEqual([{ txid: c, req: reqC, status: 'serviceError' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()

    await journal.markReleased(A, 'test', t)
    const reqC2 = mkReq(C, 'unsent', [T])
    storage.setTxStatus(reqC2, 'unprocessed')
    const r2 = await storage.attemptToPostReqsToNetwork([reqC2])
    expect(r2.details[0].status).toBe('success')
    expect(storage.arc.sawTxid(c)).toBe(true)
  })

  test('a hold-safe child of a held receipt is parked (no journal entry) and reported success', async () => {
    const storage = await guarded(mkStorage())
    const { T, C, t, c } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unproven')
    await storage.attemptToPostReqsToNetwork([reqT])
    notifyHeld.mockReset()

    // a plain payment spending the held receipt's BSV change, internalized ('unproven')
    const reqC = mkReq(C, 'unsent', [T])
    reqC.attempts = 7
    storage.setTxStatus(reqC, 'unproven')
    const r = await storage.attemptToPostReqsToNetwork([reqC])
    expect(r.details).toEqual([{ txid: c, req: reqC, status: 'success' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqC.status).toBe('nosend')
    expect(reqC.attempts).toBe(0)
    expect(reqC.history.notes).toEqual([expect.objectContaining({ what: 'colorGuardHoldChild' })])
    expect(reqC.addHistoryNote).toHaveBeenLastCalledWith(expect.objectContaining({ what: 'colorGuardHoldChild' }), true)
    expect(reqC.updateStorageDynamicProperties).toHaveBeenCalled()
    expect(notifyHeld).toHaveBeenCalledWith(c)
    // a child is never isSettled: no journal entry
    expect(await journal.held(A, 'test')).toEqual([t])
  })

  test('a hold-safe child of an own unbroadcast 1Color tx (no journal entry) is parked', async () => {
    const { T, C, t, c } = scenario()
    // T: a delayed token send, not yet tried by TaskSendWaiting, so no .held file
    const storage = await guarded(mkStorage({ reqRows: [{ txid: t, status: 'unsent', rawTx: T.toBinary() }] }))
    const reqC = mkReq(C, 'unsent', [T])
    storage.setTxStatus(reqC, 'sending')
    const r = await storage.attemptToPostReqsToNetwork([reqC])
    expect(r.details).toEqual([{ txid: c, req: reqC, status: 'success' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqC.status).toBe('nosend')
  })

  test('a token and its child in one batch are both parked', async () => {
    const storage = await guarded(mkStorage())
    const { T, C, t, c } = scenario()
    const reqT = mkReq(T)
    const reqC = mkReq(C, 'unsent', [T])
    storage.setTxStatus(reqT, 'nosend')
    storage.setTxStatus(reqC, 'nosend')
    const r = await storage.attemptToPostReqsToNetwork([reqT, reqC])
    expect(r.details).toEqual(expect.arrayContaining([
      { txid: t, req: reqT, status: 'success' },
      { txid: c, req: reqC, status: 'success' }
    ]))
    expect(storage.original).not.toHaveBeenCalled()
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqT.history.notes.map((n: any) => n.what)).toEqual(['colorGuardHold'])
    expect(reqC.history.notes.map((n: any) => n.what)).toEqual(['colorGuardHoldChild'])
    expect(await journal.held(A, 'test')).toEqual([t])
  })

  test('a grandchild of a parked child is parked (storage rows carry history as a JSON string)', async () => {
    const { T, C, t, c } = scenario()
    await journal.markHeld(A, 'test', t)
    const G = mkTx([{ txid: c, vout: 0 }], [plainLock()])
    // C is parked by the guard; its stored row has a string history, as StorageKnex returns it
    const rowC = { txid: c, status: 'nosend', rawTx: C.toBinary(), history: JSON.stringify({ notes: [{ what: 'colorGuardHoldChild' }] }) }
    const storage = await guarded(mkStorage({ reqRows: [rowC] }))
    const reqG = mkReq(G, 'unsent', [T, C])
    storage.setTxStatus(reqG, 'unproven')
    const r = await storage.attemptToPostReqsToNetwork([reqG])
    expect(r.details).toEqual([{ txid: G.id('hex'), req: reqG, status: 'success' }])
    expect(reqG.status).toBe('nosend')
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
  })

  for (const status of ['unsent', 'sending', 'unprocessed', 'unsigned']) {
    test(`an own 1Color ancestor at '${status}' never reaches the network inside a child's BEEF`, async () => {
      const { T, C, t, c } = scenario()
      const storage = await guarded(mkStorage({ reqRows: [{ txid: t, status, rawTx: T.toBinary() }] }))
      const reqC = mkReq(C, 'unsent', [T])
      storage.setTxStatus(reqC, 'unprocessed') // not hold-safe: reaches layer 3
      const r = await storage.attemptToPostReqsToNetwork([reqC])
      expect(r.details).toEqual([{ txid: c, req: reqC, status: 'serviceError' }])
      expect(storage.arc.postBeef).not.toHaveBeenCalled()
      expect(storage.arc.sawTxid(t)).toBe(false)
    })
  }

  test('a child whose held parent is missing from its BEEF is withheld', async () => {
    const storage = await guarded(mkStorage())
    const { C, t, c } = scenario()
    await journal.markHeld(A, 'test', t)
    const reqC = mkReq(C, 'unsent', []) // T not in the input BEEF
    storage.setTxStatus(reqC, 'unprocessed')
    const r = await storage.attemptToPostReqsToNetwork([reqC])
    expect(r.details).toEqual([{ txid: c, req: reqC, status: 'serviceError' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
  })

  test("a child spending an own nosend hand-over's change is held", async () => {
    const { T: H, C, t: h, c } = scenario()
    // H is parked by the toolbox (plain noSend), so it has no .held file.
    const storage = await guarded(mkStorage({ reqRows: [{ txid: h, status: 'nosend', rawTx: H.toBinary() }] }))
    const reqC = mkReq(C, 'unsent', [H])
    storage.setTxStatus(reqC, 'unprocessed')
    const r = await storage.attemptToPostReqsToNetwork([reqC])
    expect(r.details).toEqual([{ txid: c, req: reqC, status: 'serviceError' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(storage.arc.sawTxid(h)).toBe(false)
  })

  test('a foreign proof-less ancestor in a receipt BEEF does not hold the receipt once released', async () => {
    const storage = await guarded(mkStorage())
    // F is the sender's own unmined 1Color tx; the receipt R spends it.
    const F = mkTx([{ txid: fundingTxid(), vout: 0 }], [colorLock(), plainLock()])
    const R = mkTx([{ txid: F.id('hex'), vout: 0 }], [colorLock()])
    const r = R.id('hex')
    await journal.markHeld(A, 'test', r)
    await journal.markReleased(A, 'test', r)
    const reqR = mkReq(R, 'unsent', [F])
    storage.setTxStatus(reqR, 'unproven')
    const out = await storage.attemptToPostReqsToNetwork([reqR])
    expect(out.details[0].status).toBe('success')
    expect(storage.arc.calls[0].txids).toEqual([r])
    expect(storage.arc.calls[0].beefTxids).toEqual(expect.arrayContaining([F.id('hex'), r]))
  })

  test('a journal read fault holds the whole batch and posts nothing', async () => {
    const storage = await guarded(mkStorage())
    const { T, P } = scenario()
    const reqT = mkReq(T)
    const reqP = mkReq(P)
    storage.setTxStatus(reqT, 'unproven')
    storage.setTxStatus(reqP, 'unproven')
    vi.spyOn(journal, 'isReleased').mockRejectedValue(Object.assign(new Error('EIO'), { code: 'EIO' }))
    vi.spyOn(journal, 'held').mockRejectedValue(Object.assign(new Error('EIO'), { code: 'EIO' }))
    await expect(storage.attemptToPostReqsToNetwork([reqT, reqP])).rejects.toThrow(/\[ColorBroadcastGuardError\]/)
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqT.status).toBe('unsent')
    expect(reqP.status).toBe('unsent')
  })

  test('a non-hold-safe token req is not parked but withheld by postBeef as serviceError', async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unprocessed')
    const r = await storage.attemptToPostReqsToNetwork([reqT])
    expect(storage.original).toHaveBeenCalledTimes(1)
    expect(r.details).toEqual([{ txid: t, req: reqT, status: 'serviceError' }])
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
    expect(reqT.status).toBe('sending')
    expect(await journal.held(A, 'test')).toEqual([t])
  })

  test('refuses to post through unguarded services', async () => {
    const storage = mkStorage()
    installColorBroadcastGuard(storage, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier() })
    const { P } = scenario()
    const reqP = mkReq(P)
    storage.setTxStatus(reqP, 'unproven')
    await expect(storage.attemptToPostReqsToNetwork([reqP])).rejects.toThrow(/\[ColorBroadcastGuardError\]/)
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
  })

  test('after release the same req posts', async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unproven')
    await journal.markReleased(A, 'test', t)
    const r = await storage.attemptToPostReqsToNetwork([reqT])
    expect(storage.original).toHaveBeenCalledWith([reqT], undefined, undefined)
    expect(r.details[0].status).toBe('success')
    expect(storage.arc.sawTxid(t)).toBe(true)
  })

  test('classifier load failure holds every tx', async () => {
    const storage = mkStorage()
    const classify = () => Promise.reject(new Error('ERR_REQUIRE_ESM'))
    guardPostBeef(storage.services, { identityKey: A, chain: 'test', journal, classify, storage })
    installColorBroadcastGuard(storage, { identityKey: A, chain: 'test', journal, classify })
    const { P } = scenario()
    const reqP = mkReq(P)
    storage.setTxStatus(reqP, 'unproven')
    await expect(storage.attemptToPostReqsToNetwork([reqP])).rejects.toThrow(/\[ColorBroadcastGuardError\]/)
    expect(storage.arc.postBeef).not.toHaveBeenCalled()
  })
})

describe('services layer (worker)', () => {
  test('the worker postBeef wrapper withholds an unreleased token tx', async () => {
    const arc = mkArc()
    const services: any = { postBeef: arc.postBeef }
    const workerNotify = vi.fn()
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier(), notifyHeld: workerNotify })
    const { T, P, t, p } = scenario()
    const beef = new Beef()
    beef.mergeTransaction(T)
    beef.mergeTransaction(P)
    const rs = await services.postBeef(beef, [t, p])
    expect(arc.calls).toEqual([{ txids: [p], beefTxids: [p] }])
    const forT = rs.flatMap((r: any) => r.txidResults.filter((x: any) => x.txid === t))
    expect(forT.length).toBeGreaterThan(0)
    expect(forT.every((x: any) => x.status === 'error' && x.serviceError === true)).toBe(true)
    expect(await journal.held(A, 'test')).toEqual([t])
    expect(workerNotify).toHaveBeenCalledWith(t)
    // the caller's BEEF is left as it was
    expect(beef.findTxid(t)).toBeDefined()
  })

  test('withholds a grandchild of a held tx and strips the whole held chain', async () => {
    const arc = mkArc()
    const services: any = { postBeef: arc.postBeef }
    const workerNotify = vi.fn()
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier(), notifyHeld: workerNotify })
    const { T, C, t } = scenario()
    await journal.markHeld(A, 'test', t)
    const G = mkTx([{ txid: C.id('hex'), vout: 0 }], [plainLock()])
    const beef = new Beef()
    beef.mergeTransaction(T)
    beef.mergeTransaction(C)
    beef.mergeTransaction(G)
    const rs = await services.postBeef(beef, [G.id('hex')])
    expect(arc.postBeef).not.toHaveBeenCalled()
    expect(rs).toEqual([expect.objectContaining({ name: 'ColorBroadcastGuard', status: 'error' })])
    expect(rs[0].txidResults).toEqual([{ txid: G.id('hex'), status: 'error', serviceError: true }])
    // a tick (and with it the re-park sweep) follows a withheld child too
    expect(workerNotify).toHaveBeenCalledWith(G.id('hex'))
    // a child is not a 1Color tx: it never gets its own journal entry
    expect(await journal.held(A, 'test')).toEqual([t])
  })

  test('the worker withholds a child whose BEEF carries an own unsent 1Color tx', async () => {
    const arc = mkArc()
    const services: any = { postBeef: arc.postBeef }
    const { T, C, t, c } = scenario()
    const storage = { findProvenTxReqs: vi.fn(async ({ partial }: any) => partial.txid === t ? [{ txid: t, status: 'unsent', rawTx: T.toBinary() }] : []) }
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier(), storage })
    const beef = new Beef()
    beef.mergeTransaction(T)
    beef.mergeTransaction(C)
    const rs = await services.postBeef(beef, [c])
    expect(arc.postBeef).not.toHaveBeenCalled()
    expect(arc.sawTxid(t)).toBe(false)
    expect(rs[0].txidResults).toEqual([{ txid: c, status: 'error', serviceError: true }])
  })

  test('the worker withholds a child whose held parent is not in the BEEF', async () => {
    const arc = mkArc()
    const services: any = { postBeef: arc.postBeef }
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier() })
    const { C, t, c } = scenario()
    await journal.markHeld(A, 'test', t)
    const beef = new Beef()
    beef.mergeTransaction(C) // txid-only reference to T: T is absent
    expect(beef.findTxid(t)).toBeUndefined()
    const rs = await services.postBeef(beef, [c])
    expect(arc.postBeef).not.toHaveBeenCalled()
    expect(rs[0].txidResults).toEqual([{ txid: c, status: 'error', serviceError: true }])
  })

  test('a pruned BEEF that drops a proven ancestor still parses strictly', async () => {
    const arc = mkArc()
    const strict: string[][] = []
    const services: any = {
      postBeef: async (beef: Beef, txids: string[]) => {
        strict.push(Beef.fromBinaryStrict(beef.toBinary()).txs.map(t => t.txid))
        return await arc.postBeef(beef, txids)
      }
    }
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier() })
    const S = mkTx([{ txid: fundingTxid(), vout: 0 }], [plainLock()])
    S.merklePath = new MerklePath(900, [[{ offset: 0, hash: S.id('hex'), txid: true }]])
    const T = new Transaction()
    T.addInput({ sourceTransaction: S, sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff })
    T.addOutput({ lockingScript: colorLock(), satoshis: 1 })
    const { P, p } = scenario()
    const beef = new Beef()
    beef.mergeTransaction(T)
    beef.mergeTransaction(P)
    expect(beef.findTxid(S.id('hex'))?.hasProof).toBe(true)
    await services.postBeef(beef, [T.id('hex'), p])
    expect(strict).toEqual([[p]])
    expect(arc.calls).toEqual([{ txids: [p], beefTxids: [p] }])
  })

  test('nothing held: the inner call gets the caller arguments unchanged', async () => {
    const arc = mkArc()
    const services: any = { postBeef: arc.postBeef }
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier() })
    const { P, p } = scenario()
    const beef = new Beef()
    beef.mergeTransaction(P)
    const logger = { log: () => {} }
    await services.postBeef(beef, [p], logger)
    expect(arc.postBeef).toHaveBeenCalledWith(beef, [p], logger)
  })

  test('a journal fault withholds every txid without calling the network', async () => {
    const arc = mkArc()
    const services: any = { postBeef: arc.postBeef }
    guardPostBeef(services, { identityKey: A, chain: 'test', journal, classify: () => loadColorClassifier() })
    vi.spyOn(journal, 'held').mockRejectedValue(new Error('EIO'))
    const { P, p } = scenario()
    const beef = new Beef()
    beef.mergeTransaction(P)
    const rs = await services.postBeef(beef, [p])
    expect(arc.postBeef).not.toHaveBeenCalled()
    expect(rs[0].txidResults).toEqual([{ txid: p, status: 'error', serviceError: true }])
  })
})

describe('held sweeper (main)', () => {
  test('coalesces held events per wallet into one delayed sweep, and never throws', async () => {
    vi.useFakeTimers()
    try {
      const sweep = vi.fn(async () => ({ parked: [], unparked: [] }))
      const onHeld = createColorHeldSweeper({ sweep, delayMs: 5000 })
      const B = '03' + 'bb'.repeat(32)
      onHeld({ identityKey: A, chain: 'test', txid: 'aa'.repeat(32) })
      onHeld({ identityKey: A, chain: 'test', txid: 'bb'.repeat(32) })
      onHeld({ identityKey: B, chain: 'main', txid: 'cc'.repeat(32) })
      expect(sweep).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(5000)
      expect(sweep).toHaveBeenCalledTimes(2)
      expect(sweep).toHaveBeenCalledWith(A, 'test')
      expect(sweep).toHaveBeenCalledWith(B, 'main')

      // a failing sweep is logged; the next event sweeps again
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      sweep.mockRejectedValueOnce(new Error('storage closed'))
      onHeld({ identityKey: A, chain: 'test', txid: 'aa'.repeat(32) })
      await vi.advanceTimersByTimeAsync(5000)
      expect(warn).toHaveBeenCalled()
      onHeld({ identityKey: A, chain: 'test', txid: 'aa'.repeat(32) })
      await vi.advanceTimersByTimeAsync(5000)
      expect(sweep).toHaveBeenCalledTimes(4)

      // malformed events are ignored
      onHeld({ identityKey: 'nope', chain: 'test', txid: 'aa'.repeat(32) } as any)
      onHeld(undefined as any)
      await vi.advanceTimersByTimeAsync(5000)
      expect(sweep).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  test('an event during a running sweep schedules one more after it', async () => {
    vi.useFakeTimers()
    try {
      let finish: () => void = () => {}
      const sweep = vi.fn(() => new Promise<any>(resolve => { finish = () => resolve({ parked: [], unparked: [] }) }))
      const onHeld = createColorHeldSweeper({ sweep, delayMs: 1000 })
      onHeld({ identityKey: A, chain: 'test', txid: 'aa'.repeat(32) })
      await vi.advanceTimersByTimeAsync(1000)
      expect(sweep).toHaveBeenCalledTimes(1)
      onHeld({ identityKey: A, chain: 'test', txid: 'aa'.repeat(32) })
      await vi.advanceTimersByTimeAsync(5000)
      expect(sweep).toHaveBeenCalledTimes(1) // single flight
      finish()
      await vi.advanceTimersByTimeAsync(1000)
      expect(sweep).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('release IPC', () => {
  function setup (storage: any, withStorage?: (id: string, chain: string, fn: (s: any) => Promise<any>) => Promise<any>) {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain = { handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => { handlers.set(channel, fn) } }
    registerColorGuardIpc(ipcMain, {
      journal,
      withStorage: (withStorage ?? (async (_id: string, _chain: string, fn: (s: any) => Promise<any>) => await fn(storage))) as any,
      toReq: (row: any) => row
    })
    return {
      handlers,
      held: async () => await handlers.get('color-guard:list')!({}, A, 'test') as string[],
      release: async (txid: string) => await handlers.get('color-guard:release')!({}, A, 'test', txid)
    }
  }

  async function parkedReceipt () {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T)
    storage.setTxStatus(reqT, 'unproven')
    await storage.attemptToPostReqsToNetwork([reqT])
    storage.reqRows.push(reqT)
    return { storage, reqT, t, T }
  }

  /** The monitor worker's TaskSendWaiting: guarded services only, no storage layer. */
  const workerPost = async (storage: any, req: any) => await storage.original([req])
  const notes = (req: any): string[] => req.history.notes.map((n: any) => n.what)

  test('list re-parks a withheld delayed token send; release posts it exactly once', async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T, 'unsent')
    storage.reqRows.push(reqT)
    storage.setTxStatus(reqT, 'sending')
    await workerPost(storage, reqT)
    expect(reqT.status).toBe('sending')
    expect(storage.arc.sawTxid(t)).toBe(false)
    expect(await journal.held(A, 'test')).toEqual([t])

    const ipc = setup(storage)
    expect(await ipc.held()).toEqual([t])
    expect(reqT.status).toBe('nosend')
    expect(notes(reqT)).toEqual(['colorGuardHold'])
    expect(reqT.addHistoryNote).toHaveBeenLastCalledWith(expect.objectContaining({ what: 'colorGuardHold' }), true)
    await ipc.held()
    expect(reqT.updateStorageDynamicProperties).toHaveBeenCalledTimes(1)

    // the worker raced the park and wrote 'sending' back: the next list re-parks it
    reqT.status = 'sending'
    reqT.attempts = 145
    await ipc.held()
    expect(reqT.status).toBe('nosend')
    expect(reqT.attempts).toBe(0)
    reqT.attempts = 3 // a stale count: the release starts it from zero

    await ipc.release(t)
    expect(storage.arc.calls.filter(c => c.txids.includes(t))).toHaveLength(1)
    expect(reqT.status).toBe('unmined')
    expect(reqT.attempts).toBe(0)
    expect(await ipc.held()).toEqual([])
  })

  test('list leaves a held txid alone unless its req is unsent/sending on a hold-safe row', async () => {
    const storage = await guarded(mkStorage())
    const cases: Array<[string, string]> = [
      ['unprocessed', 'unprocessed'],
      ['sending', 'unprocessed'],
      ['unsigned', 'unsigned'],
      ['invalid', 'failed'],
      ['unmined', 'unproven'],
      ['completed', 'completed'],
      ['nosend', 'nosend']
    ]
    const reqs = cases.map(([reqStatus, txStatus]) => {
      const { T } = scenario()
      const req = mkReq(T, reqStatus)
      storage.reqRows.push(req)
      storage.setTxStatus(req, txStatus)
      return req
    })
    for (const req of reqs) await journal.markHeld(A, 'test', req.txid)
    const ipc = setup(storage)
    await ipc.held()
    expect(reqs.map(r => r.status)).toEqual(cases.map(([reqStatus]) => reqStatus))
    for (const req of reqs) expect(req.updateStorageDynamicProperties).not.toHaveBeenCalled()
  })

  test('a withheld child (and grandchild) of a held receipt is parked, and un-parked once the receipt is released', async () => {
    const { storage, reqT, t, T } = await parkedReceipt()
    const C = mkTx([{ txid: t, vout: 1 }], [plainLock()])
    const G = mkTx([{ txid: C.id('hex'), vout: 0 }], [plainLock()])
    const c = C.id('hex')
    const g = G.id('hex')
    const reqC = mkReq(C, 'unsent', [T])
    const reqG = mkReq(G, 'unsent', [T, C])
    for (const req of [reqC, reqG]) {
      storage.reqRows.push(req)
      storage.setTxStatus(req, 'sending')
    }
    await workerPost(storage, reqG)
    await workerPost(storage, reqC)
    expect(reqC.status).toBe('sending')
    expect(reqG.status).toBe('sending')
    reqC.attempts = 200

    const ipc = setup(storage)
    expect(await ipc.held()).toEqual([t]) // children are not listed: never isSettled
    expect(reqC.status).toBe('nosend')
    expect(reqG.status).toBe('nosend')
    expect(notes(reqC)).toEqual(['colorGuardHoldChild'])
    expect(reqC.attempts).toBe(0)
    reqC.attempts = 4

    await ipc.release(t)
    expect(reqT.status).toBe('unmined')
    expect(reqC.status).toBe('unsent')
    expect(reqG.status).toBe('unsent')
    expect(notes(reqC)).toContain('colorGuardReleaseChild')
    expect(reqC.attempts).toBe(0)
    expect(storage.arc.sawTxid(c)).toBe(false)

    // TaskSendWaiting posts them; the guard lets them pass
    await workerPost(storage, reqC)
    await workerPost(storage, reqG)
    expect(reqC.status).toBe('unmined')
    expect(reqG.status).toBe('unmined')
    expect(storage.arc.calls.filter(x => x.txids.includes(c))).toHaveLength(1)
    expect(storage.arc.calls.filter(x => x.txids.includes(g))).toHaveLength(1)
  })

  test('a 1Color child released before its 1Color parent is re-parked, then released after it', async () => {
    const storage = await guarded(mkStorage())
    const T = mkTx([{ txid: fundingTxid(), vout: 0 }], [colorLock(), plainLock()])
    const t = T.id('hex')
    const T2 = mkTx([{ txid: t, vout: 0 }], [colorLock()])
    const t2 = T2.id('hex')
    const reqT = mkReq(T, 'unsent')
    const reqT2 = mkReq(T2, 'unsent', [T])
    for (const req of [reqT, reqT2]) {
      storage.reqRows.push(req)
      storage.setTxStatus(req, 'unproven')
      await storage.attemptToPostReqsToNetwork([req])
    }
    expect(await journal.held(A, 'test')).toEqual([t, t2].sort())

    const ipc = setup(storage)
    await ipc.release(t2)
    expect(storage.arc.sawTxid(t2)).toBe(false)
    expect(reqT2.status).toBe('nosend')
    expect(notes(reqT2)).toContain('colorGuardHoldChild')
    expect(await ipc.held()).toEqual([t])

    await ipc.release(t)
    expect(reqT.status).toBe('unmined')
    expect(reqT2.status).toBe('unsent')
    await workerPost(storage, reqT2)
    expect(reqT2.status).toBe('unmined')
    expect(storage.arc.calls.filter(x => x.txids.includes(t2))).toHaveLength(1)
  })

  test("a child of an own nosend 1Color hand-over is parked; the toolbox's own nosend reqs are never un-parked", async () => {
    const storage = await guarded(mkStorage())
    const { T: H, C, t: h } = scenario()
    const reqH = mkReq(H, 'nosend')
    const reqC = mkReq(C, 'unsent', [H])
    const { P } = scenario()
    const reqP = mkReq(P, 'nosend')
    for (const [req, txStatus] of [[reqH, 'nosend'], [reqC, 'sending'], [reqP, 'nosend']] as const) {
      storage.reqRows.push(req)
      storage.setTxStatus(req, txStatus)
    }
    const ipc = setup(storage)
    expect(await ipc.held()).toEqual([])
    expect(reqC.status).toBe('nosend')
    expect(reqH.status).toBe('nosend')
    expect(reqP.status).toBe('nosend')
    expect(reqH.updateStorageDynamicProperties).not.toHaveBeenCalled()
    expect(reqP.updateStorageDynamicProperties).not.toHaveBeenCalled()
    expect(await journal.held(A, 'test')).not.toContain(h)
  })

  test('a sweep fault still lists the held txids', async () => {
    const { storage, t } = await parkedReceipt()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ipc = setup(storage, async () => { throw new Error('storage closed') })
    expect(await ipc.held()).toEqual([t])
    expect(warn).toHaveBeenCalled()
  })

  test('a closed wallet storage: the sweep has nothing to do, a release fails and stays held', async () => {
    const { storage, t } = await parkedReceipt()
    const closed = async () => { throw Object.assign(new Error('closed'), { code: 'COLOR_GUARD_STORAGE_UNAVAILABLE' }) }
    const o = { journal, withStorage: closed as any, toReq: (row: any) => row }
    expect(await sweepColorGuard(o, A, 'test')).toEqual({ parked: [], unparked: [] })
    const ipc = setup(storage, closed)
    await expect(ipc.release(t)).rejects.toMatchObject({ code: 'COLOR_GUARD_STORAGE_UNAVAILABLE' })
    expect(await journal.held(A, 'test')).toEqual([t])
    expect(storage.arc.sawTxid(t)).toBe(false)
  })

  test('lists held txids and releases a parked receipt', async () => {
    const { storage, reqT, t } = await parkedReceipt()
    const ipc = setup(storage)
    expect(await ipc.held()).toEqual([t])
    await ipc.release(t)
    expect(storage.arc.calls.filter(c => c.txids.includes(t))).toHaveLength(1)
    expect(reqT.status).toBe('unmined')
    expect(reqT.history.notes.map((n: any) => n.what)).toContain('colorGuardRelease')
    expect(await ipc.held()).toEqual([])
    expect(await journal.isReleased(A, 'test', t)).toBe(true)
  })

  test('a crash after the release write re-posts on the next release', async () => {
    const { storage, reqT, t } = await parkedReceipt()
    const ipc = setup(storage)
    const guardedPost = storage.attemptToPostReqsToNetwork
    storage.attemptToPostReqsToNetwork = vi.fn()
      .mockRejectedValueOnce(new Error('process died'))
      .mockImplementation(guardedPost)
    await expect(ipc.release(t)).rejects.toThrow('process died')
    expect(await journal.isReleased(A, 'test', t)).toBe(true)
    expect(await journal.held(A, 'test')).toEqual([t])
    expect(storage.arc.sawTxid(t)).toBe(false)

    await ipc.release(t)
    expect(storage.arc.calls.filter(c => c.txids.includes(t))).toHaveLength(1)
    expect(reqT.status).toBe('unmined')
    expect(await journal.held(A, 'test')).toEqual([])

    await ipc.release(t)
    expect(storage.attemptToPostReqsToNetwork).toHaveBeenCalledTimes(2)
  })

  test('a crash after markHeld and before parking is released normally', async () => {
    const storage = await guarded(mkStorage())
    const { T, t } = scenario()
    const reqT = mkReq(T, 'unsent')
    storage.reqRows.push(reqT)
    await journal.markHeld(A, 'test', t)
    const ipc = setup(storage)
    await ipc.release(t)
    expect(storage.arc.calls.filter(c => c.txids.includes(t))).toHaveLength(1)
    expect(await ipc.held()).toEqual([])
  })

  test('two concurrent releases of one txid post once', async () => {
    const { storage, t } = await parkedReceipt()
    const ipc = setup(storage)
    await Promise.all([ipc.release(t), ipc.release(t)])
    expect(storage.arc.calls.filter(c => c.txids.includes(t))).toHaveLength(1)
    expect(await ipc.held()).toEqual([])
  })

  test('release lookup is scoped to the original wallet, network and transaction after reopen', async () => {
    const { storage, t } = await parkedReceipt()
    const ipc = setup(storage)
    const released = () => setup(storage).handlers.get('color-guard:released')!({}, A, 'test', t)
    expect(await released()).toBe(false)
    await ipc.release(t)
    expect(await released()).toBe(true)
    const check = ipc.handlers.get('color-guard:released')!
    expect(await check({}, A, 'ttn', t)).toBe(false)
    expect(await check({}, '03' + 'bb'.repeat(32), 'test', t)).toBe(false)
    expect(await check({}, A, 'test', 'bb'.repeat(32))).toBe(false)
    await expect(Promise.resolve(check({}, 'wrong', 'test', t))).rejects.toThrow('Invalid color guard identity')
    await expect(Promise.resolve(check({}, A, 'bad', t))).rejects.toThrow('Invalid color guard chain')
    await expect(Promise.resolve(check({}, A, 'test', 'bad'))).rejects.toThrow('Invalid color guard txid')
  })

  test('IPC validates identity, chain and txid', async () => {
    const { storage } = await parkedReceipt()
    const ipc = setup(storage)
    const release = ipc.handlers.get('color-guard:release')!
    const list = ipc.handlers.get('color-guard:list')!
    await expect(Promise.resolve(release({}, A, 'test', 'zz'))).rejects.toThrow('Invalid color guard txid')
    await expect(Promise.resolve(release({}, A, 'test', 'AB'.repeat(32)))).rejects.toThrow('Invalid color guard txid')
    await expect(Promise.resolve(release({}, 'nope', 'test', 'ab'.repeat(32)))).rejects.toThrow('Invalid color guard identity')
    await expect(Promise.resolve(release({}, A, 'regtest', 'ab'.repeat(32)))).rejects.toThrow('Invalid color guard chain')
    await expect(Promise.resolve(list({}, A, '../x'))).rejects.toThrow('Invalid color guard chain')
  })
})
