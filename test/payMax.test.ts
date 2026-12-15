import { describe, expect, it, vi } from 'vitest'
import { LockingScript, P2PKH, PrivateKey, Transaction, UnlockingScript } from '@bsv/sdk'
import {
  DEFAULT_FEE_RATE, ESTIMATE_MARGIN_BYTES, MAX_POSSIBLE_SATOSHIS, estimateFee, feeFor, findMaxByDryRun,
  loadFeeRate, loadSpendableCoins, maxSendable, payPreview, rateFromFee, txSize
} from '../src/lib/pages/Dashboard/Payments/payMax'

describe('sizes and fees, as wallet-toolbox counts them', () => {
  it('sizes P2PKH transactions: 148 bytes an input, 34 an output, 10 of framing', () => {
    expect(txSize(1, 1)).toBe(192)
    expect(txSize(1, 2)).toBe(226)
    expect(txSize(3, 1)).toBe(10 + 3 * 148 + 34)
    // 253 inputs need a 3-byte count.
    expect(txSize(253, 1)).toBe(4 + 3 + 253 * 148 + 1 + 34 + 4)
  })
  it('rounds the fee up, per kB', () => {
    expect(feeFor(192, 250)).toBe(48)
    expect(feeFor(226, 250)).toBe(57)
    expect(feeFor(226, 100)).toBe(23)
    expect(feeFor(226, 1)).toBe(1)
    expect(feeFor(226, 0)).toBe(0)
  })
  it('reads the rate back from a fee, never above the real one', () => {
    for (const rate of [1, 50, 100, 250, 1000]) {
      for (const inputs of [1, 2, 7]) {
        const bytes = txSize(inputs, 1)
        const found = rateFromFee(feeFor(bytes, rate), bytes)
        expect(feeFor(bytes, found)).toBe(feeFor(bytes, rate))
      }
    }
  })
})

describe('maxSendable', () => {
  it('spends every coin and keeps back only the fee for that, with no change', () => {
    const max = maxSendable([10_000, 2_000, 500], 250)
    expect(max.inputs).toBe(3)
    expect(max.fee).toBe(feeFor(txSize(3, 1), 250))
    expect(max.amount).toBe(12_500 - max.fee)
  })
  it('charges a margin for an estimate', () => {
    expect(maxSendable([10_000], 250, ESTIMATE_MARGIN_BYTES).fee).toBe(feeFor(192 + ESTIMATE_MARGIN_BYTES, 250))
  })
  it('is 0 when there is nothing, or less than the fee', () => {
    expect(maxSendable([], 250)).toEqual({ amount: 0, fee: 0, inputs: 0 })
    expect(maxSendable([20], 250)).toEqual({ amount: 0, fee: 20, inputs: 1 })
    expect(maxSendable([0, -5, NaN], 250).amount).toBe(0)
  })
  it('its amount can always be paid: estimateFee funds it with every coin and no change', () => {
    const coins = [7, 120, 900, 15_000, 33_333]
    const max = maxSendable(coins, 250)
    expect(estimateFee(max.amount, coins, 250)).toEqual({ fee: max.fee, inputs: coins.length, change: false })
    expect(estimateFee(max.amount + 1, coins, 250)).toBeNull()
  })
})

describe('estimateFee', () => {
  it('pays from the smallest coin that covers it, with change back', () => {
    expect(estimateFee(1_000, [500, 5_000, 90_000], 250)).toEqual({ fee: feeFor(txSize(1, 2), 250), inputs: 1, change: true })
  })
  it('adds the largest coins when no single one covers it', () => {
    expect(estimateFee(9_000, [500, 5_000, 6_000], 250)).toEqual({ fee: feeFor(txSize(2, 2), 250), inputs: 2, change: true })
  })
  it('gives a remainder too small for change to the fee', () => {
    const fee = feeFor(txSize(1, 1), 250)
    expect(estimateFee(10_000 - fee - 10, [10_000], 250)).toEqual({ fee: fee + 10, inputs: 1, change: false })
  })
  it('is null when it can’t be paid, or for no amount', () => {
    expect(estimateFee(10_000, [10_000], 250)).toBeNull()
    expect(estimateFee(0, [10_000], 250)).toBeNull()
    expect(estimateFee(5, [], 250)).toBeNull()
  })
})

describe('payPreview', () => {
  const coins = [4_000, 6_000]
  it('shows the fee and what is left', () => {
    const preview = payPreview({ amount: 1_000, balance: 10_000, coins, rate: 250 })!
    expect(preview.fee).toBe(feeFor(txSize(1, 2), 250))
    expect(preview.after).toBe(10_000 - 1_000 - preview.fee)
    expect(preview.over).toBe(false)
    expect(preview.exact).toBe(false)
  })
  it('says when the amount and its fee are more than the wallet has', () => {
    const max = maxSendable(coins, 250).amount
    expect(payPreview({ amount: max, balance: 10_000, coins, rate: 250 })!.over).toBe(false)
    const over = payPreview({ amount: max + 1, balance: 10_000, coins, rate: 250 })!
    expect(over.over).toBe(true)
    expect(over.max).toBe(max)
    expect(over.after).toBe(0)
  })
  it('uses a dry run’s exact fee for its own amount, and its limit', () => {
    const dry = { amount: 9_940, fee: 60, inputs: 2 }
    expect(payPreview({ amount: 9_940, balance: 10_000, coins, rate: 250, max: dry })).toEqual({ fee: 60, exact: true, after: 0, max: 9_940, over: false })
    expect(payPreview({ amount: 9_941, balance: 10_000, coins, rate: 250, max: dry })!.over).toBe(true)
  })
  it('falls back to the balance as one coin before the coins are listed', () => {
    const preview = payPreview({ amount: 1_000, balance: 10_000, coins: null, rate: 250 })!
    expect(preview.max).toBe(10_000 - feeFor(txSize(1, 1), 250))
    expect(preview.fee).toBe(feeFor(txSize(1, 2), 250))
  })
  it('shows nothing without an amount or a balance', () => {
    expect(payPreview({ amount: null, balance: 10_000, coins, rate: 250 })).toBeNull()
    expect(payPreview({ amount: 0, balance: 10_000, coins, rate: 250 })).toBeNull()
    expect(payPreview({ amount: 5, balance: null, coins, rate: 250 })).toBeNull()
  })
})

