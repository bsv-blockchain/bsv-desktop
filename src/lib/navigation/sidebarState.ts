/**
 * The sidebar's three layouts, by window width (as shadcn/ui's sidebar does it):
 *
 *   drawer  (≤ 900px)        hidden; slides in over the page from the header button
 *   rail    (901–1199px)     a 68px icon rail; expanding it floats over the page, not saved
 *   docked  (≥ 1200px)       full width or collapsed to the rail; the choice is saved
 *
 * Cmd/Ctrl+B, View → Toggle sidebar, the header button and the sidebar's edge all toggle it.
 * Pure apart from the storage defaults, so it is tested with an in-memory storage.
 */

export const SIDEBAR_WIDTH = 248
export const SIDEBAR_RAIL_WIDTH = 68
export const DRAWER_MAX_WIDTH = 900
export const DOCKED_MIN_WIDTH = 1200

export type SidebarLayout = 'drawer' | 'rail' | 'docked'

export function sidebarLayout(windowWidth: number): SidebarLayout {
  if (windowWidth <= DRAWER_MAX_WIDTH) return 'drawer'
  return windowWidth < DOCKED_MIN_WIDTH ? 'rail' : 'docked'
}

/** How far the page sits from the left edge: the drawer floats, the rail and docked bar push. */
export function contentOffset(layout: SidebarLayout, collapsed: boolean): number {
  if (layout === 'drawer') return 0
  if (layout === 'rail') return SIDEBAR_RAIL_WIDTH
  return collapsed ? SIDEBAR_RAIL_WIDTH : SIDEBAR_WIDTH
}

/** CSS variable on <html>: the page's left offset (contentOffset) while the dashboard shows, so toasts centre on the page. */
export const CONTENT_OFFSET_VAR = '--content-offset'

/** Asks the dashboard to toggle the sidebar (Cmd/Ctrl+B, the menu, the palette). */
export const TOGGLE_SIDEBAR_EVENT = 'toggle-sidebar'
/** Opens the wallet profiles sheet at the foot of the sidebar (Wallet settings → Switch profile). */
export const OPEN_WALLET_PROFILES_EVENT = 'open-wallet-profiles'

/** localStorage: the docked sidebar is collapsed to its rail. */
export const SIDEBAR_COLLAPSED_KEY = 'sidebarCollapsed'

const browserStorage = (): Storage | undefined => {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined }
}

export function readSidebarCollapsed(storage: Pick<Storage, 'getItem'> | undefined = browserStorage()): boolean {
  try { return storage?.getItem(SIDEBAR_COLLAPSED_KEY) === '1' } catch { return false }
}

export function writeSidebarCollapsed(collapsed: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = browserStorage()): void {
  try {
    if (collapsed) storage?.setItem(SIDEBAR_COLLAPSED_KEY, '1')
    else storage?.removeItem(SIDEBAR_COLLAPSED_KEY)
  } catch { /* the choice lasts until the app reloads */ }
}

/** The sidebar's open/close motion: quick out, gentle settle. Off under reduced motion. */
export const SIDEBAR_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
export const SIDEBAR_DURATION_MS = 240
