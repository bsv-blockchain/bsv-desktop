/**
 * Auto-pay settings (after BSV Browser mobile's auto-approve threshold, site limits and ledger):
 * small payments an app asks for can go out without a prompt, up to a limit per payment, at most
 * one per app every 10 seconds, and at most 1,000,000 sats a day across all apps.
 *
 * Kept on this computer, per wallet profile (its identity key), in localStorage:
 *   autopay-v1:<identityKey> → { v: 1, threshold?, sites: { <host>: sats }, ledger: [...] }
 *
 *   threshold  the most one payment may be to go out on its own; 0 = always ask. Missing: the
 *              default (DEFAULT_AUTO_PAY_THRESHOLD), never another profile's choice.
 *   sites      a per-app override, by host (as blocks are): 0 = always ask, else the most one
 *              payment from that app may be. No entry: the app follows `threshold`.
 *   ledger     every auto-paid payment in the last 24 hours, for the daily cap and for "Auto-paid
 *              in the last 24 hours".
 *
 * Auto-pay never sets or raises an app's monthly limit: it answers one payment prompt, the way
 * "Just this payment" does.
 *
 * Pure: every function takes the storage it works on, so it runs in tests without a DOM.
 */
import { blockHost } from '../../components/permissions/blockedApps'
import type { AutoApproveLedgerEntry } from './autoApprovePolicy'

export interface AutoPayStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
}

/** Per payment, like mobile's DEFAULT_AUTO_APPROVE_THRESHOLD. */
export const DEFAULT_AUTO_PAY_THRESHOLD = 100_000
/** Between two auto-payments to the same app. */
export const AUTO_PAY_COOLDOWN_MS = 10_000
/** Across every app, in any rolling 24 hours. */
export const AUTO_PAY_DAILY_CAP_SATS = 10 * DEFAULT_AUTO_PAY_THRESHOLD
/** The wallet-wide choice: 0 is "Always ask". */
export const AUTO_PAY_THRESHOLDS: readonly number[] = [0, 100, 1_000, 10_000, 100_000]
/**
 * The most one app may be set to auto-pay in a single payment: the wallet-wide maximum. An app's
 * own limit can lower or match the wallet-wide choice, never go above its largest option.
 */
export const AUTO_PAY_SITE_MAX_SATS = Math.max(...AUTO_PAY_THRESHOLDS)
/** The per-app choices besides Default and Always ask; the top one is AUTO_PAY_SITE_MAX_SATS (any amount up to it can also be typed). */
export const AUTO_PAY_SITE_PRESETS: readonly number[] = [218, 10_000, AUTO_PAY_SITE_MAX_SATS]

export const AUTO_PAY_KEY_PREFIX = 'autopay-v1'
/** Fired on window after a setting or the ledger changes, so open screens can re-read. */
export const AUTO_PAY_CHANGED_EVENT = 'autopay-changed'

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_SITES = 500
const MAX_LEDGER = 2_000
/** Bounds against nonsense in a hand-edited store: no setting above the daily cap. */
const MAX_SATS = AUTO_PAY_DAILY_CAP_SATS

export interface AutoPayStore {
  v: 1
  threshold?: number
  sites: Record<string, number>
  ledger: AutoApproveLedgerEntry[]
}

export const autoPayKey = (identityKey: string): string => `${AUTO_PAY_KEY_PREFIX}:${identityKey}`

const validSats = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_SATS

/** The host an app's auto-pay is kept under ("https://Shop.example:8080" → "shop.example"). */
export const autoPayHost = (originator: string | undefined | null): string => blockHost(originator)

/**
 * Keep only host → whole sats entries (mobile's parseSiteLimits, matched by host). A limit saved
 * above AUTO_PAY_SITE_MAX_SATS (before the cap) is read as the cap.
 */
export function parseSiteLimits (raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  let count = 0
  for (const [origin, value] of Object.entries(raw as Record<string, unknown>)) {
    const host = autoPayHost(origin)
    if (!host || !validSats(value)) continue
    out[host] = Math.min(value, AUTO_PAY_SITE_MAX_SATS)
    if (++count >= MAX_SITES) break
  }
  return out
}

/** Keep only well-formed entries from the last 24 hours (as of `now`). */
export function parseLedger (raw: unknown, now: number): AutoApproveLedgerEntry[] {
  if (!Array.isArray(raw)) return []
  const out: AutoApproveLedgerEntry[] = []
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue
    const host = autoPayHost((e as any).originator)
    const satoshis = (e as any).satoshis
    const at = (e as any).at
    if (!host || !(typeof satoshis === 'number' && Number.isSafeInteger(satoshis) && satoshis > 0)) continue
    if (!(typeof at === 'number' && Number.isFinite(at)) || !(now - at < DAY_MS) || at > now + DAY_MS) continue
    out.push({ originator: host, satoshis, at })
  }
  return out.slice(-MAX_LEDGER)
}

export function readAutoPay (storage: AutoPayStorage | null | undefined, identityKey: string, now = Date.now()): AutoPayStore {
  const empty: AutoPayStore = { v: 1, sites: {}, ledger: [] }
  if (!storage || !identityKey) return empty
  try {
    const parsed = JSON.parse(storage.getItem(autoPayKey(identityKey)) || 'null')
    if (parsed?.v !== 1) return empty
    return {
      v: 1,
      ...(validSats(parsed.threshold) ? { threshold: parsed.threshold } : {}),
      sites: parseSiteLimits(parsed.sites),
      ledger: parseLedger(parsed.ledger, now),
    }
  } catch { return empty }
}

function write (storage: AutoPayStorage | null | undefined, identityKey: string, store: AutoPayStore): void {
  if (!storage || !identityKey) return
  try { storage.setItem(autoPayKey(identityKey), JSON.stringify(store)) } catch { /* full or blocked */ }
}

/** The wallet-wide most per payment: the profile's choice, or the default when it never chose. */
export function autoPayThreshold (store: Pick<AutoPayStore, 'threshold'>): number {
  return store.threshold ?? DEFAULT_AUTO_PAY_THRESHOLD
}

export function setAutoPayThreshold (storage: AutoPayStorage | null | undefined, identityKey: string, sats: number, now = Date.now()): void {
  if (!validSats(sats)) return
  const store = readAutoPay(storage, identityKey, now)
  write(storage, identityKey, { ...store, threshold: sats })
}

/** An app's override: undefined follows the wallet-wide choice, 0 always asks. */
export function siteLimit (store: Pick<AutoPayStore, 'sites'>, originator: string | undefined | null): number | undefined {
  const host = autoPayHost(originator)
  return host ? store.sites[host] : undefined
}

/** Sets an app's override; `undefined` returns it to the wallet-wide choice. */
export function setSiteLimit (
  storage: AutoPayStorage | null | undefined, identityKey: string, originator: string | undefined | null,
  limit: number | undefined, now = Date.now()
): void {
  const host = autoPayHost(originator)
  if (!host) return
  const store = readAutoPay(storage, identityKey, now)
  const sites = { ...store.sites }
  if (limit === undefined) delete sites[host]
  else if (validSats(Math.round(limit)) && Math.round(limit) <= AUTO_PAY_SITE_MAX_SATS) sites[host] = Math.round(limit)
  else return
  write(storage, identityKey, { ...store, sites })
}

/** Saves the ledger (already pruned by the policy). */
export function saveLedger (storage: AutoPayStorage | null | undefined, identityKey: string, ledger: AutoApproveLedgerEntry[], now = Date.now()): void {
  const store = readAutoPay(storage, identityKey, now)
  write(storage, identityKey, { ...store, ledger: parseLedger(ledger, now) })
}
