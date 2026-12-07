/**
 * What each connected app may do, for the Connected tab's filters and row hints: its spending
 * allowance (sats a month) and whether it can see your certificates. One look per app, all at
 * once, when the tab is showing; kept for the session per wallet so switching tabs is instant.
 */
import { useContext, useEffect, useState } from 'react'
import { WalletContext } from '../../../WalletContext'
import { bare, type AppAccessSummary, type AppCard } from './appsModel'

const cache = new WeakMap<object, Map<string, AppAccessSummary>>()

export function useAppAccess(apps: AppCard[], enabled: boolean): Record<string, AppAccessSummary> {
  const { managers } = useContext(WalletContext)
  const manager = managers.permissionsManager as any
  const [access, setAccess] = useState<Record<string, AppAccessSummary>>({})
  const domains = apps.map(app => app.domain).join('|')
  useEffect(() => {
    if (!enabled || !manager) return
    let alive = true
    const known = cache.get(manager) ?? new Map<string, AppAccessSummary>()
    cache.set(manager, known)
    const show = () => { if (alive) setAccess(Object.fromEntries(known)) }
    show()
    void Promise.all(apps.map(async app => {
      const key = bare(app.domain)
      try {
        const [spending, certificates] = await Promise.all([
          manager.listSpendingAuthorizations({ originator: app.domain }).catch(() => []),
          manager.listCertificateAccess({ originator: app.domain }).catch(() => []),
        ])
        known.set(key, { spend: Number(spending?.[0]?.authorizedAmount) || 0, identity: Array.isArray(certificates) && certificates.length > 0 })
      } catch { /* this app's hints stay off */ }
    })).then(show)
    return () => { alive = false }
  }, [enabled, manager, domains]) // eslint-disable-line react-hooks/exhaustive-deps
  return access
}
