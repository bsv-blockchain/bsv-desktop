/**
 * "Max" and the network fee for a payment (Pay form, and "Move my money" when leaving a try-out wallet).
 *
 * Every payment the app makes is one P2PKH output (an address payment, or a BRC-29 payment to an
 * identity, live or through the message box) funded by the wallet's own change outputs, which are
 * P2PKH too. The wallet (wallet-toolbox `generateChange`) charges a fixed sat/kB rate on the
 * serialized size, `ceil(bytes / 1000 * rate)`, with the sizes below.
 *
 * How Max is worked out, most accurate first:
 *
 * 1. A dry run ({@link findMaxByDryRun}). wallet-toolbox has a real "send max": an output asking for
 *    the `maxPossibleSatoshis` sentinel is funded with every spendable change output and shrunk to
 *    exactly what is left after the fee (storage/methods/generateChange.ts; it is how
 *    `Wallet.sweepTo` empties a wallet). We ask for that with `signAndProcess: false, noSend: true`,
 *    read the amount the wallet settled on, and abort the action. Nothing is signed or broadcast; the
 *    aborted action is marked failed, which `listActions` (and so Activity) never lists. It uses the
 *    fee rate storage really runs with, local or remote, so it is exact. While it runs (well under a
 *    second) every coin is reserved, so it only runs when the user asks for Max, never as they type.
 *    The payment itself is then made for that exact amount: funding it takes every coin and leaves
 *    no change, so nothing is left behind.
 * 2. An estimate ({@link maxSendable}) when the dry run can't be used (a remote storage server too old
 *    to know the sentinel answers "insufficient funds"): the same formula over the wallet's spendable
 *    outputs and fee rate, with {@link ESTIMATE_MARGIN_BYTES} extra so a rate we can't read exactly
 *    can't make the payment fail for a few sats. What the margin leaves over is less than a change
 *    output is worth, so the wallet adds it to the fee instead of keeping it.
 *
 * While typing, {@link payPreview} shows the fee and the balance after it from the same formula
 * (an estimate: the wallet may add a change output or two more than assumed).
 */
import { P2PKH, PrivateKey, Transaction, type WalletInterface } from '@bsv/sdk'

/** wallet-toolbox's sendMax sentinel (storage/methods/maxPossibleSatoshis.ts; not exported by the client bundle). */
export const MAX_POSSIBLE_SATOSHIS = 2099999999999999
/** The local storage's default rate (electron/feeSettings.ts DEFAULT_STORAGE_FEE_RATE), used when the rate can't be read. */
export const DEFAULT_FEE_RATE = 250
/** A P2PKH unlocking script (signature + public key) and locking script, in bytes, as wallet-toolbox sizes them. */
export const P2PKH_UNLOCK_BYTES = 107
export const P2PKH_LOCK_BYTES = 25
/** Extra bytes charged by an estimated Max: one output's worth. */
export const ESTIMATE_MARGIN_BYTES = 34

const varIntSize = (n: number) => (n <= 0xfc ? 1 : n <= 0xffff ? 3 : n <= 0xffffffff ? 5 : 9)

/** Serialized size of a transaction spending `inputs` P2PKH outputs into `outputs` P2PKH outputs. */
export function txSize(inputs: number, outputs: number): number {
  const input = 32 + 4 + varIntSize(P2PKH_UNLOCK_BYTES) + P2PKH_UNLOCK_BYTES + 4
  const output = varIntSize(P2PKH_LOCK_BYTES) + P2PKH_LOCK_BYTES + 8
  return 4 + varIntSize(inputs) + inputs * input + varIntSize(outputs) + outputs * output + 4
}

/** The fee the wallet charges for `bytes` at `rate` sat/kB. */
export function feeFor(bytes: number, rate: number): number {
  return Math.ceil((bytes / 1000) * Math.max(0, rate))
}

