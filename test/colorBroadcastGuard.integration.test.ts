/**
 * The 1Color broadcast guard over a real StorageKnex and toolbox Wallet
 * (contract §8.2): an offline 1Color receipt internalized with the overlay
 * down and ARC up is credited, but ARC never sees it until the module reports
 * it settled and the renderer drain releases it.
 *
 * Runs under Electron's Node only (better-sqlite3 is built for Electron's ABI):
 * ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
 *   --config vitest.config.electron.ts test/colorBroadcastGuard.integration.test.ts
 */

import { createDepositReader } from '../qa/ttn/transport'
import { reviewDeposit } from '../integrations/color-ttn/receiptImport'
import { bindIssuances, issuanceProvider, issuanceRecovery } from '../integrations/color-ttn/deployments'
import { TtnColorAppWallet } from '../integrations/color-ttn/appWallet'
import { createHostLedger, memoryStorage } from '@bsv/mandala'
import { createMandalaProfile, MANDALA_PROFILE_ID } from '@bsv/mandala/profile'
import { issueOrSend, holdings, receive } from '../integrations/color-ttn/actions'
import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'
import { assetBasket, COLOR_KEY_ID, colorProtocolID, createColorModule } from '@bsv/color-permission-module'
import { createIpcColorModuleStore } from '../src/lib/permissionModules/color/store'
import { ColorStoreService } from '../electron/colorStore'
import { createHash } from 'node:crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { Beef, CachedKeyDeriver, Hash, Utils, MerklePath, P2PKH, PrivateKey, PublicKey, Transaction, UnlockingScript } from '@bsv/sdk'
import { OneColor } from '@bsv/templates'
import {
  ColorGuardJournal,
  guardPostBeef,
  installColorBroadcastGuard,
  loadColorClassifier,
  releaseColorTx,
  sweepColorGuard
} from '../electron/colorBroadcastGuard'
import { createColorReleaseDrain } from '../src/lib/permissionModules/color/releaseDrain'

