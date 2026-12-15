/**
 * How long a payment request has left, as the inbox shows it: "Expires in 3 hours", "Expired".
 * Relative time comes from Intl.RelativeTimeFormat in the app's language.
 */

/** Under this long left, the row calls attention to it. */
export const EXPIRES_SOON_MS = 60 * 60_000

/** Once expired, `value` is 0. */
export type ExpiryParts = { expired: boolean; value: number; unit: 'minute' | 'hour' | 'day' }

/** Minutes under an hour (rounded up, so never "in 0 minutes"), hours under two days, then days. */
export function expiryParts(expiresAt: number, now: number): ExpiryParts {
  const left = expiresAt - now
  if (!Number.isFinite(left) || left <= 0) return { expired: true, value: 0, unit: 'minute' }
  const minutes = Math.ceil(left / 60_000)
  if (minutes < 60) return { expired: false, value: minutes, unit: 'minute' }
  const hours = Math.round(left / 3_600_000)
  if (hours < 48) return { expired: false, value: Math.max(1, hours), unit: 'hour' }
  return { expired: false, value: Math.round(left / 86_400_000), unit: 'day' }
}

/**
 * `when`: the relative time ("in 3 hours"), '' once expired. `soon`: under an hour left.
 * An unknown locale falls back to the runtime's default.
 */
export function requestExpiry(expiresAt: number, now: number, locale?: string): { expired: boolean; soon: boolean; when: string } {
  const parts = expiryParts(expiresAt, now)
  if (parts.expired) return { expired: true, soon: false, when: '' }
  let format: Intl.RelativeTimeFormat
  try { format = new Intl.RelativeTimeFormat(locale || undefined, { numeric: 'always' }) } catch { format = new Intl.RelativeTimeFormat(undefined, { numeric: 'always' }) }
  return { expired: false, soon: expiresAt - now < EXPIRES_SOON_MS, when: format.format(parts.value, parts.unit) }
}