/** The highest rate (sat/kB) that charges `fee` for `bytes`: a fee seen in a dry run tells us the rate in use. */
export function rateFromFee(fee: number, bytes: number): number {
  return bytes > 0 && fee > 0 ? Math.floor((fee * 1000) / bytes) : 0
}

const positive = (coins: readonly number[]) => coins.filter(value => Number.isSafeInteger(value) && value > 0)

export interface MaxResult {
  /** The most that can be sent (0 when the fee alone is more than the coins). */
  amount: number
  /** The network fee for sending it. */
  fee: number
  /** How many coins it spends (all of them). */
  inputs: number
}

/**
 * The most `coins` can send in one P2PKH payment at `rate`: all of them, less the fee for spending
 * them all with no change. `marginBytes` charges a few bytes more, for an estimate.
 */
export function maxSendable(coins: readonly number[], rate: number, marginBytes = 0): MaxResult {
  const spendable = positive(coins)
  const total = spendable.reduce((sum, value) => sum + value, 0)
  if (!spendable.length) return { amount: 0, fee: 0, inputs: 0 }
  const fee = feeFor(txSize(spendable.length, 1) + marginBytes, rate)
  return { amount: Math.max(0, total - fee), fee: Math.min(fee, total), inputs: spendable.length }
}

export interface FeeEstimate {
  fee: number
  inputs: number
  /** Whether a change output comes back to the wallet. */
  change: boolean
}

/**
 * The fee for paying `amount` from `coins` at `rate`, picking coins the way wallet-toolbox does: the
 * smallest coin that covers what is still needed, else the largest left. Null when the coins can't
 * pay it and its fee. A remainder too small to be worth a change output goes to the fee.
 */
export function estimateFee(amount: number, coins: readonly number[], rate: number): FeeEstimate | null {
  if (!(amount > 0)) return null
  const left = [...positive(coins)].sort((a, b) => a - b)
  // A change output is only made when it is worth twice the cost of spending it later.
  const dust = Math.max(1, feeFor(txSize(1, 1), rate) * 2)
  let funded = 0, inputs = 0
  while (left.length) {
    const needed = amount + feeFor(txSize(inputs + 1, 2), rate) + dust - funded
    const index = left.findIndex(value => value >= needed)
    const [coin] = left.splice(index === -1 ? left.length - 1 : index, 1)
    funded += coin; inputs++
    if (funded - amount - feeFor(txSize(inputs, 2), rate) >= dust) return { fee: feeFor(txSize(inputs, 2), rate), inputs, change: true }
  }
  if (inputs && funded - amount >= feeFor(txSize(inputs, 1), rate)) return { fee: funded - amount, inputs, change: false }
  return null
}

export interface PayPreview {
  /** The network fee: exact when it is Max's own fee from a dry run, else an estimate. */
  fee: number
  exact: boolean
  /** What stays in the wallet afterwards (never below 0). */
  after: number
  /** The most that can be sent. */
  max: number
  /** The amount and its fee are more than the wallet has. */
  over: boolean
}

/**
 * What the Pay form says under the amount. `max` is the dry run's result when there is one (it wins
 * over the estimate for its own amount and for the limit), `coins` the spendable outputs.
 */
export function payPreview(o: { amount: number | null; balance: number | null; coins: readonly number[] | null; rate: number; max?: MaxResult | null }): PayPreview | null {
  const { amount, balance, coins, rate, max } = o
  if (!(typeof amount === 'number' && amount > 0) || balance === null) return null
  const limit = max ?? maxSendable(coins && coins.length ? coins : [balance], rate)
  if (max && amount === max.amount) return { fee: max.fee, exact: true, after: Math.max(0, balance - amount - max.fee), max: max.amount, over: false }
  const over = amount > limit.amount
  // The coins as listed may lag the balance by a moment; the balance is what the user sees.
  const estimate = coins && coins.length ? estimateFee(amount, coins, rate) : null
  const fee = estimate?.fee ?? feeFor(txSize(Math.max(1, limit.inputs), 2), rate)
  return { fee, exact: false, after: Math.max(0, balance - amount - fee), max: limit.amount, over }
}

