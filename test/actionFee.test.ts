import { describe, expect, it, vi } from 'vitest'
import { exactActionTime, feeOf, readActionFee } from '../src/lib/pages/Dashboard/activity/actionFee'

const txid = 'a'.repeat(64)
const out = (outputIndex: number, satoshis: number) => ({ outputIndex, satoshis, spendable: false, tags: [], outputDescription: '' })
const input = (sourceSatoshis: number) => ({ sourceOutpoint: `${'b'.repeat(64)}.0`, sourceSatoshis, inputDescription: '', sequenceNumber: 0 })
// Paid 1,000 to someone from a 5,000 coin, 3,988 back as change: 12 sats fee, the wallet is 1,012 down.
const paid = { txid, isOutgoing: true, satoshis: -1012, inputs: [input(5000)], outputs: [out(0, 1000), out(1, 3988)], labels: [], status: 'completed', description: 'Sent BSV', version: 1, lockTime: 0 } as any

describe('network fee: worked out from the wallet’s own numbers', () => {
  it('is what was spent minus every output', () => {
    expect(feeOf(paid)).toBe(12)
  })
  it('is never shown for a payment received', () => {
    expect(feeOf({ ...paid, isOutgoing: false })).toBeNull()
    expect(feeOf({ ...paid, satoshis: 500 })).toBeNull()
  })
  it('needs this wallet’s inputs and every output', () => {
    expect(feeOf({ ...paid, inputs: [] })).toBeNull()
    expect(feeOf({ ...paid, inputs: undefined })).toBeNull()
    expect(feeOf({ ...paid, outputs: [out(1, 3988)] })).toBeNull() // output 0 missing
    expect(feeOf({ ...paid, outputs: [out(0, 1000), out(0, 3988)] })).toBeNull() // repeated
  })
  it('isn’t a fee when the numbers can’t be one (someone else’s coins went in)', () => {
    expect(feeOf({ ...paid, inputs: [input(1000)] })).toBeNull() // below zero
    expect(feeOf({ ...paid, satoshis: -5 })).toBeNull() // more than the wallet lost
  })
  it('reads the exact time label only', () => {
    expect(exactActionTime({ labels: ['outbound', 'action time 1700000000123'] })).toBe(1700000000123)
    expect(exactActionTime({ labels: ['ts:1700000000123'] })).toBeUndefined()
  })
})

describe('network fee: one call for the action', () => {
  it('asks for that moment with inputs and outputs, and picks the action by txid', async () => {
    const listActions = vi.fn(async () => ({ totalActions: 2, actions: [{ ...paid, txid: 'f'.repeat(64), inputs: [input(9)], outputs: [out(0, 1)] }, paid] }))
    await expect(readActionFee({ listActions } as any, 'admin', paid, 1_700_000_000_500)).resolves.toBe(12)
    expect(listActions).toHaveBeenCalledTimes(1)
    const [args, originator] = listActions.mock.calls[0] as any
    expect(originator).toBe('admin')
    expect(args.includeInputs).toBe(true)
    expect(args.includeOutputs).toBe(true)
    expect(args.labels).toEqual(['action time from 1699999999500', 'action time to 1700000001501'])
  })
  it('uses the time on the action when the screen has none', async () => {
    const listActions = vi.fn(async () => ({ totalActions: 1, actions: [paid] }))
    await readActionFee({ listActions } as any, 'admin', { ...paid, labels: ['action time 2000'] })
    expect(listActions).toHaveBeenCalledTimes(1)
    expect((listActions.mock.calls[0] as any)[0].labels).toEqual(['action time from 1000', 'action time to 3001'])
  })
  it('without any time, first learns it from a light call narrowed by the action’s labels', async () => {
    const listActions = vi.fn()
      .mockResolvedValueOnce({ totalActions: 1, actions: [{ ...paid, labels: ['outbound', 'action time 5000'] }] })
      .mockResolvedValueOnce({ totalActions: 1, actions: [paid] })
    await expect(readActionFee({ listActions } as any, 'admin', { ...paid, labels: ['outbound', 'legacy'] })).resolves.toBe(12)
    const first = listActions.mock.calls[0][0]
    expect(first).toMatchObject({ labels: ['action time from 0', 'outbound', 'legacy'], labelQueryMode: 'all' })
    expect(first.includeInputs).toBeUndefined()
  })
  it('makes no call for a payment received', async () => {
    const listActions = vi.fn()
    await expect(readActionFee({ listActions } as any, 'admin', { ...paid, isOutgoing: false, satoshis: 1000 }, 1)).resolves.toBeNull()
    expect(listActions).not.toHaveBeenCalled()
  })
})
