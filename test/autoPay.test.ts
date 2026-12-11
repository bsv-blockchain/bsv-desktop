/**
 * Auto-pay (src/lib/services/autoPay): the settings kept per profile (autoPaySettings.ts) and the
 * order of checks before a payment may go out without a prompt (autoPayDecision.ts).
 */
import { describe, expect, it } from 'vitest'
import {
  AUTO_PAY_COOLDOWN_MS, AUTO_PAY_DAILY_CAP_SATS, AUTO_PAY_SITE_MAX_SATS, AUTO_PAY_SITE_PRESETS, AUTO_PAY_THRESHOLDS, DEFAULT_AUTO_PAY_THRESHOLD,
  autoPayKey, autoPayThreshold, parseLedger, parseSiteLimits, readAutoPay, saveLedger, setAutoPayThreshold, setSiteLimit, siteLimit,
  type AutoPayStorage,
} from '../src/lib/services/autoPay/autoPaySettings'
import { decideAutoPay, isFirstPayment, paymentWarns, type AutoPayInput } from '../src/lib/services/autoPay/autoPayDecision'
import type { SiteHistory } from '../src/lib/components/permissions/approvalHistory'

const memory = (seed: Record<string, string> = {}): AutoPayStorage & { data: Record<string, string> } => {
  const data = { ...seed }
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v } }
}
const ALICE = '02' + 'aa'.repeat(32)
const BOB = '03' + 'bb'.repeat(32)
const DAY = 24 * 60 * 60 * 1000
const NOW = 1_700_000_000_000

describe('auto-pay defaults (as mobile)', () => {
  it('100,000 sats per payment, 10 s per app, 1,000,000 sats a day', () => {
    expect(DEFAULT_AUTO_PAY_THRESHOLD).toBe(100_000)
    expect(AUTO_PAY_COOLDOWN_MS).toBe(10_000)
    expect(AUTO_PAY_DAILY_CAP_SATS).toBe(1_000_000)
    expect(AUTO_PAY_SITE_PRESETS).toEqual([218, 10_000, 100_000])
    expect(AUTO_PAY_THRESHOLDS).toEqual([0, 100, 1_000, 10_000, 100_000])
  })
})

describe('auto-pay settings, per profile', () => {
  it('a profile that never chose gets the default, never another profile\'s choice', () => {
    const store = memory()
    setAutoPayThreshold(store, ALICE, 0, NOW)
    expect(autoPayThreshold(readAutoPay(store, ALICE, NOW))).toBe(0)
    expect(autoPayThreshold(readAutoPay(store, BOB, NOW))).toBe(DEFAULT_AUTO_PAY_THRESHOLD)
    expect(Object.keys(store.data)).toEqual([autoPayKey(ALICE)])
  })

  it('keeps per-app choices by host, and undefined returns an app to the default', () => {
    const store = memory()
    setSiteLimit(store, ALICE, 'https://Shop.example:8080/pay', 1_000, NOW)
    setSiteLimit(store, ALICE, 'never.example', 0, NOW)
    const read = readAutoPay(store, ALICE, NOW)
    expect(siteLimit(read, 'shop.example')).toBe(1_000)
    expect(siteLimit(read, 'http://shop.example')).toBe(1_000)
    expect(siteLimit(read, 'never.example')).toBe(0)
    expect(siteLimit(read, 'other.example')).toBeUndefined()
    setSiteLimit(store, ALICE, 'shop.example', undefined, NOW)
    expect(siteLimit(readAutoPay(store, ALICE, NOW), 'shop.example')).toBeUndefined()
    // The threshold choice survives a site change.
    setAutoPayThreshold(store, ALICE, 1_000, NOW)
    setSiteLimit(store, ALICE, 'a.example', 100, NOW)
    expect(readAutoPay(store, ALICE, NOW).threshold).toBe(1_000)
  })

  it('never lets one app auto-pay more per payment than the wallet-wide maximum', () => {
    expect(AUTO_PAY_SITE_MAX_SATS).toBe(100_000)
    const store = memory()
    setSiteLimit(store, ALICE, 'big.example', 100_000, NOW)
    setSiteLimit(store, ALICE, 'bigger.example', 100_001, NOW)
    const read = readAutoPay(store, ALICE, NOW)
    expect(siteLimit(read, 'big.example')).toBe(100_000)
    expect(siteLimit(read, 'bigger.example')).toBeUndefined()
    // A limit saved above it before the cap is read as the cap.
    expect(parseSiteLimits({ 'old.example': 1_000_000 })).toEqual({ 'old.example': 100_000 })
  })

  it('ignores nonsense: negative, fractional, too large, unknown version, bad JSON', () => {
    expect(parseSiteLimits({ 'a.com': 100, 'b.com': 0, 'c.com': -1, 'd.com': '5', 'e.com': 1.5, 'f.com': 5_000_000 })).toEqual({ 'a.com': 100, 'b.com': 0 })
    expect(parseSiteLimits([1, 2])).toEqual({})
    const store = memory({ [autoPayKey(ALICE)]: '{nope' })
    expect(readAutoPay(store, ALICE, NOW)).toEqual({ v: 1, sites: {}, ledger: [] })
    store.setItem(autoPayKey(ALICE), JSON.stringify({ v: 2, threshold: 5 }))
    expect(readAutoPay(store, ALICE, NOW).threshold).toBeUndefined()
    setAutoPayThreshold(store, BOB, -5, NOW)
    expect(store.getItem(autoPayKey(BOB))).toBeNull()
  })

  it('keeps only the last 24 hours of the ledger, by host', () => {
    const ledger = parseLedger([
      { originator: 'https://a.com', satoshis: 10, at: NOW - 1 },
      { originator: 'b.com', satoshis: 10, at: NOW - DAY },
      { originator: 'c.com', satoshis: -1, at: NOW },
      { originator: '', satoshis: 10, at: NOW },
      null,
    ], NOW)
    expect(ledger).toEqual([{ originator: 'a.com', satoshis: 10, at: NOW - 1 }])
    const store = memory()
    saveLedger(store, ALICE, ledger, NOW)
    expect(readAutoPay(store, ALICE, NOW).ledger).toEqual(ledger)
    expect(readAutoPay(store, ALICE, NOW + DAY).ledger).toEqual([])
  })
})

