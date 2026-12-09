/**
 * Approvals remembered on this computer, when they couldn't be saved with the wallet.
 *
 * "For 30 days" and "Always" are normally saved as a small permission token in the wallet itself
 * (the toolbox's WalletPermissionsManager): that costs 1 sat plus a fee, and it follows the
 * wallet to other devices and apps. A wallet with no money (or with storage offline) can't make
 * the token, and the choice used to be lost: the app asked again next time. Now it's kept here
 * instead, on this computer only, with the same expiry, and the same request from the same app
 * is answered with an ephemeral grant, without a prompt (requestGate.ts), until it expires.
 *
 * Matched exactly as "Until I lock" is (sessionGrants.ts sessionKey: per profile, app host,
 * protocol/basket/certificate details). Blocking or disconnecting the app forgets its entries.
 * Never used for spending (that always asks or follows its own limits).
 */
import { blockHost } from './blockedApps'

export const DEVICE_GRANTS_KEY = 'permission-device-grants-v1'
const MAX_ENTRIES = 500

type Store = Pick<Storage, 'getItem' | 'setItem'>
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** key → expiry in ms since epoch (0 = never) */
function read (store: Store | null): Record<string, number> {
  try {
    const value = JSON.parse(store?.getItem(DEVICE_GRANTS_KEY) || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0))
  } catch { return {} }
}

function write (store: Store | null, all: Record<string, number>, now: number) {
  // drop the expired, keep the newest MAX_ENTRIES
  const kept = Object.entries(all).filter(([, expiry]) => expiry === 0 || expiry > now).slice(-MAX_ENTRIES)
  try { store?.setItem(DEVICE_GRANTS_KEY, JSON.stringify(Object.fromEntries(kept))) } catch { /* full: the prompt will simply ask again */ }
}

/** Remember an approval on this computer. `expirySeconds` as the toolbox takes it (0 = never). */
export function rememberOnDevice (key: string | null | undefined, expirySeconds: number, store: Store | null = local(), now = Date.now()): boolean {
  if (!key || !store) return false
  const all = read(store)
  delete all[key] // re-added last, so it's the newest
  all[key] = expirySeconds > 0 ? expirySeconds * 1000 : 0
  write(store, all, now)
  return true
}

/** Whether this computer holds a live approval for the request's key. */
export function hasDeviceGrant (key: string | null | undefined, store: Store | null = local(), now = Date.now()): boolean {
  if (!key) return false
  const expiry = read(store)[key]
  return expiry !== undefined && (expiry === 0 || expiry > now)
}

/** Forget an app's approvals here (blocked or disconnected), on every profile or one. */
export function forgetDeviceGrantsFor (originator: string | undefined | null, scope?: string, store: Store | null = local(), now = Date.now()): number {
  const host = blockHost(originator ?? undefined)
  if (!host || !store) return 0
  const all = read(store)
  let removed = 0
  for (const key of Object.keys(all)) {
    try {
      const [keyScope, , keyHost] = JSON.parse(key) as [string, string, string]
      if (keyHost === host && (!scope || keyScope === scope)) { delete all[key]; removed++ }
    } catch { /* not ours */ }
  }
  if (removed) write(store, all, now)
  return removed
}

export interface DeviceGrant {
  key: string
  kind: 'protocol' | 'basket' | 'certificate'
  /** protocol: its name and level; basket: its name; certificate: its type */
  name: string
  level?: number
  counterparty?: string
  /** ms since epoch; 0 = no end */
  expiry: number
}

/** An app's approvals kept here, for its Manage access page (one profile). */
export function deviceGrantsFor (originator: string | undefined | null, scope: string, store: Store | null = local(), now = Date.now()): DeviceGrant[] {
  const host = blockHost(originator ?? undefined)
  if (!host || !scope) return []
  const out: DeviceGrant[] = []
  for (const [key, expiry] of Object.entries(read(store))) {
    if (expiry !== 0 && expiry <= now) continue
    try {
      const parts = JSON.parse(key) as unknown[]
      if (parts[0] !== scope || parts[2] !== host) continue
      if (parts[1] === 'protocol') out.push({ key, kind: 'protocol', name: String(parts[5]), level: Number(parts[4]), counterparty: String(parts[6] ?? '') || undefined, expiry })
      else if (parts[1] === 'basket') out.push({ key, kind: 'basket', name: String(parts[3]), expiry })
      else if (parts[1] === 'certificate') out.push({ key, kind: 'certificate', name: String(parts[4]), expiry })
    } catch { /* not ours */ }
  }
  return out
}

/** Forget one approval kept here. */
export function forgetDeviceGrant (key: string, store: Store | null = local(), now = Date.now()): void {
  const all = read(store)
  if (!(key in all)) return
  delete all[key]
  write(store, all, now)
}

/** Fired when approvals kept here change, so open pages read them again. */
export const DEVICE_GRANTS_CHANGED = 'device-grants-changed'
