/**
 * Keeping your place, after Raycast: the tab you were on and Activity's filters (remembered
 * across launches, in localStorage) and what you searched or how far you scrolled (for this
 * session only, in sessionStorage). Storage that is missing or broken just means starting fresh.
 */

type Store = Pick<Storage, 'getItem' | 'setItem'>

const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
const session = (): Store | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage } catch { return null } }

export const VIEW_KEYS = {
  paymentsTab: 'view.payments.tab',
  appsTab: 'view.apps.tab',
  activitySearch: 'view.activity.search',
  activityScroll: 'view.activity.scroll',
} as const

/** A remembered choice, when it is one of `allowed`; otherwise `fallback`. */
export function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T, store: Store | null = local()): T {
  try {
    const value = store?.getItem(key)
    return allowed.includes(value as T) ? (value as T) : fallback
  } catch { return fallback }
}

export function writeChoice(key: string, value: string, store: Store | null = local()): void {
  try { store?.setItem(key, value) } catch { /* storage full or unavailable: forget it */ }
}

/** Something kept on this computer (localStorage) as text, or '' when there is none. */
export function readLocal(key: string, store: Store | null = local()): string {
  try { return store?.getItem(key) ?? '' } catch { return '' }
}

/**
 * A view key for one wallet on one network, so what was searched or scrolled in one wallet,
 * profile or network is never put back in another.
 */
export function scopedViewKey(key: string, scope: { chain?: string; identityKey?: string | null }): string {
  return `${key}:${scope.chain || ''}:${scope.identityKey || ''}`
}

export function readSession(key: string, store: Store | null = session()): string {
  try { return store?.getItem(key) ?? '' } catch { return '' }
}

export function writeSession(key: string, value: string, store: Store | null = session()): void {
  try { store?.setItem(key, value) } catch { /* storage full or unavailable: forget it */ }
}
