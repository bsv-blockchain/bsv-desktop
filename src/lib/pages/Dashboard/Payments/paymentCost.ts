import { Transaction, type CreateActionResult, type WalletInterface } from '@bsv/sdk'
import { readActionCost, type ActionCost } from '@bsv/wallet-toolbox-client'

export interface FinalReview {
  confirm: (cost: Readonly<ActionCost>) => Promise<boolean>
  current: () => boolean
}

export const REVIEW_CANCELLED = 'Review cancelled.'

/** Verify the funded output, not a display estimate. Re-read before signing. */
export async function approvePayment(result: CreateActionResult, script: string, amount: number, review: FinalReview) {
  const inspect = () => {
    if (!review.current() || result.tx) throw Error('Payment changed. Review the details again.')
    const cost = readActionCost(result, amount, 0)
    const tx = Transaction.fromAtomicBEEF(result.signableTransaction!.tx)
    const output = tx.outputs[0]
    if (output?.lockingScript.toHex() !== script || output.satoshis !== amount) throw Error('Could not verify the recipient and amount.')
    return { cost, template: tx.toHex() }
  }
  const { cost, template } = inspect()
  if ((await review.confirm(cost)) !== true) throw Error(REVIEW_CANCELLED)
  const next = inspect()
  if (next.template !== template || next.cost.total !== cost.total || next.cost.reference !== cost.reference) {
    throw Error('Payment changed. Review the details again.')
  }
  return cost.reference
}

export class AddressPaymentUncertain extends Error {
  constructor() { super('Check this payment in Activity before sending again. The wallet could not confirm the result.') }
}

export async function sendToAddress(
  wallet: WalletInterface, originator: string, lockingScript: string, amount: number, label: string, review: FinalReview
) {
  const result = await wallet.createAction({
    description: 'Sent BSV to address',
    outputs: [{ lockingScript, satoshis: amount, outputDescription: 'BSV payment' }],
    labels: ['legacy', 'outbound', label],
    options: { signAndProcess: false, randomizeOutputs: false, acceptDelayedBroadcast: false }
  }, originator)
  const reference = result.signableTransaction?.reference
  if (!reference) throw new AddressPaymentUncertain()
  try {
    await approvePayment(result, lockingScript, amount, review)
    if (!review.current()) throw Error('The active wallet changed.')
  } catch (error) {
    try {
      if (!(await wallet.abortAction({ reference }, originator)).aborted) throw new Error()
    } catch {
      throw new Error('The wallet could not release the reserved funds. Check Activity before trying again.')
    }
    throw error
  }
  try {
    const signed = await wallet.signAction({ reference, spends: {}, options: { acceptDelayedBroadcast: false } }, originator)
    if (!signed.txid) throw new AddressPaymentUncertain()
    return signed.txid
  } catch {
    // Submission can precede a lost reply. Never abort or create a replacement.
    throw new AddressPaymentUncertain()
  }
}
