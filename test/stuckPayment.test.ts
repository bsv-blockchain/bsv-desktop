/**
 * Stuck payments, fixed from the payment itself: which actions get Send again and Cancel payment
 * (activity/stuckPayment.ts), and the main process's Send again (electron/storage.ts,
 * rebroadcastAction) against stub storage.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CANCELLABLE_STATUSES, PROBLEM_STATUSES, RESEND_AFTER_MS, canCancelStatus, cancelOutcome, resendOutcomeKey, stuckPaymentActions,
} from '../src/lib/pages/Dashboard/activity/stuckPayment'
import { REBROADCAST_METHOD, rebroadcastOutcomeOf, storageManager } from '../electron/storage'
import { walletStorageKey } from '../electron/wallet-portability/bindings'

const txid = 'ab'.repeat(32)
const now = 1_800_000_000_000
const mine = (status: string, ageMs?: number) => ({ status, isOutgoing: true, txid, time: ageMs === undefined ? undefined : now - ageMs })

describe('which payments get which button', () => {
  it('offers Cancel exactly for what abortAction takes', () => {
    expect([...CANCELLABLE_STATUSES].sort()).toEqual(['nosend', 'unprocessed', 'unsigned'])
    for (const status of ['unsigned', 'nosend', 'unprocessed']) expect(stuckPaymentActions(mine(status, 0), now).cancel).toBe(true)
    for (const status of ['sending', 'unproven', 'completed', 'failed', 'nonfinal', 'unknown']) expect(stuckPaymentActions(mine(status, 0), now).cancel).toBe(false)
  })

  it('offers Send again for delayed submission only', () => {
    expect(stuckPaymentActions(mine('sending', 30_000), now).resend).toBe(false)
    expect(stuckPaymentActions(mine('sending', RESEND_AFTER_MS.sending), now).resend).toBe(true)
    expect(stuckPaymentActions(mine('unprocessed', 5 * 60_000), now)).toEqual({ resend: true, cancel: true })
    expect(stuckPaymentActions(mine('unproven', 10 * 60_000), now).resend).toBe(false)
    expect(stuckPaymentActions(mine('unproven', 45 * 60_000), now)).toEqual({ resend: false, cancel: false })
  })

  it('never offers Send again for unsigned, kept-back, failed or confirmed payments', () => {
    for (const status of ['unsigned', 'nosend', 'failed', 'completed', 'unproven']) expect(stuckPaymentActions(mine(status, 24 * 3_600_000), now).resend).toBe(false)
    expect(stuckPaymentActions(mine('completed', 24 * 3_600_000), now)).toEqual({ resend: false, cancel: false })
  })

  it('counts an unknown age as old enough', () => {
    expect(stuckPaymentActions(mine('unproven'), now).resend).toBe(false)
    expect(stuckPaymentActions(mine('sending'), now).resend).toBe(true)
    expect(stuckPaymentActions({ ...mine('sending'), time: Number.NaN }, now).resend).toBe(true)
  })

  it('offers nothing for money received, or without a transaction ID or status', () => {
    expect(stuckPaymentActions({ ...mine('unprocessed', 600_000), isOutgoing: false }, now)).toEqual({ resend: false, cancel: false })
    expect(stuckPaymentActions({ ...mine('unprocessed', 600_000), txid: '' }, now)).toEqual({ resend: false, cancel: false })
    expect(stuckPaymentActions({ isOutgoing: true, txid }, now)).toEqual({ resend: false, cancel: false })
  })

  it('agrees with Troubleshooting', () => {
    expect(PROBLEM_STATUSES).toEqual(['failed', 'unsigned', 'unprocessed', 'nosend'])
    expect(canCancelStatus('nosend')).toBe(true)
    expect(canCancelStatus('failed')).toBe(false)
    expect(canCancelStatus(undefined)).toBe(false)
  })
})

describe('what people are told', () => {
  it('names each Send again outcome, anything unknown as unavailable', () => {
    expect(resendOutcomeKey('sent')).toBe('stuck_resend_sent')
    expect(resendOutcomeKey('doubleSpend')).toBe('stuck_resend_double_spend')
    expect(resendOutcomeKey('refused')).toBe('stuck_resend_refused')
    expect(resendOutcomeKey('offline')).toBe('stuck_resend_offline')
    expect(resendOutcomeKey(undefined)).toBe('stuck_resend_unavailable')
  })

  it('reads abortAction answers, BRC-177 ones included', () => {
    expect(cancelOutcome({ aborted: true })).toBe('cancelled')
    expect(cancelOutcome({ __abortAction: 'brc177-cancelled' })).toBe('cancelled')
    expect(cancelOutcome({ __abortAction: 'brc177-reclaim-requested', transactionId: 1 })).toBe('pending')
    expect(cancelOutcome({ __abortAction: 'brc177-reclaim-in-progress' })).toBe('pending')
    expect(cancelOutcome({ __abortAction: 'brc177-target-protected' })).toBe('too-late')
    expect(cancelOutcome(undefined)).toBe('cancelled')
  })
})

describe('broadcast results', () => {
  const result = (...txidResults: any[]) => ({ name: 'x', status: 'error', txidResults }) as any
  it('takes a double spend over anything else, then any success', () => {
    expect(rebroadcastOutcomeOf([result({ txid, status: 'success' }), result({ txid, status: 'error', doubleSpend: true })], txid)).toBe('doubleSpend')
    expect(rebroadcastOutcomeOf([result({ txid, status: 'error', serviceError: true }), result({ txid, status: 'success', alreadyKnown: true })], txid)).toBe('sent')
  })
  it('is refused on a real error, offline when only services failed or nobody answered', () => {
    expect(rebroadcastOutcomeOf([result({ txid, status: 'error' })], txid)).toBe('refused')
    expect(rebroadcastOutcomeOf([result({ txid, status: 'error', serviceError: true })], txid)).toBe('offline')
    expect(rebroadcastOutcomeOf([result({ txid: 'cd'.repeat(32), status: 'success' })], txid)).toBe('offline')
    expect(rebroadcastOutcomeOf(undefined, txid)).toBe('offline')
  })
})

describe('main process: Send again', () => {
  const identityKey = '02' + '11'.repeat(32)
  const chain = 'test' as const
  const key = walletStorageKey(identityKey, chain)
  const storages = (storageManager as any).storages as Map<string, unknown>
  const req = { txid, rawTx: [1, 2, 3], inputBEEF: [4, 5, 6], status: 'unsent', notify: JSON.stringify({ transactionIds: [7] }), history: '{}' }

  function stub(status: string, opts: { isOutgoing?: boolean; req?: unknown; services?: boolean } = {}) {
    const postBeef = vi.fn().mockResolvedValue([{ name: 'arcade', status: 'success', txidResults: [{ txid, status: 'success' }] }])
    const storage = {
      findTransactions: vi.fn().mockResolvedValue([{ transactionId: 7, txid, status, isOutgoing: opts.isOutgoing ?? true }]),
      findProvenTxReqs: vi.fn().mockResolvedValue(opts.req === undefined ? [req] : opts.req === null ? [] : [opts.req]),
      getServices: vi.fn(() => { if (opts.services === false) throw new Error('Must setServices first.'); return { postBeef } }),
      mergeReqToBeefToShareExternally: vi.fn().mockResolvedValue(undefined),
      attemptToPostReqsToNetwork: vi.fn().mockResolvedValue({ status: 'success', details: [{ txid, status: 'doubleSpend' }] }),
    }
    storages.set(key, storage)
    return { storage, postBeef }
  }

  afterEach(() => { storages.delete(key); vi.restoreAllMocks() })

  it('is reached through the storage call channel, past the allow-list', async () => {
    const { storage } = stub('sending')
    await expect(storageManager.callStorageMethod(identityKey, chain, REBROADCAST_METHOD, [txid])).resolves.toEqual({ txid, outcome: 'doubleSpend' })
    expect(storage.attemptToPostReqsToNetwork).toHaveBeenCalledTimes(1)
  })

  it('posts an accepted payment as-is, without touching its status', async () => {
    const { storage, postBeef } = stub('unproven')
    await expect(storageManager.rebroadcastAction(identityKey, chain, txid.toUpperCase())).resolves.toEqual({ txid, outcome: 'sent' })
    expect(storage.mergeReqToBeefToShareExternally).toHaveBeenCalledTimes(1)
    expect(postBeef).toHaveBeenCalledWith(expect.anything(), [txid])
    expect(storage.attemptToPostReqsToNetwork).not.toHaveBeenCalled()
  })

  it('refuses received, failed, confirmed and unsigned payments, and ones without a signed copy', async () => {
    for (const status of ['failed', 'completed', 'unsigned', 'nosend']) {
      stub(status)
      await expect(storageManager.rebroadcastAction(identityKey, chain, txid)).resolves.toEqual({ txid, outcome: 'unavailable' })
    }
    stub('sending', { isOutgoing: false })
    await expect(storageManager.rebroadcastAction(identityKey, chain, txid)).resolves.toEqual({ txid, outcome: 'unavailable' })
    stub('sending', { req: null })
    await expect(storageManager.rebroadcastAction(identityKey, chain, txid)).resolves.toEqual({ txid, outcome: 'unavailable' })
    stub('sending', { req: { ...req, rawTx: undefined } })
    await expect(storageManager.rebroadcastAction(identityKey, chain, txid)).resolves.toEqual({ txid, outcome: 'unavailable' })
  })

  it('never opens storage, needs services, and checks the txid', async () => {
    await expect(storageManager.rebroadcastAction(identityKey, chain, txid)).rejects.toThrow(/Storage manager not available/)
    expect(storages.has(key)).toBe(false)
    stub('sending', { services: false })
    await expect(storageManager.rebroadcastAction(identityKey, chain, txid)).rejects.toThrow(/Services not set/)
    await expect(storageManager.rebroadcastAction(identityKey, chain, 'nope')).rejects.toThrow(/WERR_INVALID_PARAMETER/)
  })
})
