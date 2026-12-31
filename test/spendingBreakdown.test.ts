import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  buildSpendingBreakdown, limitRequestKind, ttnRowLabel, hasReservedInputs, visibleRows, hiddenRowCount, COLLAPSED_ROW_COUNT,
} from '../src/lib/components/SpendingAuthorizationHandler/spendingBreakdown'

// Line items as WalletPermissionsManager.computeNetSpend builds them: caller inputs, caller
// outputs, then one fee item; a storage service charge, when any, comes after the fee.
const output = (satoshis: number, description = 'Pay for article') => ({ type: 'output', satoshis, description })
const input = (satoshis: number, description = 'Token to redeem') => ({ type: 'input', satoshis, description })
const fee = (satoshis: number) => ({ type: 'fee', satoshis, description: 'Network fee' })

describe('monthly limit requests', () => {
  it.each([
    ['Increase spending limit', 'increase'],
    ['Create a spending limit', 'create'],
  ])('keeps itemized payments named "%s" in the regular payment flow', (description, kind) => {
    expect(limitRequestKind(description, [])).toBe(kind)
    expect(limitRequestKind(description, undefined)).toBe(kind)
    for (const items of [[output(499), fee(1)], [fee(0)], [input(1)], [{}], { length: 0 }]) {
      expect(limitRequestKind(description, items)).toBeNull()
    }
    expect(limitRequestKind('Pay for article', [])).toBeNull()
  })
})

describe('funded spending requests', () => {
  it('does not deduct a payment from its already reserved balance', () => {
    const lines = [input(1), output(1), output(1), fee(120)]
    expect(hasReservedInputs(lines)).toBe(true)
    expect(buildSpendingBreakdown(lines, 121).fee).toBe(120)
    expect(hasReservedInputs([fee(0)])).toBe(true)
  })

  it('keeps a TTN transfer cost exact without guessing which output returns change', () => {
    const lines = [
      input(1, 'No input description provided'), output(1, 'TTN 1Color value'),
      output(1, 'No output description provided'), fee(120),
    ]
    const bill = buildSpendingBreakdown(lines, 121)
    expect(bill.rows.map(ttnRowLabel)).toEqual(['Test token output', 'Unlabeled output', 'Input applied'])
    expect(bill.rows.map(r => r.kind === 'appInput' ? -r.satoshis : r.satoshis)).toEqual([1, 1, -1])
    expect([bill.fee, bill.unexplained]).toEqual([120, 0])
    const unusual = buildSpendingBreakdown([
      output(2, 'TTN 1Color value'), output(7, 'Unverified name'), input(1, 'Other source'),
      { type: 'unknown', satoshis: 1 }, fee(2), output(10, 'Storage service charge'),
    ], 21)
    expect(unusual.rows.map(ttnRowLabel)).toEqual([undefined, undefined, 'Unlabeled item', undefined, 'Input applied · Other source'])
  })

  it('leaves balance checks intact for requests without a wallet fee', () => {
    expect(hasReservedInputs(undefined)).toBe(false)
    expect(hasReservedInputs([output(100, 'Network fee')])).toBe(false)
    expect(hasReservedInputs([null, fee(-1), fee(1.5)])).toBe(false)
  })
})