const history = (over: Partial<SiteHistory> = {}): SiteHistory => ({ asks: 3, approvals: 3, spendApprovals: 3, largestSpend: 5_000, updatedAt: 0, ...over })
const yes = () => ({ approve: true, reason: null })
const base = (over: Partial<AutoPayInput> = {}): AutoPayInput => ({
  satoshis: 500, blocked: false, paused: false, firstPayment: false, warns: false, paymentAuthRequired: false, policy: yes, ...over,
})

describe('decideAutoPay: when a payment asks instead', () => {
  it('pays a small, plain payment the policy allows', () => {
    expect(decideAutoPay(base())).toEqual({ pay: true, reason: null })
  })

  it('never answers a monthly limit request (it would raise a limit)', () => {
    expect(decideAutoPay(base({ description: 'Increase spending limit' })).reason).toBe('not-payment')
    expect(decideAutoPay(base({ description: 'Create a spending limit' })).reason).toBe('not-payment')
    expect(decideAutoPay(base({ description: 'Buy a song' })).pay).toBe(true)
  })

  it('asks when the monthly limit ran out, the app is blocked, or apps are paused (or unknown)', () => {
    expect(decideAutoPay(base({ renewal: true })).reason).toBe('renewal')
    expect(decideAutoPay(base({ blocked: true })).reason).toBe('blocked')
    expect(decideAutoPay(base({ paused: true })).reason).toBe('paused')
    expect(decideAutoPay(base({ paused: null })).reason).toBe('paused')
  })

  it('asks for the first payment the person approves for a site', () => {
    expect(decideAutoPay(base({ firstPayment: true }))).toEqual({ pay: false, reason: 'first-payment' })
    expect(isFirstPayment(null)).toBe(true)
    expect(isFirstPayment(history({ spendApprovals: 0, largestSpend: 0 }))).toBe(true)
    expect(isFirstPayment(history({ spendApprovals: 0, largestSpend: 0, knownBefore: true }))).toBe(true)
    expect(isFirstPayment(history())).toBe(false)
  })

  it('asks when the prompt would warn, and when Touch ID for payments covers the amount', () => {
    expect(decideAutoPay(base({ warns: true })).reason).toBe('warning')
    expect(decideAutoPay(base({ paymentAuthRequired: true })).reason).toBe('payment-auth')
  })

  it('asks the policy last, and passes on its reason', () => {
    let asked = 0
    const policy = () => { asked++; return { approve: false, reason: 'cooldown' as const } }
    expect(decideAutoPay(base({ blocked: true, policy })).reason).toBe('blocked')
    expect(asked).toBe(0)
    expect(decideAutoPay(base({ policy }))).toEqual({ pay: false, reason: 'cooldown' })
    expect(asked).toBe(1)
  })

  it('asks for an amount that is not a whole positive number of sats', () => {
    expect(decideAutoPay(base({ satoshis: 0 })).pay).toBe(false)
    expect(decideAutoPay(base({ satoshis: NaN })).pay).toBe(false)
    expect(decideAutoPay(base({ satoshis: 1.5 })).pay).toBe(false)
  })
})

describe('paymentWarns: what the prompt would flag', () => {
  it('a plain payment from a known app does not warn', () => {
    expect(paymentWarns({ history: history(), satoshis: 5_000, insecure: false })).toBe(false)
  })

  it('a large first payment, or one much larger than before, warns', () => {
    expect(paymentWarns({ history: history({ spendApprovals: 0, largestSpend: 0 }), satoshis: 20_000, insecure: false })).toBe(true)
    expect(paymentWarns({ history: history({ largestSpend: 1_000 }), satoshis: 6_000, insecure: false })).toBe(true)
    // a small first payment gets only a quiet note
    expect(paymentWarns({ history: history({ spendApprovals: 0, largestSpend: 0 }), satoshis: 500, insecure: false })).toBe(false)
  })

  it('an http:// page, a look-alike address, or unknown history warns', () => {
    expect(paymentWarns({ history: history(), satoshis: 500, insecure: true })).toBe(true)
    expect(paymentWarns({ history: history(), satoshis: 500, insecure: false, lookalike: true })).toBe(true)
    expect(paymentWarns({ history: null, satoshis: 500, insecure: false })).toBe(true)
  })

  it('money the line items do not explain warns; a request without items does not', () => {
    const items = [{ type: 'output', description: 'Song', satoshis: 400 }, { type: 'fee', satoshis: 10 }]
    expect(paymentWarns({ history: history(), satoshis: 410, insecure: false, lineItems: items })).toBe(false)
    expect(paymentWarns({ history: history(), satoshis: 900, insecure: false, lineItems: items })).toBe(true)
    expect(paymentWarns({ history: history(), satoshis: 900, insecure: false, lineItems: [] })).toBe(false)
  })
})
