/**
 * Where the dashboard's nested routes sit, for Esc's "go back one level" (Raycast's pop to
 * root) and for naming the page in the command palette. Pure, so it can be tested.
 *
 * Back goes to the parent route, not browser history, so it is predictable however you got there:
 *   /dashboard/settings/backup|identity|trust → /dashboard/wallet-settings (the wallet's own pages
 *                                               keep their old addresses, under Wallet settings)
 *   /dashboard/settings/<other subpage>       → /dashboard/settings
 *   /dashboard/wallet-settings/<subpage>      → /dashboard/wallet-settings
 *   /dashboard/manage-app/…, /dashboard/app…, /dashboard/permissions  → /dashboard/apps
 *   /dashboard/collectibles/<collection>      → /dashboard/collectibles
 *   /dashboard/certificate/…                  → /dashboard/settings/identity (where certificates are listed)
 *   /dashboard/basket/…, /protocol/…, /counterparty/… → /dashboard/settings
 * Top-level pages (Wallet, Payments, Activity, Apps, Collectibles, Settings, Wallet settings) have no parent: Esc does nothing.
 */

/** Settings subpages that belong to the open wallet, so they sit under Wallet settings. */
const WALLET_SETTINGS_SUBPAGES = ['backup', 'identity', 'trust']

export function parentRoute(pathname: string): string | null {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean)
  if (parts[0] !== 'dashboard' || parts.length < 2) return null
  const [, area, sub] = parts
  if (area === 'settings') return parts.length > 2 ? (WALLET_SETTINGS_SUBPAGES.includes(sub) ? '/dashboard/wallet-settings' : '/dashboard/settings') : null
  if (area === 'wallet-settings') return parts.length > 2 ? '/dashboard/wallet-settings' : null
  if (area === 'manage-app' || area === 'app' || area === 'permissions') return '/dashboard/apps'
  if (area === 'collectibles') return parts.length > 2 ? '/dashboard/collectibles' : null
  if (area === 'certificate') return '/dashboard/settings/identity'
  if (area === 'basket' || area === 'protocol' || area === 'counterparty') return '/dashboard/settings'
  return null
}

/** The translation key naming the page at this path (its title in the palette's "page actions" group). */
export function pageNameKey(pathname: string): string {
  const [, area, sub] = pathname.split('/').filter(Boolean)
  if (area === 'settings') {
    return ({ backup: 'cmd_go_backup', identity: 'cmd_go_identity', trust: 'cmd_go_trust', advanced: 'settings_payments_title' } as Record<string, string>)[sub] || 'a11y_page_settings'
  }
  if (area === 'wallet-settings') return sub === 'advanced' ? 'wallet_settings_advanced_title' : 'wallet_settings_title'
  if (area === 'payments') return 'a11y_page_payments'
  if (area === 'activity') return 'a11y_page_activity'
  if (area === 'collectibles') return 'collect_title'
  if (area && ['apps', 'app-catalog', 'app', 'manage-app', 'permissions'].includes(area)) return 'a11y_page_apps'
  if (area && ['basket', 'protocol', 'counterparty', 'certificate'].includes(area)) return 'a11y_page_settings'
  return 'a11y_page_wallet'
}
