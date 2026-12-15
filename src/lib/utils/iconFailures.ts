/**
 * Icon URLs that failed to load (a site with no favicon.ico, say), remembered for a week so they
 * aren't asked for again on every visit (each try is a 404 in the console and a wasted request).
 * Kept in localStorage; a store that can't be read or written just means asking again.
 */
const KEY = 'icon-failures-v1'
export const ICON_FAILURE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_ENTRIES = 200

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
const defaultStorage = (): StorageLike | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined } }

function read(storage: StorageLike | undefined, now: number): Record<string, number> {
  try {
    const value = JSON.parse(storage?.getItem(KEY) || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([, at]) => typeof at === 'number' && now - at < ICON_FAILURE_TTL_MS)) as Record<string, number>
  } catch { return {} }
}

/** True when `url` failed to load within the last week. */
export function iconFailed(url: string, storage = defaultStorage(), now = Date.now()): boolean {
  return !!url && url in read(storage, now)
}

/** Remember that `url` didn't load (the newest MAX_ENTRIES are kept). */
export function rememberIconFailure(url: string, storage = defaultStorage(), now = Date.now()): void {
  if (!url || !storage) return
  const entries = Object.entries({ ...read(storage, now), [url]: now }).sort((a, b) => b[1] - a[1]).slice(0, MAX_ENTRIES)
  try { storage.setItem(KEY, JSON.stringify(Object.fromEntries(entries))) } catch { /* full or blocked: ask again next time */ }
}

/** Forget a failure (the icon loaded after all). */
export function forgetIconFailure(url: string, storage = defaultStorage(), now = Date.now()): void {
  if (!url || !storage) return
  const entries = read(storage, now)
  if (!(url in entries)) return
  delete entries[url]
  try { storage.setItem(KEY, JSON.stringify(entries)) } catch { /* ignore */ }
}
