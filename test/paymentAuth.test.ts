/**
 * Touch ID for payments (src/lib/services/paymentAuth/paymentAuth.ts): which payments ask first,
 * the setting kept per profile, and how the check is made.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAYMENT_AUTH, DEFAULT_PAYMENT_AUTH_THRESHOLD, PAYMENT_AUTH_THRESHOLDS, isPaymentAuthThreshold, paymentAuthKey,
  paymentAuthPlan, readPaymentAuth, requiresPaymentAuth, writePaymentAuth, type PaymentAuthStorage,
} from '../src/lib/services/paymentAuth/paymentAuth'

const memory = (seed: Record<string, string> = {}): PaymentAuthStorage & { data: Record<string, string> } => {
  const data = { ...seed }
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v } }
}
const ALICE = '02' + 'aa'.repeat(32)
const BOB = '03' + 'bb'.repeat(32)

describe('requiresPaymentAuth', () => {
  it('asks nothing while off', () => {
    expect(requiresPaymentAuth({ enabled: false, thresholdSats: 0, satoshis: 1_000_000 })).toBe(false)
  })

  it('asks at or over the threshold, and for every payment at 0', () => {
    expect(requiresPaymentAuth({ enabled: true, thresholdSats: 10_000, satoshis: 9_999 })).toBe(false)
    expect(requiresPaymentAuth({ enabled: true, thresholdSats: 10_000, satoshis: 10_000 })).toBe(true)
    expect(requiresPaymentAuth({ enabled: true, thresholdSats: 0, satoshis: 1 })).toBe(true)
  })

  it('treats an amount that is not a number as large (fail closed)', () => {
    expect(requiresPaymentAuth({ enabled: true, thresholdSats: 100_000, satoshis: NaN })).toBe(true)
  })
})

describe('the setting, per profile', () => {
  it('is off by default, asking from 10,000 sats once on (as mobile)', () => {
    expect(DEFAULT_PAYMENT_AUTH).toEqual({ enabled: false, thresholdSats: 10_000 })
    expect(DEFAULT_PAYMENT_AUTH_THRESHOLD).toBe(10_000)
    expect(PAYMENT_AUTH_THRESHOLDS).toEqual([0, 1_000, 10_000, 100_000])
    expect(readPaymentAuth(memory(), ALICE)).toEqual(DEFAULT_PAYMENT_AUTH)
    expect(readPaymentAuth(null, ALICE)).toEqual(DEFAULT_PAYMENT_AUTH)
  })

  it('is kept per identity key', () => {
    const store = memory()
    expect(writePaymentAuth(store, ALICE, { enabled: true })).toEqual({ enabled: true, thresholdSats: 10_000 })
    writePaymentAuth(store, ALICE, { thresholdSats: 0 })
    expect(readPaymentAuth(store, ALICE)).toEqual({ enabled: true, thresholdSats: 0 })
    expect(readPaymentAuth(store, BOB)).toEqual(DEFAULT_PAYMENT_AUTH)
    expect(Object.keys(store.data)).toEqual([paymentAuthKey(ALICE)])
  })

  it('ignores amounts outside the choices and unreadable data', () => {
    expect(isPaymentAuthThreshold(5_000)).toBe(false)
    const store = memory()
    writePaymentAuth(store, ALICE, { enabled: true, thresholdSats: 5_000 as any })
    expect(readPaymentAuth(store, ALICE).thresholdSats).toBe(10_000)
    store.setItem(paymentAuthKey(ALICE), JSON.stringify({ v: 1, enabled: 'yes', thresholdSats: 7 }))
    expect(readPaymentAuth(store, ALICE)).toEqual(DEFAULT_PAYMENT_AUTH)
    store.setItem(paymentAuthKey(ALICE), '{broken')
    expect(readPaymentAuth(store, ALICE)).toEqual(DEFAULT_PAYMENT_AUTH)
  })
})

describe('paymentAuthPlan', () => {
  it('Touch ID first when it is on for this computer, else the password', () => {
    expect(paymentAuthPlan({ hasVault: true, biometricsAvailable: true, methods: ['se', 'passphrase'] })).toEqual({ ask: true, biometrics: true })
    expect(paymentAuthPlan({ hasVault: true, biometricsAvailable: true, methods: ['passphrase'] })).toEqual({ ask: true, biometrics: false })
    expect(paymentAuthPlan({ hasVault: true, biometricsAvailable: false, methods: ['se'] })).toEqual({ ask: true, biometrics: false })
  })

  it('nothing to check without a device password; an unreadable status asks for the password', () => {
    expect(paymentAuthPlan({ hasVault: false })).toEqual({ ask: false, biometrics: false })
    expect(paymentAuthPlan(null, false)).toEqual({ ask: true, biometrics: false })
  })
})
