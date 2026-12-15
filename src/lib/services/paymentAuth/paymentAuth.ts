/**
 * Touch ID for payments (BSV Browser mobile's "Face ID for payments", utils/paymentAuth.ts):
 * which payments need a fresh check that it's you before they go out. Off by default.
 *
 * Covers an app's payment prompt (SpendingAuthorizationHandler) and Pay (Payments → send). The
 * check is Touch ID or Windows Hello when it's on for this computer, else this computer's
 * password (components/paymentAuth/usePaymentAuth.tsx). An app payment at or over the amount
 * never goes out on its own either: the check wins over auto-pay (services/autoPay).
 *
 * Kept on this computer, per wallet profile (its identity key), in localStorage:
 *   payment-auth-v1:<identityKey> → { v: 1, enabled, thresholdSats }
 *
 * Pure: the storage is passed in, so it is tested directly (test/paymentAuth.test.ts).
 */

export interface PaymentAuthStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
}

/** "Ask from" choices, in sats. 0 = every payment. */
export const PAYMENT_AUTH_THRESHOLDS = [0, 1_000, 10_000, 100_000] as const
export type PaymentAuthThreshold = (typeof PAYMENT_AUTH_THRESHOLDS)[number]
export const DEFAULT_PAYMENT_AUTH_THRESHOLD: PaymentAuthThreshold = 10_000

export const PAYMENT_AUTH_KEY_PREFIX = 'payment-auth-v1'
/** Fired on window after the setting changes, so open screens can re-read. */
export const PAYMENT_AUTH_CHANGED_EVENT = 'payment-auth-changed'

export interface PaymentAuthSettings {
  enabled: boolean
  thresholdSats: PaymentAuthThreshold
}

export const DEFAULT_PAYMENT_AUTH: PaymentAuthSettings = { enabled: false, thresholdSats: DEFAULT_PAYMENT_AUTH_THRESHOLD }

export const paymentAuthKey = (identityKey: string): string => `${PAYMENT_AUTH_KEY_PREFIX}:${identityKey}`

export function isPaymentAuthThreshold (value: unknown): value is PaymentAuthThreshold {
  return typeof value === 'number' && (PAYMENT_AUTH_THRESHOLDS as readonly number[]).includes(value)
}

/**
 * True when the payment must pass the check first: the setting is on and the amount is at or
 * over the threshold. An amount that is not a finite number counts as large (fail closed).
 */
export function requiresPaymentAuth (opts: { enabled: boolean; thresholdSats: number; satoshis: number }): boolean {
  if (!opts.enabled) return false
  if (!Number.isFinite(opts.satoshis)) return true
  return opts.satoshis >= opts.thresholdSats
}

export function readPaymentAuth (storage: PaymentAuthStorage | null | undefined, identityKey: string | null | undefined): PaymentAuthSettings {
  if (!storage || !identityKey) return { ...DEFAULT_PAYMENT_AUTH }
  try {
    const parsed = JSON.parse(storage.getItem(paymentAuthKey(identityKey)) || 'null')
    if (parsed?.v !== 1) return { ...DEFAULT_PAYMENT_AUTH }
    return {
      enabled: parsed.enabled === true,
      thresholdSats: isPaymentAuthThreshold(parsed.thresholdSats) ? parsed.thresholdSats : DEFAULT_PAYMENT_AUTH_THRESHOLD,
    }
  } catch { return { ...DEFAULT_PAYMENT_AUTH } }
}

export function writePaymentAuth (storage: PaymentAuthStorage | null | undefined, identityKey: string | null | undefined, next: Partial<PaymentAuthSettings>): PaymentAuthSettings {
  const current = readPaymentAuth(storage, identityKey)
  const merged: PaymentAuthSettings = {
    enabled: typeof next.enabled === 'boolean' ? next.enabled : current.enabled,
    thresholdSats: isPaymentAuthThreshold(next.thresholdSats) ? next.thresholdSats : current.thresholdSats,
  }
  if (!storage || !identityKey) return merged
  try { storage.setItem(paymentAuthKey(identityKey), JSON.stringify({ v: 1, ...merged })) } catch { /* full or blocked */ }
  return merged
}

/**
 * How to check, from the vault's status: nothing to check without a device password on this
 * computer (the setting can't be turned on then either); Touch ID / Windows Hello first when on.
 * A status that can't be read still asks for the password (fail closed).
 */
export function paymentAuthPlan (status: { hasVault?: boolean; biometricsAvailable?: boolean; methods?: ReadonlyArray<string> } | null | undefined, readable = true): { ask: boolean; biometrics: boolean } {
  if (!readable) return { ask: true, biometrics: false }
  if (!status?.hasVault) return { ask: false, biometrics: false }
  return { ask: true, biometrics: !!status.biometricsAvailable && !!status.methods?.includes('se') }
}
