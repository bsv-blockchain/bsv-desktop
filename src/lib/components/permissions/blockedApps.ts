/**
 * Apps the person blocked from a permission prompt ("Deny and block"). Their requests are
 * refused without a prompt (requestGate.ts) until they are unblocked in Settings → Blocked apps.
 *
 * Kept on this computer, per wallet profile (its identity key), in localStorage:
 *   blocked-apps-v1:<identityKey> → { v: 1, apps: [{ origin, blockedAt }] }
 *
 * An app is matched by its host, without scheme, path or port: the wallet's permissions are
 * scoped to the host too (WalletPermissionsManager.normalizeOriginator), so a block can't be
 * stepped around by asking again from another port.
 *
 * The storage functions are pure (they take the storage they work on) so they run in tests.
 */
import { normalizeOrigin } from './approvalHistory'
import { forgetDeviceGrantsFor } from './deviceGrants'

export interface BlockStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
}

export interface BlockedApp {
  /** the site as it asked (host and port), shown in Settings */
  origin: string
  /** ms since epoch */
  blockedAt: number
}

type Store = { v: 1; apps: BlockedApp[] }

export const BLOCKED_APPS_KEY_PREFIX = 'blocked-apps-v1'
/** Fired on window after a block or unblock, so open lists can re-read. */
export const BLOCKED_APPS_CHANGED_EVENT = 'blocked-apps-changed'
/** Apps kept per profile; the oldest blocks are dropped past this. */
export const MAX_BLOCKED_APPS = 500

export const blockedAppsKey = (identityKey: string): string => `${BLOCKED_APPS_KEY_PREFIX}:${identityKey}`

/** The host an app is matched by: "https://Example.com:8080/x" → "example.com". */
export function blockHost (originator: string | undefined | null): string {
  const origin = normalizeOrigin(originator)
  if (origin.startsWith('[')) return origin.replace(/(\])(:\d+)?$/, '$1')
  return origin.replace(/:\d+$/, '')
}

function load (storage: BlockStorage, identityKey: string): Store {
  if (!identityKey) return { v: 1, apps: [] }
  try {
    const parsed = JSON.parse(storage.getItem(blockedAppsKey(identityKey)) || 'null')
    if (parsed?.v === 1 && Array.isArray(parsed.apps)) {
      const apps = parsed.apps.filter((a: any): a is BlockedApp =>
        a && typeof a.origin === 'string' && !!blockHost(a.origin) && Number.isFinite(a.blockedAt))
      return { v: 1, apps }
    }
  } catch { /* unreadable: nothing blocked */ }
  return { v: 1, apps: [] }
}

function save (storage: BlockStorage, identityKey: string, store: Store): void {
  try { storage.setItem(blockedAppsKey(identityKey), JSON.stringify(store)) } catch { /* full or blocked */ }
}

/** The profile's blocked apps, most recently blocked first. */
export function listBlockedApps (storage: BlockStorage, identityKey: string): BlockedApp[] {
  return [...load(storage, identityKey).apps].sort((a, b) => b.blockedAt - a.blockedAt)
}

export function isAppBlocked (storage: BlockStorage, identityKey: string, originator: string | undefined | null): boolean {
  const host = blockHost(originator)
  if (!host || !identityKey) return false
  return load(storage, identityKey).apps.some(app => blockHost(app.origin) === host)
}

/**
 * Blocks `originator` for the profile. `protectedOrigins` (the wallet's own admin originator)
 * are never blocked. Returns the list after the change.
 */
export function blockApp (
  storage: BlockStorage, identityKey: string, originator: string | undefined | null,
  { now = Date.now(), protectedOrigins = [] as string[] } = {}
): BlockedApp[] {
  const host = blockHost(originator)
  if (!host || !identityKey || protectedOrigins.some(o => blockHost(o) === host)) return listBlockedApps(storage, identityKey)
  const store = load(storage, identityKey)
  store.apps = store.apps.filter(app => blockHost(app.origin) !== host)
  store.apps.push({ origin: normalizeOrigin(originator), blockedAt: now })
  if (store.apps.length > MAX_BLOCKED_APPS) {
    store.apps.sort((a, b) => b.blockedAt - a.blockedAt)
    store.apps = store.apps.slice(0, MAX_BLOCKED_APPS)
  }
  save(storage, identityKey, store)
  return listBlockedApps(storage, identityKey)
}

/** Unblocks `originator` for the profile. Returns the list after the change. */
export function unblockApp (storage: BlockStorage, identityKey: string, originator: string | undefined | null): BlockedApp[] {
  const host = blockHost(originator)
  const store = load(storage, identityKey)
  const kept = store.apps.filter(app => blockHost(app.origin) !== host)
  if (kept.length !== store.apps.length) save(storage, identityKey, { v: 1, apps: kept })
  return listBlockedApps(storage, identityKey)
}

// ---------------------------------------------------------------------------
// The open wallet: localStorage and the active profile's identity key
// ---------------------------------------------------------------------------

let scopeProvider: () => string | undefined | null = () => undefined

/**
 * Where the identity key of the open profile comes from. Read on every check, so a request that
 * arrives right after a profile switch is matched against the right list.
 */
export function setBlockedAppsScope (provider: () => string | undefined | null): void {
  scopeProvider = provider
}

export function currentBlockScope (): string {
  try { return scopeProvider() || '' } catch { return '' }
}

export function browserStorage (): BlockStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** True when the open profile blocked `originator`. */
export function isBlockedNow (originator: string | undefined | null): boolean {
  const storage = browserStorage()
  const scope = currentBlockScope()
  return !!storage && !!scope && isAppBlocked(storage, scope, originator)
}

function announce (): void {
  try { window.dispatchEvent(new CustomEvent(BLOCKED_APPS_CHANGED_EVENT)) } catch { /* no window (tests) */ }
}

/** Blocks `originator` for the open profile. False when there is no open profile to block it for. */
export function blockAppNow (originator: string | undefined | null, protectedOrigins: string[] = []): boolean {
  const storage = browserStorage()
  const scope = currentBlockScope()
  if (!storage || !scope || !blockHost(originator)) return false
  blockApp(storage, scope, originator, { protectedOrigins })
  forgetDeviceGrantsFor(originator, scope)
  announce()
  return true
}

export function unblockAppNow (originator: string, identityKey = currentBlockScope()): void {
  const storage = browserStorage()
  if (!storage || !identityKey) return
  unblockApp(storage, identityKey, originator)
  announce()
}
