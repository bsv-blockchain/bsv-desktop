/**
 * What My identity can say about a certificate beyond its fields: whether its certifier has
 * revoked it, and when it expires.
 *
 * Revocation (BRC-52): a certificate names a revocation outpoint the certifier controls; spending
 * that output revokes it. We read the outpoint's transaction (Services.getRawTx), take that output's
 * locking script, and ask whether the outpoint is still unspent (Services.getUtxoStatus with the
 * script and the outpoint, which the toolbox answers from WhatsOnChain's unspent list for that
 * script). Only a conclusive "spent" is 'revoked'; a slow, failed or inconclusive look is 'unknown'
 * and shows nothing. Each look is capped at REVOCATION_CHECK_TIMEOUT_MS. The all-zero outpoint
 * means "not revocable": nothing is looked up.
 *
 * Expiry: certificates have no standard expiry field, so we read a few common field names from the
 * already-decrypted fields and accept only values that parse as a plausible date.
 */
import { Transaction, Utils } from '@bsv/sdk'

export type RevocationStatus = 'revoked' | 'valid' | 'unknown' | 'not-revocable'

export const REVOCATION_CHECK_TIMEOUT_MS = 3000

/** The services a revocation check uses (a toolbox `Services` fits). */
export interface RevocationServices {
  getRawTx: (txid: string) => Promise<{ rawTx?: number[] }>
  getUtxoStatus: (output: string, outputFormat?: 'hashLE' | 'hashBE' | 'script', outpoint?: string) => Promise<{ status: 'success' | 'error'; isUtxo?: boolean }>
}

/** `txid.vout`, or null when it isn't one. */
export function parseOutpoint(outpoint: unknown): { txid: string; vout: number } | null {
  if (typeof outpoint !== 'string') return null
  const match = /^([0-9a-fA-F]{64})\.(\d{1,10})$/.exec(outpoint.trim())
  if (!match) return null
  const vout = Number(match[2])
  if (!Number.isSafeInteger(vout) || vout > 0xffffffff) return null
  return { txid: match[1].toLowerCase(), vout }
}

/** The all-zero outpoint (`000…000.0`): the certifier made it irrevocable. */
export function isNotRevocable(outpoint: unknown): boolean {
  const parsed = parseOutpoint(outpoint)
  return !!parsed && /^0{64}$/.test(parsed.txid)
}

/** Resolves with `value`, or `fallback` after `ms`; a rejection becomes `fallback` too. */
function capped<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), ms) })
  return Promise.race([work.catch(() => fallback), timeout]).finally(() => clearTimeout(timer))
}

/** One look at the revocation outpoint, never throwing, capped at `timeoutMs`. */
export function checkRevocation(services: RevocationServices, outpoint: unknown, timeoutMs = REVOCATION_CHECK_TIMEOUT_MS): Promise<RevocationStatus> {
  if (isNotRevocable(outpoint)) return Promise.resolve('not-revocable')
  const parsed = parseOutpoint(outpoint)
  if (!parsed) return Promise.resolve('unknown')
  const look = (async (): Promise<RevocationStatus> => {
    const { rawTx } = await services.getRawTx(parsed.txid)
    if (!rawTx?.length) return 'unknown'
    const tx = Transaction.fromBinary(rawTx)
    if (tx.id('hex') !== parsed.txid) return 'unknown'
    const output = tx.outputs[parsed.vout]
    if (!output?.lockingScript) return 'unknown'
    const script = Utils.toHex(output.lockingScript.toBinary())
    const result = await services.getUtxoStatus(script, 'script', `${parsed.txid}.${parsed.vout}`)
    if (result?.status !== 'success' || typeof result.isUtxo !== 'boolean') return 'unknown'
    return result.isUtxo ? 'valid' : 'revoked'
  })()
  return capped(look, timeoutMs, 'unknown')
}

/**
 * Session cache: each outpoint is looked up once per network while the app runs. Only conclusive
 * answers stay; an 'unknown' is asked again the next time the page opens.
 */
const sessionCache = new Map<string, Promise<RevocationStatus>>()

export function checkRevocationOnce(services: RevocationServices, chain: string, outpoint: unknown, timeoutMs = REVOCATION_CHECK_TIMEOUT_MS): Promise<RevocationStatus> {
  const key = `${chain}:${String(outpoint)}`
  const cached = sessionCache.get(key)
  if (cached) return cached
  const pending = checkRevocation(services, outpoint, timeoutMs)
  sessionCache.set(key, pending)
  void pending.then(status => { if (status === 'unknown' && sessionCache.get(key) === pending) sessionCache.delete(key) })
  return pending
}

/** For tests. */
export function clearRevocationCache(): void { sessionCache.clear() }

/** Field names read as an expiry date, compared without case, spaces, dashes or underscores. */
export const EXPIRY_FIELD_NAMES = ['expires', 'expiry', 'expiration', 'expirationdate', 'expirydate', 'expiresat', 'expireson', 'validuntil', 'validto', 'notafter', 'exp']

const MIN_YEAR = 2000
const MAX_YEAR = 2200

function plausible(date: Date): Date | null {
  const year = date.getUTCFullYear()
  return Number.isFinite(date.getTime()) && year >= MIN_YEAR && year <= MAX_YEAR ? date : null
}

/** A date from an expiry value: Unix seconds or milliseconds, or an ISO-style date (YYYY-MM-DD…). */
export function parseExpiryValue(value: unknown): Date | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null
    // Below 10^11 it's seconds (until the year 5138), above it milliseconds.
    return plausible(new Date(value < 1e11 ? value * 1000 : value))
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (/^\d{9,13}$/.test(text)) return parseExpiryValue(Number(text))
  // A calendar date first, optionally with a time: anything looser (e.g. "soon", "3/4/27") is ignored.
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text)
  if (!iso) return null
  const [, y, m, d] = iso
  const month = Number(m), day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  // A bare date is that whole day (UTC); otherwise the moment given.
  const date = text.length === 10 ? new Date(Date.UTC(Number(y), month - 1, day, 23, 59, 59)) : new Date(text)
  if (text.length === 10 && date.getUTCDate() !== day) return null // 31 February and the like
  return plausible(date)
}

/** The certificate's expiry from its decrypted fields, or null when none parses. */
export function findExpiry(fields: Record<string, unknown> | null | undefined): Date | null {
  if (!fields || typeof fields !== 'object') return null
  const byName = new Map<string, unknown>()
  for (const [name, value] of Object.entries(fields)) byName.set(name.toLowerCase().replace(/[\s_-]/g, ''), value)
  for (const name of EXPIRY_FIELD_NAMES) {
    if (!byName.has(name)) continue
    const date = parseExpiryValue(byName.get(name))
    if (date) return date
  }
  return null
}

export type ExpiryState = { kind: 'expires'; date: Date } | { kind: 'expired'; date: Date } | null

export function expiryState(fields: Record<string, unknown> | null | undefined, now: number = Date.now()): ExpiryState {
  const date = findExpiry(fields)
  if (!date) return null
  return date.getTime() <= now ? { kind: 'expired', date } : { kind: 'expires', date }
}

/** "3 March 2027" in the app's language, read in UTC so a bare date shows as the day written. */
export function formatExpiryDate(date: Date, language?: string): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
  try {
    return new Intl.DateTimeFormat(language || undefined, options).format(date)
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date)
  }
}
