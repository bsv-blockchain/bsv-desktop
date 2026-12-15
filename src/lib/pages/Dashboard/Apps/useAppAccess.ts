/**
 * What each connected app may do, for the Connected tab's filters and rows: its spending
 * allowance (sats a month), how much of it the app has used this month, and whether it can see
 * your certificates. One look per app, all at once, when the tab is showing; kept for the session
 * per wallet so switching tabs is instant, and looked at again on reload().
 *
 * Where "used this month" comes from: WalletPermissionsManager.querySpentSince(token), the very
 * figure the manager checks before letting an app spend without asking
 * (ensureSpendingAuthorization: spent + amount ≤ authorizedAmount, otherwise it asks again).
 * It adds up the app's wallet actions labelled `admin originator <app>` and
 * `admin month <YYYY-MM>` (the calendar month in UTC, so it starts again on the 1st, UTC), net of
 * anything the same actions paid back. The Spending tab of Manage access shows the same number.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { WalletContext } from '../../../WalletContext'
import { bare, type AppAccessSummary, type AppCard } from './appsModel'

const cache = new WeakMap<object, Map<string, AppAccessSummary>>()

export interface AppAccess {
  /** by bare domain */
  access: Record<string, AppAccessSummary>
  /** every app has been looked at once (filters that depend on access can be trusted) */
  loaded: boolean
  /** look again, e.g. after a refresh or a revocation */
  reload: () => void
}

export function useAppAccess(apps: AppCard[], enabled: boolean): AppAccess {
  const { managers } = useContext(WalletContext)
  const manager = managers.permissionsManager as any
  const [access, setAccess] = useState<Record<string, AppAccessSummary>>({})
  const [loaded, setLoaded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const domains = apps.map(app => app.domain).join('|')
  useEffect(() => {
    if (!enabled) return
    // No wallet to ask: nothing to wait for.
    if (!manager) { setLoaded(true); return }
    let alive = true
    const known = cache.get(manager) ?? new Map<string, AppAccessSummary>()
    cache.set(manager, known)
    const show = () => { if (alive) setAccess(Object.fromEntries(known)) }
    show()
    // With every app already known (switching back to the tab), filters work at once.
    setLoaded(apps.every(app => known.has(bare(app.domain))))
    void Promise.all(apps.map(async app => {
      const key = bare(app.domain)
      try {
        const [spending, certificates] = await Promise.all([
          manager.listSpendingAuthorizations({ originator: app.domain }).catch(() => []),
          manager.listCertificateAccess({ originator: app.domain }).catch(() => []),
        ])
        const token = spending?.[0]
        const spend = Number(token?.authorizedAmount) || 0
        let spent: number | undefined
        if (token && spend > 0) {
          try { spent = Number(await manager.querySpentSince(token)) }
          catch { spent = undefined /* the limit still shows, without the meter */ }
        }
        known.set(key, { spend, identity: Array.isArray(certificates) && certificates.length > 0, spent: Number.isFinite(spent) ? spent : undefined })
      } catch { /* this app's hints stay off */ }
    })).then(() => { show(); if (alive) setLoaded(true) })
    return () => { alive = false }
  }, [enabled, manager, domains, attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => setAttempt(n => n + 1), [])
  return { access, loaded, reload }
}