describe('buildSpendingBreakdown', () => {
  it('lists the app outputs and reads the fee from the typed fee item', () => {
    const b = buildSpendingBreakdown([output(1000), output(250, 'Tip'), fee(12)], 1262)
    expect(b.rows).toEqual([
      { kind: 'output', description: 'Pay for article', satoshis: 1000 },
      { kind: 'output', description: 'Tip', satoshis: 250 },
    ])
    expect(b.fee).toBe(12)
    expect(b.unexplained).toBe(0)
  })

  it('never treats an app output named "Network fee" as the fee', () => {
    const b = buildSpendingBreakdown([output(500, 'Network fee'), fee(3)], 503)
    expect(b.fee).toBe(3)
    expect(b.rows).toEqual([{ kind: 'output', description: 'Network fee', satoshis: 500 }])
  })

  it('has no fee when the request carries no fee item', () => {
    const b = buildSpendingBreakdown([output(1000)], 1000)
    expect(b.fee).toBeNull()
  })

  it('marks the storage service charge only when it follows the fee', () => {
    const b = buildSpendingBreakdown([
      output(100, 'Storage service charge'),
      fee(5),
      { type: 'output', satoshis: 100, description: 'Storage service charge' },
    ], 205)
    expect(b.rows.map(r => r.kind)).toEqual(['output', 'serviceCharge'])
    expect(b.rows[1]).toEqual({ kind: 'serviceCharge', satoshis: 100 })
    expect(b.unexplained).toBe(0)
  })

  it('shows coins the app puts in after the outputs, and they balance against the total', () => {
    const b = buildSpendingBreakdown([input(300), output(1000), fee(10)], 710)
    expect(b.rows).toEqual([
      { kind: 'output', description: 'Pay for article', satoshis: 1000 },
      { kind: 'appInput', description: 'Token to redeem', satoshis: 300 },
    ])
    expect(b.unexplained).toBe(0)
  })

  it('drops the toolbox placeholders for a missing description', () => {
    const b = buildSpendingBreakdown([
      { type: 'input', satoshis: 1, description: 'No input description provided' },
      { type: 'output', satoshis: 2, description: 'No output description provided' },
      { type: 'output', satoshis: 3, description: '  ' },
    ], 4)
    expect(b.rows.map(r => r.description)).toEqual([undefined, undefined, undefined])
  })

  it('reports what the items leave unexplained, without calling it a fee', () => {
    const b = buildSpendingBreakdown([output(1000), fee(10)], 1100)
    expect(b.unexplained).toBe(90)
    expect(b.fee).toBe(10)
    // A total smaller than the items is not "negative unexplained".
    expect(buildSpendingBreakdown([output(1000)], 900).unexplained).toBe(0)
  })

  it('shows untyped items with their own words and never reads them as a fee', () => {
    const b = buildSpendingBreakdown([{ satoshis: 7, description: 'Network fee' }], 7)
    expect(b.fee).toBeNull()
    expect(b.rows).toEqual([{ kind: 'other', description: 'Network fee', satoshis: 7 }])
  })

  it('skips malformed items and tolerates a missing list', () => {
    expect(buildSpendingBreakdown(undefined, 10)).toEqual({ rows: [], fee: null, unexplained: 10 })
    const b = buildSpendingBreakdown([null, 'x', { type: 'output', satoshis: -1 }, { type: 'output', satoshis: 1.5 }, { type: 'output' }, output(4)], 4)
    expect(b.rows).toEqual([{ kind: 'output', description: 'Pay for article', satoshis: 4 }])
  })
})

describe('collapsed list', () => {
  const rows = [1, 2, 3, 4, 5]
  it('shows the first three until expanded', () => {
    expect(COLLAPSED_ROW_COUNT).toBe(3)
    expect(visibleRows(rows, false)).toEqual([1, 2, 3])
    expect(hiddenRowCount(rows, false)).toBe(2)
    expect(visibleRows(rows, true)).toEqual(rows)
    expect(hiddenRowCount(rows, true)).toBe(0)
  })
  it('shows short lists whole, with nothing hidden', () => {
    expect(visibleRows([1, 2, 3], false)).toEqual([1, 2, 3])
    expect(hiddenRowCount([1, 2, 3], false)).toBe(0)
  })
})

describe('spending approval wiring', () => {
  const read = (file: string) => fs.readFileSync(path.join(__dirname, '../src/lib/components/SpendingAuthorizationHandler', file), 'utf-8')
  it('shows where a payment goes, keyed by request, with the request total', () => {
    expect(read('index.tsx')).toContain('showDetailsInPanel')
    expect(read('index.tsx')).toContain('balance={estimateBalance ? spendContext?.balance : null}')
    expect(read('index.tsx')).toMatch(/<WhereItGoes key=\{currentPerm\.requestID\} lineItems=\{currentPerm\.lineItems\} total=\{amount\}/)
  })
  it('keeps the one-time TTN details keyboard reachable in short windows', () => {
    expect(read('index.tsx')).toContain('ttnTransfer={trial}')
    expect(read('WhereItGoes.tsx')).toContain('tabIndex={ttnTransfer ? 0 : undefined}')
  })
  it('labels the fee with the shared "Network fee" key and the toggle with aria-expanded', () => {
    const source = read('WhereItGoes.tsx')
    expect(source).toContain("t('payx_fee')")
    expect(source).toMatch(/aria-expanded=\{expanded\}/)
    expect(source).toMatch(/aria-controls=\{listId\}/)
  })
})