async function canUseBetterSqlite3 (): Promise<boolean> {
  try {
    const probe = knex({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
    await probe.raw('SELECT 1')
    await probe.destroy()
    return true
  } catch {
    return false
  }
}

vi.mock('../electron/ttnPackage', () => ({ ttnStudioOrigin: 'https://studio.example' }))
const sqliteAvailable = await canUseBetterSqlite3()

describe.skipIf(!sqliteAvailable)('1Color broadcast guard over a real wallet', () => {
  const header = Buffer.concat([
    Buffer.from('00000020', 'hex'),
    Buffer.from('00000000671dfd660d887ae81a8bf85971bc511eda0b5e3a40c184680e01e722', 'hex').reverse(),
    Buffer.from('37e21a32b9664950143ef9bbf42f0592e52ddcfe10323ca2c7507c4d01c50010', 'hex').reverse(),
    ...[1796494210, 486604799, 84727686].map((n) => {
      const buf = Buffer.alloc(4)
      buf.writeUInt32LE(n)
      return buf
    }),
  ]).toString('hex')

  let dir: string
  let db: any
  let storage: any
  let wallet: any
  let identityKey: string
  let journal: ColorGuardJournal
  let arc: { posts: Array<{ txids: string[], beefTxids: string[] }>, postBeef: ReturnType<typeof vi.fn> }

  async function prepare (chain: 'test' | 'ttn', header?: string) {
    const { StorageKnex, KnexMigrations, Wallet, WalletStorageManager } = await import('@bsv/wallet-toolbox') as any
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsv-desktop-color-guard-it-'))
    journal = new ColorGuardJournal({ root: path.join(dir, 'color-guard') })
    const rootKey = PrivateKey.fromRandom()
    const keyDeriver = new CachedKeyDeriver(rootKey)
    identityKey = keyDeriver.identityKey
    db = knex({ client: 'better-sqlite3', connection: { filename: path.join(dir, 'wallet.db') }, useNullAsDefault: true })
    await db.migrate.latest({ migrationSource: new KnexMigrations(chain, 'color guard test', identityKey, 10000) })
    storage = new StorageKnex({
      knex: db, chain, feeModel: { model: 'sat/kb', value: chain === 'ttn' ? 250 : 100 },
      ...(chain === 'test'
        ? { commissionSatoshis: 0 }
        : { commissionSatoshis: 10, commissionPubKeyHex: PrivateKey.fromRandom().toPublicKey().toString() })
    })
    await storage.makeAvailable()

    // Fake ARC: "already known" counts as success, as the toolbox's providers report it.
    arc = {
      posts: [],
      postBeef: vi.fn(async (beef: Beef, txids: string[]) => {
        arc.posts.push({ txids: [...txids], beefTxids: beef.txs.map(t => t.txid) })
        return [{ name: 'FakeArc', status: 'success', txidResults: txids.map(txid => ({ txid, status: 'success', alreadyKnown: true })) }]
      })
    }
    const services: any = {
      chain,
      nLockTimeIsFinal: (await import('@bsv/wallet-toolbox')).Services.prototype.nLockTimeIsFinal,
      ...(header && { getHeaderForHeight: async () => Array.from(Buffer.from(header, 'hex')) }),
      postBeef: arc.postBeef,
      getChainTracker: async () => ({ isValidRootForHeight: async () => true, currentHeight: async () => 1000 }),
      getHeight: async () => 1000,
      hashOutputScript: (s: string) => s,
      getStatusForTxids: async (txids: string[]) => ({ status: 'success', results: txids.map(txid => ({ txid, status: 'unknown' })) })
    }
    const o = { identityKey, chain, journal, classify: loadColorClassifier }
    guardPostBeef(services, { ...o, storage })
    installColorBroadcastGuard(storage, o)
    storage.setServices(services)
    const manager = new WalletStorageManager(identityKey, storage)
    await manager.makeAvailable()
    wallet = new Wallet({ chain, keyDeriver, storage: manager, services })
  }

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    await db?.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  /** A mined funding tx S and a proof-less T spending it, as an AtomicBEEF of T. */
  function receipt (outputs: Array<ReturnType<typeof P2PKH.prototype.lock>>) {
    const S = new Transaction()
    S.addInput({ sourceTXID: '00'.repeat(32), sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff })
    S.addOutput({ lockingScript: new P2PKH().lock(new Array(20).fill(9)), satoshis: 1000 })
    S.merklePath = new MerklePath(900, [[{ offset: 0, hash: S.id('hex'), txid: true }]])
    const T = new Transaction()
    T.addInput({ sourceTransaction: S, sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff })
    for (const lockingScript of outputs) T.addOutput({ lockingScript, satoshis: 1 })
    const beef = new Beef()
    beef.mergeTransaction(T)
    return { T, t: T.id('hex'), atomic: beef.toBinaryAtomic(T.id('hex')) }
  }

  const reqOf = async (txid: string) => (await storage.findProvenTxReqs({ partial: { txid } }))[0]

  test('fake ARC never sees the receipt before release', async () => {
    await prepare('test')
    const pkh = new Array(20).fill(4)
    const { t, atomic } = receipt([new OneColor().lock(`${'ab'.repeat(32)}_0`, 1500n, pkh)])

    const r = await wallet.internalizeAction({
      tx: atomic,
      outputs: [{ outputIndex: 0, protocol: 'basket insertion', insertionRemittance: { basket: 'p color abcd' } }],
      description: 'offline 1Color receipt'
    })
    expect(r.accepted).toBe(true)
    const listed = await wallet.listOutputs({ basket: 'p color abcd' })
    expect(listed.outputs.map((o: any) => o.outpoint)).toEqual([`${t}.0`])
    expect(arc.posts.some(p => p.txids.includes(t) || p.beefTxids.includes(t))).toBe(false)
    expect((await reqOf(t)).status).toBe('nosend')
    expect(await journal.held(identityKey, 'test')).toEqual([t])

    // The same receipt again: held again, no broadcast, no error.
    await wallet.internalizeAction({
      tx: atomic,
      outputs: [{ outputIndex: 0, protocol: 'basket insertion', insertionRemittance: { basket: 'p color abcd' } }],
      description: 'offline 1Color receipt'
    }).catch(() => undefined)
    expect(arc.posts.some(p => p.txids.includes(t) || p.beefTxids.includes(t))).toBe(false)

    // Not settled yet: the drain releases nothing.
    const api = {
      held: (id: string, chain: any) => journal.held(id, chain),
      release: (id: string, chain: any, txid: string) =>
        releaseColorTx({ journal, withStorage: async (_i, _c, fn) => await fn(storage) }, id, chain, txid)
    }
    let settled = false
    const drain = createColorReleaseDrain({ isSettled: async () => settled, api, identityKey, chain: 'test' })
    expect(await drain.drain()).toEqual({ released: [] })
    expect(arc.posts.some(p => p.txids.includes(t))).toBe(false)

    settled = true
    expect(await drain.drain()).toEqual({ released: [t] })
    expect(arc.posts.filter(p => p.txids.includes(t))).toHaveLength(1)
    expect((await reqOf(t)).status).toBe('unmined')
    expect(await journal.held(identityKey, 'test')).toEqual([])

    // A second drain does nothing.
    expect(await drain.drain()).toEqual({ released: [] })
    expect(arc.posts.filter(p => p.txids.includes(t))).toHaveLength(1)
  })

  test('a withheld req is re-parked by the sweep, and a held receipt child is credited and parked until the receipt is released', async () => {
    await prepare('test')
    const pkh = new Array(20).fill(4)
    const { T, t, atomic } = receipt([new OneColor().lock(`${'ab'.repeat(32)}_0`, 1500n, pkh), new P2PKH().lock(pkh)])
    await wallet.internalizeAction({
      tx: atomic,
      outputs: [{ outputIndex: 0, protocol: 'basket insertion', insertionRemittance: { basket: 'p color abcd' } }],
      description: 'offline 1Color receipt'
    })
    const ipc = { journal, withStorage: async (_i: string, _c: string, fn: (s: any) => Promise<any>) => await fn(storage) } as any

    // What a withheld TaskSendWaiting post leaves behind: req and tx row 'sending', attempts raised.
    const rowT = await reqOf(t)
    await storage.updateProvenTxReq(rowT.provenTxReqId, { status: 'sending', attempts: 99 })
    const txIdsT = JSON.parse(rowT.notify).transactionIds
    await storage.updateTransaction(txIdsT, { status: 'sending' })
    expect(await sweepColorGuard(ipc, identityKey, 'test')).toEqual({ parked: [t], unparked: [] })
    const parkedT = await reqOf(t)
    expect(parkedT.status).toBe('nosend')
    expect(JSON.parse(parkedT.history).notes.map((n: any) => n.what)).toContain('colorGuardHold')
    // idempotent
    expect(await sweepColorGuard(ipc, identityKey, 'test')).toEqual({ parked: [], unparked: [] })

    // A plain receipt C spending T:1 (its parent is held) is credited and parked
    // as a child: no journal entry, nothing posted.
    const C = new Transaction()
    C.addInput({ sourceTransaction: T, sourceOutputIndex: 1, unlockingScript: new UnlockingScript(), sequence: 0xffffffff })
    C.addOutput({ lockingScript: new P2PKH().lock(new Array(20).fill(6)), satoshis: 1 })
    const c = C.id('hex')
    const beefC = new Beef()
    beefC.mergeTransaction(C)
    const rc = await wallet.internalizeAction({
      tx: beefC.toBinaryAtomic(c),
      outputs: [{ outputIndex: 0, protocol: 'basket insertion', insertionRemittance: { basket: 'plain' } }],
      description: 'child of a held receipt'
    })
    expect(rc.accepted).toBe(true)
    const listedC = await wallet.listOutputs({ basket: 'plain' })
    expect(listedC.outputs.map((o: any) => o.outpoint)).toEqual([`${c}.0`])
    expect(arc.posts.some(p => p.txids.includes(c) || p.beefTxids.includes(c))).toBe(false)
    const rowC = await reqOf(c)
    expect(rowC.status).toBe('nosend')
    expect(JSON.parse(rowC.history).notes.map((n: any) => n.what)).toContain('colorGuardHoldChild')
    expect(await sweepColorGuard(ipc, identityKey, 'test')).toEqual({ parked: [], unparked: [] })
    expect((await reqOf(c)).status).toBe('nosend')
    expect(await journal.held(identityKey, 'test')).toEqual([t])

    // What a worker race leaves behind (a withheld post writes 'sending' back): the sweep re-parks C.
    await storage.updateProvenTxReq(rowC.provenTxReqId, { status: 'sending', attempts: 50 })
    expect(await sweepColorGuard(ipc, identityKey, 'test')).toEqual({ parked: [c], unparked: [] })
    expect((await reqOf(c)).attempts).toBe(0)

    // Release T: it is posted once, and C goes back to 'unsent' for TaskSendWaiting.
    await releaseColorTx(ipc, identityKey, 'test', t)
    expect(arc.posts.filter(p => p.txids.includes(t))).toHaveLength(1)
    expect((await reqOf(t)).status).toBe('unmined')
    const freedC = await reqOf(c)
    expect(freedC.status).toBe('unsent')
    expect(JSON.parse(freedC.history).notes.map((n: any) => n.what)).toEqual(
      expect.arrayContaining(['colorGuardHoldChild', 'colorGuardReleaseChild']))
    expect(arc.posts.some(p => p.txids.includes(c))).toBe(false)
  })

  test('a plain BSV internalize is unaffected', async () => {
    await prepare('test')
    const { t, atomic } = receipt([new P2PKH().lock(new Array(20).fill(5))])
    const r = await wallet.internalizeAction({
      tx: atomic,
      outputs: [{ outputIndex: 0, protocol: 'basket insertion', insertionRemittance: { basket: 'plain' } }],
      description: 'plain receipt'
    })
    expect(r.accepted).toBe(true)
    expect(arc.posts.filter(p => p.txids.includes(t))).toHaveLength(1)
    expect((await reqOf(t)).status).toBe('unmined')
    expect(await journal.held(identityKey, 'test')).toEqual([])
  })

  test.each(['native', 'Studio', 'reopen', 'after broadcast'])(
    'one local TTN debit, credit and guard release for a self-issuance at 250 sat/kB (%s)', async (path) => {
    await prepare('ttn', header)
    const signed = vi.spyOn(wallet, 'signAction')
    const credit = vi.spyOn(wallet, 'internalizeAction')

    const payer = PrivateKey.fromRandom()
    const rem = {
      derivationPrefix: 'AAE=',
      derivationSuffix: 'AgM=',
      senderIdentityKey: payer.toPublicKey().toString(),
    }
    const child = new CachedKeyDeriver(payer).derivePublicKey(
      [2, '3241645161d8'],
      rem.derivationPrefix + ' ' + rem.derivationSuffix,
      identityKey,
    )
    const funding = new Transaction()
    funding.addOutput({ satoshis: 6000, lockingScript: new P2PKH().lock(child.toAddress()) })
    funding.merklePath = MerklePath.fromCoinbaseTxidAndHeight(funding.id('hex'), 900)
    await wallet.internalizeAction({
      tx: funding.toAtomicBEEF(),
      description: 'Controlled local credit',
      outputs: [{ outputIndex: 0, protocol: 'wallet payment', paymentRemittance: rem }],
    })
    credit.mockClear()
    vi.stubGlobal('window', {
      electronAPI: {
        storage: {
          callMethod: async (who, network, method, args) => {
            expect([who, network]).toEqual([identityKey, 'ttn'])
            const result = await storage[method](...args)
            return { success: true, result }
          },
        },
      },
    })
    const ipc = { journal, withStorage: async (id, chain, f) => f(storage) }
    const guard = {
      held: async () => journal.held(identityKey, 'ttn'),
      released: (who, chain, id) => journal.isReleased(who, chain, id),
      release: vi.fn(async (who, chain, id) => releaseColorTx(ipc, who, chain, id)),
    }
    Object.assign(window.electronAPI, { colorGuard: guard })
    let accepted = false,
      available: number[] | undefined,
      txid = ''
    const approve = vi.fn(async (app, msg) => true)
    const lookup = async () => ({
      type: 'output-list' as const,
      outputs: accepted && available ? [{ outputIndex: 0, beef: available }] : [],
    })
    const submit = vi.fn(async (_topics, beef) => {
      txid = Transaction.fromAtomicBEEF(beef).id('hex')
      if (!available) {
        available = beef
        if (path === 'reopen') throw Error('local intentional interruption')
        // Deterministic substitute for the next delayed-send monitor tick.
        if (!(await guard.held()).includes(txid))
          await storage.attemptToPostReqsToNetwork([
            new (await import('@bsv/wallet-toolbox')).EntityProvenTxReq(await reqOf(txid)),
          ])
        expect(await guard.held()).toContain(txid)
        expect(arc.posts.some(p => p.txids.includes(txid))).toBe(false)
      }
      expect(beef).toEqual(available)
      accepted = true
      return {}
    })
    // ARC can only observe the original after the host releases it.
    // Overlay admission alone is not an unspent response.
    let visible = path !== 'after broadcast'
    const spendability = vi.fn(async () => visible && arc.posts.some(p => p.txids.includes(txid))
      ? lookup() : { type: 'output-list' as const, outputs: [] })
    const provider = issuanceProvider(
      identityKey,
      { admission: lookup, spendability, submit },
      async () => true,
    )
    function open() {
      const ledger = createHostLedger(memoryStorage())
      const mod = createColorModule({
        wallet,
        provider,
        profiles: { [MANDALA_PROFILE_ID]: createMandalaProfile({ overlays: [], ledger }) },
        store: createIpcColorModuleStore(identityKey, 'ttn', new ColorStoreService({ root: dir + '/cpm' })),
        requestTokenAccess: (app, msg) => host.confirm(app, msg, approve),
      })
      const host = bindIssuances(wallet, identityKey, mod, provider, async () => true, guard)
      const manager = new WalletPermissionsManager(wallet, 'admin.example', {
        encryptWalletMetadata: true,
        permissionModules: { color: host.decorate(mod) },
      })
      vi.spyOn(manager, 'ensureSpendingAuthorization').mockResolvedValue(true)
      vi.spyOn(manager, 'ensureProtocolPermission').mockResolvedValue(true)
      return {
        manager,
        recovery: issuanceRecovery(wallet),
        close: () => {
          host.dispose()
          mod.dispose()
        },
      }
    }
    const before = open()
    if (path !== 'reopen') {
      try {
        const app = new TtnColorAppWallet({ identityKey, active: () => true, provider, guard }, before.manager, 'profile', () => {})
        const studio = {
          getPublicKey: args => app.getPublicKey(args, 'studio.example'),
          getNetwork: args => app.getNetwork(args, 'studio.example'),
          getHeaderForHeight: args => app.getHeaderForHeight(args, 'studio.example'),
          createAction: args => app.createAction(args, 'studio.example'),
        } as import('@bsv/sdk').WalletInterface
        const issue = () => path === 'Studio'
          ? issueOrSend(studio, identityKey, '100')
          : issueOrSend(before.manager, identityKey, '100', undefined, provider)
        if (path === 'after broadcast') {
          await expect(issue()).rejects.toThrow('Issuance signed')
          expect(await guard.held()).not.toContain(txid)
          expect(await journal.isReleased(identityKey, 'ttn', txid)).toBe(true)
          expect(credit).not.toHaveBeenCalled()
          expect(await before.recovery.pending()).toEqual([txid])
          before.close()
          const next = open()
          try {
            await expect(issueOrSend(next.manager, identityKey, '100')).rejects.toThrow('Issuance signed')
            visible = true
            await expect(next.recovery.finish(txid)).resolves.toMatchObject({txid, units:100n})
            await expect(next.recovery.finish(txid)).rejects.toThrow()
            expect(await next.recovery.pending()).toEqual([])
            expect((await holdings(next.manager))[0]?.units).toBe(100n)
          } finally {
            next.close()
          }
        } else {
          const result = await issue()
          expect(result).toMatchObject({txid, id:txid + '_0', units:100n})
          expect(result.pending).toBeUndefined()
          expect(result.review).toBeUndefined()
          expect(await before.recovery.pending()).toEqual([])
          expect((await holdings(before.manager))[0]?.units).toBe(100n)
        }
        expect(guard.release).toHaveBeenCalledOnce()
        expect(guard.release).toHaveBeenCalledWith(identityKey, 'ttn', txid)
        expect(guard.release.mock.invocationCallOrder[0]).toBeLessThan(spendability.mock.invocationCallOrder[0])
        expect(spendability.mock.invocationCallOrder[0]).toBeLessThan(credit.mock.invocationCallOrder[0])
        expect(arc.posts.filter(p => p.txids.includes(txid))).toHaveLength(1)
        expect(credit).toHaveBeenCalledOnce()
        // The inventory read has its own permission, never a second spend.
        const sends = approve.mock.calls.filter(([, msg]) => JSON.parse(msg).type === 'color_send')
        expect(sends).toHaveLength(1)
        expect(sends[0][0]).toBe(path === 'Studio' ? 'studio.example' : 'color.local')
        expect(signed).toHaveBeenCalledOnce()
        expect(submit).toHaveBeenCalledOnce()
      } finally {
        before.close()
      }
      return
    }
    await expect(issueOrSend(before.manager, identityKey, '100')).rejects.toThrow('Issuance signed')
    expect(approve).toHaveBeenCalledOnce()
    const { issuanceCost, satoshis } = JSON.parse(approve.mock.calls[0][1])
    expect(issuanceCost).toEqual({ storage: 10, debit: 11 + satoshis.fee })
    expect(submit).toHaveBeenCalledOnce()
    expect(await before.recovery.pending()).toEqual([txid])
    before.close()
    const reopened = open()
    expect(await reopened.recovery.pending()).toEqual([txid])
    const req = await reqOf(txid)
    // Known inputs may leave storage with a six-byte, empty input BEEF.
    // Recovery loads the original funding proof, never a fresh payment.
    expect(Beef.fromBinary(req.inputBEEF).txs).toHaveLength(0)
    if (!(await guard.held()).includes(txid))
      await storage.attemptToPostReqsToNetwork([
        new (await import('@bsv/wallet-toolbox')).EntityProvenTxReq(req),
      ])
    expect(await guard.held()).toContain(txid)
    await reopened.recovery.finish(txid)
    expect(signed).toHaveBeenCalledOnce()
    expect(credit).toHaveBeenCalledOnce()
    expect(submit).toHaveBeenCalledTimes(2)
    const list = await holdings(reopened.manager)
    expect(list[0]?.units).toBe(100n)
    expect(await guard.held()).not.toContain(txid)
    expect(arc.posts.filter((p) => p.txids.includes(txid))).toHaveLength(1)
    expect(await reopened.recovery.pending()).toEqual([])

    const send = {holding: list[0], recipient: PrivateKey.fromRandom().toPublicKey().toString()}

    // Cancelling the initial cost review aborts before signing. Even a
    // second explicit review must prompt again, with no new payment.
    const cancelled = open()
    const prompt = vi.mocked(cancelled.manager.ensureSpendingAuthorization)
    prompt.mockRejectedValue(Object.assign(new Error('Permission denied.'), {code:'ERR_PERMISSION_DENIED'}))
    const preview = () => issueOrSend(cancelled.manager, identityKey, '1', send)
    await expect(preview()).rejects.toThrow('Permission denied.')
    expect(prompt).toHaveBeenCalledOnce()
    const { satoshis: debit, lineItems } = prompt.mock.calls[0][0]
    expect(lineItems).toEqual([
      { type: 'input', satoshis: 1, description: 'No input description provided' },
      { type: 'output', satoshis: 1, description: 'TTN 1Color value' },
      { type: 'output', satoshis: 1, description: 'No output description provided' },
      { type: 'fee', satoshis: debit - 11, description: 'Network fee' },
      { type: 'output', satoshis: 10, description: 'Storage service charge' },
    ])
    await expect(preview()).rejects.toThrow('Permission denied.')
    expect(prompt).toHaveBeenCalledTimes(2)
    expect((await holdings(cancelled.manager))[0].units).toBe(100n)
    expect(signed).toHaveBeenCalledOnce()
    expect(credit).toHaveBeenCalledOnce()
    cancelled.close()

    // A typed refusal from storage releases this selection only. A fresh
    // review can prepare the same inputs without signing or restarting.
    const detail = 'Storage method createAction failed: Insufficient funds in the available inputs to cover ' +
      'the cost of the required outputs and the transaction fee (36 more satoshis are needed, for a total of 37)'
    const shortfall = Object.assign(Error(detail), {
      code: 'WERR_INSUFFICIENT_FUNDS', moreSatoshisNeeded: 36,
    })
    const prepareSpend = vi.spyOn(wallet, 'createAction')
      .mockRejectedValueOnce(shortfall)
      .mockRejectedValueOnce(shortfall)
      .mockRejectedValueOnce(Error(detail))
    const transfer = () => issueOrSend(reopened.manager, identityKey, '5', send)
    for (let n = 1; n <= 2; n++) {
      await expect(transfer()).rejects.toThrow(/Nothing was charged.*36 TTN sats.*review/)
      expect(prepareSpend).toHaveBeenCalledTimes(n)
      expect((await holdings(reopened.manager))[0].units).toBe(100n)
    }
    // A text-only error is inconclusive and must leave the reservation in place.
    await expect(transfer()).rejects.toThrow(/Check Activity.*Do not send again/)
    await expect(transfer()).rejects.toThrow(/100 units.*reserved.*Activity.*refresh/)
    expect(prepareSpend).toHaveBeenCalledTimes(3)
    expect(signed).toHaveBeenCalledOnce()
    expect(credit).toHaveBeenCalledOnce()
    expect(submit).toHaveBeenCalledTimes(2)
    reopened.close()
  })

  test.each([false, true])('TTN receive credits once across restart (interrupted release %s)', async (interrupted) => {
    await prepare('ttn', header)
    const sender = PrivateKey.fromRandom().toPublicKey().toString()
    const prefix = '12'.repeat(16), suffix = '34'.repeat(16)
    const { T: deploy, t: deployment } = receipt([new OneColor().lock(null, 100n, Array(20).fill(8))])
    const id = deployment + '_0'
    const {publicKey} = await wallet.getPublicKey({
      protocolID: colorProtocolID(id, prefix, suffix), keyID: COLOR_KEY_ID, counterparty: sender, forSelf: true
    })
    const { T, t: txid } = receipt([new OneColor().lock(id, 5n, Hash.hash160(Utils.toArray(publicKey, 'hex')))])
    const code = ['1color-ttn', '1', id, txid, sender, prefix, suffix, '5'].join(':')
    const admission = async (_id: string, points: string[]) => ({
      type:'output-list' as const,
      outputs: [{outputIndex:0, beef:(points[0] === deployment + '.0' ? deploy : T).toBEEF()}]
    })
    const provider = {admission, spendability: vi.fn(admission), submit: vi.fn()}
    const ipc = { journal, withStorage: async (_id, _chain, fn) => fn(storage) }
    const release = vi.fn(async (who, chain, t) => releaseColorTx(ipc, who, chain, t))
    if (interrupted) release.mockRejectedValueOnce(Error('Lost reply'))
    vi.stubGlobal('window', {electronAPI: { colorGuard: {
      held: (who, chain) => journal.held(who, chain), release
    }}})
    const credit = vi.spyOn(wallet, 'internalizeAction')
    const add = (value = code) => receive(wallet, identityKey, provider, value, true, wallet)
    await expect(add(code.slice(0,-1) + '6')).rejects.toThrow(/do not match/)
    expect(credit).not.toHaveBeenCalled()
    provider.spendability.mockClear()
    const adding = add()
    const overlapping = add()
    await expect(overlapping).rejects.toThrow(/checking the transfer/)
    if (interrupted) {
      await expect(adding).rejects.toThrow(/Activity/)
      expect(await journal.held(identityKey, 'ttn')).toContain(txid)
    } else {
      await expect(adding).resolves.toEqual({txid, id, units:5n})
    }
    expect(credit).toHaveBeenCalledOnce()
    expect((await wallet.listOutputs({basket:assetBasket(id,'value')})).outputs.map(o=>o.outpoint)).toEqual([txid+'.0'])
    const reboot = async () => {
      const {WalletStorageManager, Wallet} = await import('@bsv/wallet-toolbox')
      const local = new WalletStorageManager(identityKey, storage)
      await local.makeAvailable()
      wallet = new Wallet({chain:'ttn', storage:local, keyDeriver:wallet.keyDeriver, services:storage.getServices()})
      return vi.spyOn(wallet, 'internalizeAction')
    }
    const after = await reboot()
    await expect(add()).resolves.toMatchObject({txid, units:5n, alreadyReceived:true})
    expect(after).not.toHaveBeenCalled()
    expect(await journal.held(identityKey, 'ttn')).not.toContain(txid)
    expect(release).toHaveBeenCalledTimes(interrupted ? 2 : 1)
    expect((await wallet.listOutputs({basket:assetBasket(id,'value')})).outputs.map(o=>o.outpoint)).toEqual([txid+'.0'])
    const reopened = await reboot()
    provider.spendability.mockRejectedValue(Error('Overlay unavailable'))
    await expect(add()).resolves.toMatchObject({txid, alreadyReceived:true})
    await expect(add(code.replace(prefix + ':' + suffix, suffix + ':' + prefix))).rejects.toThrow()
    await expect(add(code.slice(0,-1) + '6')).rejects.toThrow()
    const [row] = await storage.findOutputs({partial:{txid, vout:0}})
    await storage.updateOutput(row.outputId, {spendable:false})
    await expect(add()).resolves.toMatchObject({txid, alreadyReceived:true})
    expect(await wallet.listOutputs({basket: 'default'})).toMatchObject({totalOutputs:0})
    expect((await storage.findOutputs({partial:{txid, vout:0}}))[0].spendable).toBe(false)
    expect(reopened).not.toHaveBeenCalled()
    expect(provider.spendability).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledTimes(interrupted ? 2 : 1)
    expect(provider.submit).not.toHaveBeenCalled()
    expect(arc.posts.filter((p) => p.txids.includes(txid))).toHaveLength(1)
  })

  test('TTN Get paid imports only a proven local receipt, once, without a broadcast', async () => {
    await prepare('ttn', header)
    vi.stubEnv('VITE_COLOR_TTN', '1')
    const amount = 3000, outputIndex = 0, date = '2026-10-21'
    const derivationPrefix = Buffer.from(date).toString('base64')
    const derivationSuffix = Buffer.from('legacy').toString('base64')
    const senderIdentityKey = new PrivateKey(1).toPublicKey().toString()
    const { publicKey } = await wallet.getPublicKey({
      protocolID: [2, '3241645161d8'], keyID: derivationPrefix + ' ' + derivationSuffix,
      counterparty: 'anyone', forSelf: true
    })
    const tx = new Transaction()
    tx.addOutput({ satoshis: amount, lockingScript: new P2PKH().lock(PublicKey.fromString(publicKey).toAddress()) })
    const txid = tx.id('hex')
    const unproven = Buffer.from(tx.toAtomicBEEF()).toString('hex')
    tx.merklePath = MerklePath.fromCoinbaseTxidAndHeight(txid, 900)
    const atomicBEEF = Buffer.from(tx.toAtomicBEEF()).toString('hex')
    const deposit = { network: 'ttn', txid, atomicBEEF, senderIdentityKey, derivationPrefix, derivationSuffix, amount, outputIndex }
    const originalHeader = Array.from(Buffer.from(header, 'hex'))
    const subjectHeader = [...originalHeader.slice(0, 36), ...Buffer.from(txid, 'hex').reverse(), ...originalHeader.slice(68)]
    const tipHeader = Buffer.from(header, 'hex')
    tipHeader.writeUInt32LE(Math.floor(Date.now() / 1000), 68)
    vi.spyOn(storage.getServices(), 'getHeaderForHeight').mockImplementation(async (height) =>
      height === 900 ? subjectHeader : height === 1000 ? Array.from(tipHeader) : originalHeader)
    const sha = (b: Buffer) => createHash('sha256').update(b).digest()
    const script = sha(Buffer.from(tx.outputs[0].lockingScript.toHex(), 'hex')).reverse().toString('hex')
    const bestblockhash = sha(sha(tipHeader)).reverse().toString('hex')
    const tip = {chain: 'teratestnet', blocks: 1000, bestblockhash}
    const row = {tx_hash: txid, tx_pos: 0, height: 900, value: amount, status: 'confirmed', isSpentInMempoolTx: false}
    const unspent = {script, result: [row]}
    let answer: any = unspent, tipReads = 0, scriptReads = 0
    let liveTip = tip, age = 0, status = 200, changeDuringRead = false
    const base = 'https://api.woc-ttn.bsvblockchain.tech/v1/bsv/test/'
    const requests = vi.fn(async (url: string, init: RequestInit) => {
      expect(init).toMatchObject({headers:{'Cache-Control':'no-cache, no-store'}, redirect:'error', credentials:'omit'})
      expect(init.method ?? 'GET').toBe('GET')
      const isTip = url === base + 'chain/info'
      if (isTip) tipReads++
      else {
        expect(url).toBe(base + 'script/' + script + '/unspent/all')
        scriptReads++
        if (changeDuringRead) liveTip = {...tip, blocks: tip.blocks + 1}
      }
      return new Response(JSON.stringify(isTip ? liveTip : answer), {status: isTip ? 200 : status,
        headers:{ Date: new Date(Date.now() - age).toUTCString() }})
    })
    const signed = vi.spyOn(wallet, 'signAction')
    const credit = vi.spyOn(wallet, 'internalizeAction')
    const shown = vi.fn(key => key === 'payment-address-dates-v1:' + identityKey + ':ttn' ? JSON.stringify([date]) : null)
    vi.stubGlobal('localStorage', { getItem: shown })
    // Isolated main-process reader per case. Its rate limit has separate coverage.
    const read = (coin: Parameters<ReturnType<typeof createDepositReader>>[0]) =>
      createDepositReader(requests, base.slice(0, -1))(coin)
    vi.stubGlobal('window', {ttnCheckDeposit: read, electronAPI: { storage: {
      callMethod: async (who, network, method, args) => {
        expect([who, network, method]).toEqual([identityKey, 'ttn', 'findOutputs'])
        return { success: true, result: await storage.findOutputs(...args) }
      }
    } } })
    const review = (edit = {}) => reviewDeposit(wallet, identityKey, JSON.stringify({ ...deposit, ...edit }))
    for (const edit of [
      { network: 'main' }, { senderIdentityKey: identityKey }, { amount: amount + 1 },
      { outputIndex: 1 }, { txid: '11'.repeat(32) }, { derivationPrefix: 'AAAA' },
      { derivationSuffix: 'AAAA' }, { atomicBEEF: unproven }, { atomicBEEF: atomicBEEF + '00' },
    ]) await expect(review(edit)).rejects.toThrow()
    // Valid date and shape, but the active wallet never displayed it.
    shown.mockReturnValueOnce('[]')
    await expect(review()).rejects.toThrow()
    // Reusing the proof with another shown date must not change its owner.
    const otherDate = '2026-10-20'
    shown.mockReturnValueOnce(JSON.stringify([otherDate]))
    await expect(review({ derivationPrefix: Buffer.from(otherDate).toString('base64') })).rejects.toThrow()
    const headers = vi.mocked(storage.getServices().getHeaderForHeight)
    headers.mockImplementationOnce(async () => originalHeader).mockImplementationOnce(async () => originalHeader)
    await expect(review()).rejects.toThrow()
    const switchProfile = await review()
    vi.stubEnv('VITE_COLOR_TTN', '0')
    await expect(switchProfile.importOnce()).rejects.toThrow()
    vi.stubEnv('VITE_COLOR_TTN', '1')
    const tracker = vi.spyOn(wallet.getServices(), 'getChainTracker')
    tracker.mockResolvedValueOnce({isValidRootForHeight: async () => false, currentHeight: async () => 1000})
    await expect(review()).rejects.toThrow()
    vi.spyOn(wallet.storage, 'getStores').mockReturnValueOnce([{isActive:true, endpointURL:'https://remote.invalid'}])
    await expect(review()).rejects.toThrow()
    vi.stubEnv('VITE_COLOR_TTN', '0')
    await expect(review()).rejects.toThrow()
    vi.stubEnv('VITE_COLOR_TTN', '1')
    const preload = window as any
    preload.ttnCheckDeposit = undefined
    await expect(review()).rejects.toThrow(/Nothing was added/)
    preload.ttnCheckDeposit = read
    // A confirmed receipt can still be spent remotely after review. A local
    // absence and the internalizer's default spendable flag prove nothing.
    for (const changed of [
      { script, result: [] }, { script, result: [{...row, isSpentInMempoolTx: true}] },
      { script, result: [{...row, isSpentInMempoolTx: undefined}] },
      { script, result: [{...row, isSpentInMempoolTx: 'false'}] },
      { script, result: [row, {...row, isSpentInMempoolTx: true}] },
      { script: 'ab'.repeat(32), result: [row] }, { script, result: null },
      ...[{tx_hash:'11'.repeat(32)}, {tx_pos:1}, {height:901}, {value:amount+1}, {status:'unconfirmed'},
        {hex:'51'}].map(diff => ({script, result:[{...row, ...diff}]}))
    ]) {
      const approved = await review()
      answer = changed
      await expect(approved.importOnce()).rejects.toThrow(/Nothing was added/)
      await expect(review()).rejects.toThrow(/Nothing was added/)
      answer = unspent
    }
    const stale = await review()
    age = 90_000
    await expect(stale.importOnce()).rejects.toThrow(/Nothing was added/)
    age = 0
    const changedTip = await review()
    liveTip = {...tip, bestblockhash: 'aa'.repeat(32)}
    await expect(changedTip.importOnce()).rejects.toThrow(/Nothing was added/)
    liveTip = tip
    const movingTip = await review()
    changeDuringRead = true
    await expect(movingTip.importOnce()).rejects.toThrow(/Nothing was added/)
    changeDuringRead = false
    liveTip = tip
    const expired = await review()
    const later = Date.now() + 61_000
    vi.useFakeTimers({toFake:['Date']})
    try {
      vi.setSystemTime(later)
      await expect(expired.importOnce()).rejects.toThrow(/Nothing was added/)
    } finally {
      vi.useRealTimers()
    }
    status = 500
    await expect(review()).rejects.toThrow(/Nothing was added/)
    status = 200
    expect(credit).not.toHaveBeenCalled()
    expect((await wallet.listOutputs({basket: 'default'})).outputs).toEqual([])
    scriptReads = tipReads = 0
    const first = await review(), simultaneous = await review()
    expect(first).toMatchObject({ amount, date, outputIndex, txid })
    expect(credit).not.toHaveBeenCalled()
    const imported = first.importOnce()
    await expect(simultaneous.importOnce()).rejects.toThrow()
    await imported
    expect([scriptReads, tipReads]).toEqual([3, 6])
    await expect(review()).rejects.toThrow(/already/)
    await expect(first.importOnce()).rejects.toThrow()
    const outputs = await wallet.listOutputs({basket: 'default'})
    expect(outputs.outputs).toMatchObject([{ outpoint: txid + '.0', satoshis: amount, spendable: true }])
    expect(credit).toHaveBeenCalledOnce()
    expect(signed).not.toHaveBeenCalled()
    expect(arc.posts).toHaveLength(0)
  })
})