export interface FeeRate {
  rate: number
  /** The rate storage is running with right now (false: a guess, or a change that waits for a restart). */
  exact: boolean
}

type FeesApi = { get: (chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<{ effectiveRate: number; restartRequired: boolean }> }

/**
 * The fee rate for estimates: local storage's (Settings → Transaction fees), which applies from
 * launch, so a change waiting for a restart makes it a guess. A remote storage server sets its own
 * rate, which the app can't read: {@link DEFAULT_FEE_RATE} is assumed until a dry run shows the real one.
 */
export async function loadFeeRate(chain: string, remote: boolean, fees?: FeesApi): Promise<FeeRate> {
  if (remote || !fees) return { rate: DEFAULT_FEE_RATE, exact: false }
  try {
    const view = await fees.get(chain as 'main')
    const rate = Number(view?.effectiveRate)
    if (Number.isFinite(rate) && rate > 0) return { rate, exact: !view.restartRequired }
  } catch { /* the default, then */ }
  return { rate: DEFAULT_FEE_RATE, exact: false }
}

/** The spendable P2PKH outputs (satoshis each) the wallet funds payments from. */
export async function loadSpendableCoins(wallet: Pick<WalletInterface, 'listOutputs'>, originator: string): Promise<number[]> {
  const result = await wallet.listOutputs({ basket: 'default', limit: 10000 }, originator)
  return (result.outputs ?? []).filter(output => output.spendable !== false).map(output => output.satoshis)
}

/**
 * Asks the wallet itself for the most it can send (see the top of this file): a sendMax action that
 * is never signed, then aborted. Resolves to null when the wallet can't (nothing to send, or storage
 * that doesn't know the sentinel); throws only when the reserved coins could not be released.
 */
export async function findMaxByDryRun(wallet: Pick<WalletInterface, 'createAction' | 'abortAction'>, originator: string, balance?: number | null): Promise<MaxResult | null> {
  // Any P2PKH script has the payment's size; this key is thrown away (nothing is ever signed or sent).
  const lockingScript = new P2PKH().lock(PrivateKey.fromRandom().toAddress()).toHex()
  let reference: string | undefined
  try {
    const result = await wallet.createAction({
      description: 'Work out the most that can be sent',
      outputs: [{ lockingScript, satoshis: MAX_POSSIBLE_SATOSHIS, outputDescription: 'Max amount check' }],
      options: { signAndProcess: false, noSend: true, randomizeOutputs: false }
    }, originator)
    reference = result.signableTransaction?.reference
    const beef = result.signableTransaction?.tx ?? result.tx
    if (!beef) return null
    const tx = Transaction.fromAtomicBEEF(beef)
    const output = tx.outputs.find(o => o.lockingScript.toHex() === lockingScript)
    const amount = output?.satoshis
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 || amount >= MAX_POSSIBLE_SATOSHIS) return null
    // The fee from the inputs' own amounts (the BEEF carries them); else what the balance says is left.
    let fee = NaN
    try { fee = Number(tx.getFee()) } catch { /* inputs without their source transactions */ }
    if (!Number.isSafeInteger(fee) || fee < 0) fee = typeof balance === 'number' ? Math.max(0, balance - amount) : 0
    return { amount, fee, inputs: tx.inputs.length }
  } catch (error) {
    console.warn('[Payments] Max dry run unavailable, estimating instead:', error)
    return null
  } finally {
    if (reference) await release(wallet, reference, originator)
  }
}

/** Gives the coins a dry run reserved back (tried twice; the monitor fails abandoned actions later anyway). */
async function release(wallet: Pick<WalletInterface, 'abortAction'>, reference: string, originator: string): Promise<void> {
  let problem: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try { if ((await wallet.abortAction({ reference }, originator)).aborted) return } catch (error) { problem = error }
  }
  console.error('[Payments] Max dry run could not release its coins:', problem)
  throw new Error('Couldn’t work out the most you can send. Try again in a minute.')
}