describe('loadFeeRate', () => {
  it('uses the local rate, exact unless it waits for a restart', async () => {
    expect(await loadFeeRate('main', false, { get: async () => ({ effectiveRate: 100, restartRequired: false }) })).toEqual({ rate: 100, exact: true })
    expect(await loadFeeRate('main', false, { get: async () => ({ effectiveRate: 100, restartRequired: true }) })).toEqual({ rate: 100, exact: false })
  })
  it('assumes the default for remote storage, or when the rate can’t be read', async () => {
    const get = vi.fn()
    expect(await loadFeeRate('main', true, { get })).toEqual({ rate: DEFAULT_FEE_RATE, exact: false })
    expect(get).not.toHaveBeenCalled()
    expect(await loadFeeRate('main', false)).toEqual({ rate: DEFAULT_FEE_RATE, exact: false })
    expect(await loadFeeRate('main', false, { get: async () => { throw new Error('no') } })).toEqual({ rate: DEFAULT_FEE_RATE, exact: false })
  })
})

describe('loadSpendableCoins', () => {
  it('lists the default basket’s spendable outputs', async () => {
    const listOutputs = vi.fn(async () => ({ totalOutputs: 3, outputs: [{ satoshis: 5, spendable: true }, { satoshis: 7, spendable: false }, { satoshis: 9, spendable: true }] }))
    expect(await loadSpendableCoins({ listOutputs } as any, 'admin')).toEqual([5, 9])
    expect(listOutputs).toHaveBeenCalledWith({ basket: 'default', limit: 10000 }, 'admin')
  })
})

describe('findMaxByDryRun', () => {
  /** A signable sendMax transaction, as storage returns it: `coins` in, the max to `script` out, the rest as fee. */
  function signable(coins: number[], fee: number, script: string): number[] {
    const key = PrivateKey.fromRandom()
    const tx = new Transaction()
    for (const value of coins) {
      const source = new Transaction()
      source.addOutput({ lockingScript: new P2PKH().lock(key.toAddress()), satoshis: value })
      tx.addInput({ sourceTransaction: source, sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff })
    }
    tx.addOutput({ lockingScript: LockingScript.fromHex(script), satoshis: coins.reduce((a, b) => a + b, 0) - fee })
    return tx.toAtomicBEEF()
  }

  it('asks for the sentinel without signing or sending, reads the amount, and aborts', async () => {
    let asked: any
    const abortAction = vi.fn(async () => ({ aborted: true as const }))
    const createAction = vi.fn(async (args: any) => {
      asked = args
      return { signableTransaction: { reference: 'ref-1', tx: signable([6_000, 4_000], 60, args.outputs[0].lockingScript) } }
    })
    const result = await findMaxByDryRun({ createAction, abortAction } as any, 'admin', 10_000)
    expect(asked.outputs).toHaveLength(1)
    expect(asked.outputs[0].satoshis).toBe(MAX_POSSIBLE_SATOSHIS)
    expect(asked.options).toMatchObject({ signAndProcess: false, noSend: true, randomizeOutputs: false })
    expect(result).toEqual({ amount: 9_940, fee: 60, inputs: 2 })
    expect(abortAction).toHaveBeenCalledWith({ reference: 'ref-1' }, 'admin')
  })

  it('is null (estimate instead) when storage can’t do it, and has nothing to release', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const abortAction = vi.fn()
    const createAction = vi.fn(async () => { throw new Error('Insufficient funds in the available inputs') })
    expect(await findMaxByDryRun({ createAction, abortAction } as any, 'admin')).toBeNull()
    expect(abortAction).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('still aborts when the result can’t be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const abortAction = vi.fn(async () => ({ aborted: true as const }))
    const createAction = vi.fn(async () => ({ signableTransaction: { reference: 'ref-2', tx: [1, 2, 3] } }))
    expect(await findMaxByDryRun({ createAction, abortAction } as any, 'admin')).toBeNull()
    expect(abortAction).toHaveBeenCalledWith({ reference: 'ref-2' }, 'admin')
    warn.mockRestore()
  })

  it('says so when the reserved coins can’t be released (after a second try)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const abortAction = vi.fn(async () => { throw new Error('storage gone') })
    const createAction = vi.fn(async () => ({ signableTransaction: { reference: 'ref-3', tx: [1] } }))
    await expect(findMaxByDryRun({ createAction, abortAction } as any, 'admin')).rejects.toThrow(/most you can send/)
    expect(abortAction).toHaveBeenCalledTimes(2)
    error.mockRestore(); warn.mockRestore()
  })
})
