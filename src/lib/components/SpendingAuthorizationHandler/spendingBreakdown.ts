/**
 * Where the money in an app's payment request goes, from the line items the wallet's
 * permissions manager attaches to it.
 *
 * What a request carries (`PermissionRequest.spending` in @bsv/wallet-toolbox, as
 * `WalletPermissionsManager.computeNetSpend` builds it, mapped by PermissionQueueManager to
 * `SpendingRequest.lineItems`): `{ type: 'input' | 'output' | 'fee', description, satoshis }`.
 *
 *   - `output`: each output the app asked for, with the app's own description. No locking
 *     script, no address: who receives it is not in the request.
 *   - `input`: coins the app put in itself (they lower what the wallet pays).
 *   - `fee`: one item, `tx.getFee()`, written after the outputs. This is the network fee.
 *   - after the fee, the toolbox may add `{ type: 'output', description: 'Storage service
 *     charge' }` when the signer reports a higher exact spend than inputs/outputs/fee explain.
 *
 * The wallet's own change outputs are not listed (they are not a spend). So the request can't
 * show addresses, can't mark change and can't tell P2PKH from other scripts; the rows here are
 * what it truthfully holds.
 *
 * Pure: no React, no i18n. The component turns kinds into words.
 */

/** The wallet's own limit requests have no transaction items. A payment can carry the same description. */
const INCREASE_LIMIT = 'Increase spending limit'
const CREATE_LIMIT = 'Create a spending limit'
export const LIMIT_REQUEST_DESCRIPTIONS: readonly string[] = [INCREASE_LIMIT, CREATE_LIMIT]

export function limitRequestKind (description: unknown, lineItems: unknown): 'increase' | 'create' | null {
  if (lineItems != null && (!Array.isArray(lineItems) || lineItems.length > 0)) return null
  if (description === INCREASE_LIMIT) return 'increase'
  if (description === CREATE_LIMIT) return 'create'
  return null
}

export type BreakdownKind = 'output' | 'serviceCharge' | 'appInput' | 'other'

export interface BreakdownRow {
  kind: BreakdownKind
  /** The app's description; undefined when it gave none (the toolbox's placeholder text is dropped). */
  description?: string
  satoshis: number
}

export interface SpendingBreakdown {
  /** Outputs (in the app's order), then the storage service charge, then the app's own coins. */
  rows: BreakdownRow[]
  /** The network fee, from the request's `fee` item(s); null when the request has none. */
  fee: number | null
  /**
   * The part of the total the items don't explain (total − outputs − charges − fee + app coins),
   * when positive; otherwise 0. Not labelled as a fee: nothing in the request says what it is.
   */
  unexplained: number
}

// The trial request lists amounts, not scripts. In particular, an extra
// one-sat output is not proof of change or of a second recipient.
export function ttnRowLabel (row: BreakdownRow): string | undefined {
  if (row.kind === 'appInput') return row.description ? 'Input applied · ' + row.description : 'Input applied'
  if (row.kind === 'other' && !row.description) return 'Unlabeled item'
  if (row.kind !== 'output') return undefined
  if (!row.description) return 'Unlabeled output'
  if (row.description === 'TTN 1Color value' && row.satoshis === 1) return 'Test token output'
  return undefined
}

/** Rows shown before "Show all". */
export const COLLAPSED_ROW_COUNT = 3

/** The toolbox's placeholders when the app gave no description. */
const NO_DESCRIPTION = new Set(['No output description provided', 'No input description provided'])
/** The toolbox's description for the charge it appends after the fee. */
const SERVICE_CHARGE = 'Storage service charge'

const isSats = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/**
 * The permissions manager adds a typed fee after constructing and funding
 * the transaction. The live wallet balance then excludes reserved inputs and
 * may exclude unsigned change. Deducting this payment again is misleading.
 */
export function hasReservedInputs (lineItems: unknown): boolean {
  return Array.isArray(lineItems) && lineItems.some(item => item?.type === 'fee' && isSats(item.satoshis))
}

const cleanDescription = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text || NO_DESCRIPTION.has(text)) return undefined
  return text
}

/**
 * Sort a request's line items into "to" rows, the fee and any part of the total they leave
 * unexplained. Malformed items (no satoshis, negative, not an integer) are skipped.
 */
export function buildSpendingBreakdown (lineItems: unknown, total: number): SpendingBreakdown {
  const items = Array.isArray(lineItems) ? lineItems : []
  const outputs: BreakdownRow[] = []
  const charges: BreakdownRow[] = []
  const inputs: BreakdownRow[] = []
  let fee: number | null = null
  let feeSeen = false

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as { type?: unknown; description?: unknown; satoshis?: unknown }
    if (!isSats(item.satoshis)) continue
    const description = cleanDescription(item.description)
    switch (item.type) {
      case 'fee':
        fee = (fee ?? 0) + item.satoshis
        feeSeen = true
        break
      case 'input':
        inputs.push({ kind: 'appInput', description, satoshis: item.satoshis })
        break
      case 'output':
        // Only the toolbox appends items after the fee, so a "Storage service charge" there is
        // its charge; the same words before the fee are an app's own output description.
        if (feeSeen && item.description === SERVICE_CHARGE) {
          charges.push({ kind: 'serviceCharge', satoshis: item.satoshis })
        } else {
          outputs.push({ kind: 'output', description, satoshis: item.satoshis })
        }
        break
      default:
        // An item without a known type: shown with its own words, never read as a fee.
        outputs.push({ kind: 'other', description, satoshis: item.satoshis })
    }
  }

  const rows = [...outputs, ...charges, ...inputs]
  const out = rows.reduce((sum, row) => sum + (row.kind === 'appInput' ? -row.satoshis : row.satoshis), 0)
  const explained = out + (fee ?? 0)
  const unexplained = Number.isFinite(total) && total > explained ? total - explained : 0

  return { rows, fee, unexplained }
}

/** The rows to draw: all of them when expanded or when they fit, else the first few. */
export function visibleRows<T> (rows: T[], expanded: boolean, limit = COLLAPSED_ROW_COUNT): T[] {
  return expanded || rows.length <= limit ? rows : rows.slice(0, limit)
}

/** How many rows "Show all" would add. */
export function hiddenRowCount (rows: unknown[], expanded: boolean, limit = COLLAPSED_ROW_COUNT): number {
  return expanded ? 0 : Math.max(0, rows.length - limit)
}
