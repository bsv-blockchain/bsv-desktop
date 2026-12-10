/**
 * "All from this site": a prompt's checkbox beside its duration. Ticked, the site's other requests
 * are approved without a prompt for the time chosen (requestGate.ts answers them):
 *
 * - "This session": until the wallet locks (memory only, like sessionGrants.ts).
 * - "30 days": until 30 days from now. "Always": until the person takes it back.
 * - "Once" offers no checkbox: there would be nothing to remember.
 *
 * Covers what an app asks to use: its keys (protocols), its saved data (baskets), certificates,
 * and grouped requests without a spending limit. Never payments, a protected key (privileged) or
 * revealing a key linkage, and never a site that is blocked: those still ask (or are refused).
 *
 * Kept per profile (the scope blockedApps.ts uses) and per host. Lasting entries live in
 * localStorage under `site-trust-v1`.
 */
import { blockHost } from './blockedApps'
import { SESSION_CLEAR_EVENTS } from './sessionGrants'
import { DAYS_30_SECONDS, type Duration } from './promptDuration'

export type TrustDuration = Exclude<Duration, 'once'>
export interface SiteTrust { duration: TrustDuration; /** ms; 0 = no end (session ends at lock) */ until: number }

export const SITE_TRUST_KEY = 'site-trust-v1'

export interface TrustStorage { getItem (key: string): string | null; setItem (key: string, value: string): void }

const store = (): TrustStorage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

type Saved = Record<string, Record<string, SiteTrust>>

export function createSiteTrust (storage: () => TrustStorage | null = store, now: () => number = Date.now) {
  const session = new Map<string, SiteTrust>()
  const listeners = new Set<() => void>()
  const key = (scope: string, host: string) => JSON.stringify([scope, host])

  const read = (): Saved => {
    try { const raw = storage()?.getItem(SITE_TRUST_KEY); const value = raw ? JSON.parse(raw) : {}; return value && typeof value === 'object' ? value : {} } catch { return {} }
  }
  const write = (saved: Saved) => { try { storage()?.setItem(SITE_TRUST_KEY, JSON.stringify(saved)) } catch { /* full or blocked */ } }
  const changed = () => listeners.forEach(listener => listener())

  return {
    /** The trust in force for this site on this profile, if any (expired entries are dropped). */
    get (scope: string, originator: string | undefined): SiteTrust | null {
      const host = blockHost(originator)
      if (!host || !scope) return null
      const live = session.get(key(scope, host))
      if (live) return live
      const saved = read()
      const entry = saved[scope]?.[host]
      if (!entry || (entry.duration !== 'days30' && entry.duration !== 'always')) return null
      if (entry.until && entry.until <= now()) {
        delete saved[scope][host]
        write(saved)
        return null
      }
      return entry
    },
    set (scope: string, originator: string | undefined, duration: Duration): SiteTrust | null {
      const host = blockHost(originator)
      if (!host || !scope || duration === 'once') return null
      const entry: SiteTrust = { duration, until: duration === 'days30' ? now() + DAYS_30_SECONDS * 1000 : 0 }
      if (duration === 'session') session.set(key(scope, host), entry)
      else {
        const saved = read()
        saved[scope] = { ...(saved[scope] || {}), [host]: entry }
        write(saved)
      }
      changed()
      return entry
    },
    remove (scope: string, originator: string | undefined) {
      const host = blockHost(originator)
      if (!host) return
      session.delete(key(scope, host))
      const saved = read()
      if (saved[scope]?.[host]) { delete saved[scope][host]; write(saved) }
      changed()
    },
    /** The wallet locked: "This session" trust ends. */
    clearSession () { session.clear(); changed() },
    subscribe (listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

export const siteTrust = createSiteTrust()

if (typeof window !== 'undefined') {
  for (const event of SESSION_CLEAR_EVENTS) window.addEventListener(event, () => siteTrust.clearSession())
}

/** Grant arguments for a request answered by trust (as the prompt's own grant for that duration). */
export function trustGrantArgs (trust: SiteTrust): { ephemeral?: true; expiry?: number } {
  if (trust.duration === 'session') return { ephemeral: true }
  if (trust.duration === 'days30') return { expiry: Math.floor(trust.until / 1000) }
  return {}
}
