/**
 * Every permission token the wallet holds, for every app: the four list calls with no
 * originator, side by side (see permissionsModel.ts). A list that fails leaves the others shown
 * and `partial` set; when all four fail, `error` holds the first problem. Then, for each spending
 * limit, how much the app has used this month (querySpentSince, as Apps/useAppAccess.ts does),
 * filled in as it arrives.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { WalletContext } from '../../../WalletContext'
import { toRows, type PermissionLists, type PermissionRow } from './permissionsModel'

export interface PermissionsState {
  rows: PermissionRow[]
  loaded: boolean
  /** every list failed */
  error: unknown
  /** some lists failed: what's shown may be incomplete */
  partial: boolean
  /** sats used this month, by spending row id */
  spent: Record<string, number>
  reload: () => Promise<void>
  /** drop rows locally (after a revoke), before the next load confirms it */
  forget: (ids: Set<string>) => void
}

export function usePermissions(): PermissionsState {
  const { managers } = useContext(WalletContext)
  const manager = managers.permissionsManager as any
  const [rows, setRows] = useState<PermissionRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [partial, setPartial] = useState(false)
  const [spent, setSpent] = useState<Record<string, number>>({})
  const generation = useRef(0)

  const reload = useCallback(async () => {
    const run = ++generation.current
    if (!manager) { setRows([]); setLoaded(true); return }
    const calls = [
      ['spending', () => manager.listSpendingAuthorizations({})],
      ['certificate', () => manager.listCertificateAccess()],
      ['protocol', () => manager.listProtocolPermissions()],
      ['basket', () => manager.listBasketAccess()],
    ] as const
    const settled = await Promise.allSettled(calls.map(([, call]) => call()))
    if (run !== generation.current) return
    const lists: PermissionLists = {}
    let failures = 0
    let firstProblem: unknown = null
    settled.forEach((result, index) => {
      const kind = calls[index][0]
      if (result.status === 'fulfilled' && Array.isArray(result.value)) lists[kind] = result.value
      else {
        failures += 1
        firstProblem ??= result.status === 'rejected' ? result.reason : new Error('Unexpected answer')
        console.warn(`[Permissions] Couldn't list ${kind} permissions:`, result.status === 'rejected' ? result.reason : result.value)
      }
    })
    const next = toRows(lists)
    setRows(next)
    setPartial(failures > 0 && failures < calls.length)
    setError(failures === calls.length ? firstProblem : null)
    setLoaded(true)

    // This month's use of each spending limit, as each answer comes.
    const spending = next.filter(row => row.kind === 'spending' && Number(row.token.authorizedAmount) > 0)
    await Promise.all(spending.map(async row => {
      try {
        const value = Number(await manager.querySpentSince(row.token))
        if (run === generation.current && Number.isFinite(value)) setSpent(current => ({ ...current, [row.id]: value }))
      } catch { /* the limit still shows, without the meter */ }
    }))
  }, [manager])

  useEffect(() => { void reload() }, [reload])

  const forget = useCallback((ids: Set<string>) => setRows(current => current.filter(row => !ids.has(row.id))), [])

  return { rows, loaded, error, partial, spent, reload, forget }
}
