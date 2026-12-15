/**
 * The network fee of a payment this wallet sent, worked out from what the wallet records about it:
 * the coins it spent (listActions `includeInputs`: each input's `sourceSatoshis`) minus every
 * output the transaction made (`includeOutputs`). Kept free of React so it can be tested.
 *
 * Only for actions this wallet made and paid for (`isOutgoing`, with inputs it owns). The wallet
 * lists only its own inputs: when an app added someone else's coins, the sum would be wrong, so a
 * result that can't be a fee (below zero, or outputs missing from the list) is no fee at all.
 *
 * listActions can't ask for one transaction by ID, but it can by time (BRC-114 "action time
 * from / to" labels): the details sheet asks for the moment the action was made, with its inputs
 * and outputs, and picks it out by txid. One call when the time is known; when it isn't, one
 * light call first (labels only, narrowed by the action's own labels) to learn it. The same read,
 * with locking scripts, tells the sheet which collectible the action moved (activityCollectibles.ts).
 */
import type { WalletAction, WalletInterface } from '@bsv/sdk'

type Funded = Pick<WalletAction, 'isOutgoing' | 'inputs' | 'outputs' | 'satoshis'>

/** The fee in satoshis, or null when this action's numbers can't give one. */
export function feeOf(action: Funded): number | null {
  if (!action.isOutgoing || action.satoshis > 0) return null
  const inputs = action.inputs ?? [], outputs = action.outputs ?? []
  if (!inputs.length || !outputs.length) return null
  // Every output from 0 up must be listed, once: otherwise some of the money is unaccounted for.
  const indexes = new Set(outputs.map(output => output.outputIndex))
  if (indexes.size !== outputs.length || outputs.some(output => !Number.isInteger(output.outputIndex) || output.outputIndex < 0 || output.outputIndex >= outputs.length)) return null
  const spent = inputs.reduce((sum, input) => sum + (Number(input.sourceSatoshis) || 0), 0)
  const made = outputs.reduce((sum, output) => sum + (Number(output.satoshis) || 0), 0)
  const fee = spent - made
  // What the wallet lost can't be less than the fee it paid.
  if (!Number.isSafeInteger(fee) || fee < 0 || (action.satoshis < 0 && fee > -action.satoshis)) return null
  return fee
}

const TIME_LABEL = /^action time (\d{1,15})$/
const QUERY_TIME = /^action time (from|to) /

/** When the wallet says the action was made (its "action time <ms>" label), or undefined. */
export function exactActionTime(action: Pick<WalletAction, 'labels'>): number | undefined {
  for (const label of action.labels ?? []) {
    const match = TIME_LABEL.exec(label.trim())
    if (match) { const ms = Number(match[1]); if (Number.isSafeInteger(ms) && ms > 0) return ms }
  }
  return undefined
}

/** The labels that pick an action out (not times, which listActions reads as a filter). */
const ownLabels = (action: Pick<WalletAction, 'labels'>) => (action.labels ?? []).map(label => label.trim()).filter(label => label && !TIME_LABEL.test(label) && !QUERY_TIME.test(label) && !label.startsWith('ts:'))

/**
 * One action as the wallet records it, with its inputs and outputs (and, with `scripts`, their
 * locking scripts: what the details sheet reads a collectible from), or null when it can't be
 * found. `time`: when it was made (ms), if the screen knows.
 */
export async function readActionWithParts(wallet: Pick<WalletInterface, 'listActions'>, originator: string, action: Pick<WalletAction, 'txid' | 'labels'>, time?: number, scripts = false): Promise<WalletAction | null> {
  if (!action.txid) return null
  let when = time ?? exactActionTime(action)
  if (when === undefined) {
    const labels = ownLabels(action)
    if (!labels.length) return null
    const found = await wallet.listActions({ labels: ['action time from 0', ...labels], labelQueryMode: 'all', includeLabels: true, limit: 1000 }, originator)
    const match = found.actions.find(row => row.txid === action.txid)
    when = match ? exactActionTime(match) : undefined
    if (when === undefined) return null
  }
  // A second either side: the wallet may keep the time a little less exactly than it reports it.
  const from = Math.max(0, Math.floor(when) - 1000), to = Math.floor(when) + 1001
  const result = await wallet.listActions({
    labels: [`action time from ${from}`, `action time to ${to}`], includeInputs: true, includeOutputs: true,
    ...(scripts ? { includeInputSourceLockingScripts: true, includeOutputLockingScripts: true } : {}),
    limit: 50,
  }, originator)
  return result.actions.find(candidate => candidate.txid === action.txid) ?? null
}

/**
 * Reads one outgoing action's fee. `time`: when it was made (ms), if the screen knows. Null when
 * there is no fee to show (received, not funded here, or the wallet couldn't say).
 */
export async function readActionFee(wallet: Pick<WalletInterface, 'listActions'>, originator: string, action: Pick<WalletAction, 'txid' | 'isOutgoing' | 'satoshis' | 'labels'>, time?: number): Promise<number | null> {
  if (!action.txid || !action.isOutgoing || action.satoshis > 0) return null
  const row = await readActionWithParts(wallet, originator, action, time)
  return row ? feeOf(row) : null
}
