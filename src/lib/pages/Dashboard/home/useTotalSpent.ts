import { useCallback, useContext, useEffect, useState } from 'react'
import { WalletContext } from '../../../WalletContext'
import { readTotalSpent, type TotalSpent } from './totalSpent'

/**
 * The total, read when first wanted (`enabled`) and again whenever the balance changes while it's
 * wanted. null while the first read runs; undefined if it couldn't be read.
 */
export function useTotalSpent(enabled: boolean): TotalSpent | null | undefined {
  const { managers, adminOriginator, chain, activeProfile } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const [total, setTotal] = useState<TotalSpent | null | undefined>(null)
  const [stamp, setStamp] = useState(0)
  // Another profile or network: start over.
  useEffect(() => { setTotal(null) }, [chain, activeProfile?.identityKey])
  const bump = useCallback(() => setStamp(value => value + 1), [])
  useEffect(() => {
    if (!enabled) return
    window.addEventListener('balance-changed', bump)
    window.addEventListener('tx-status-changed', bump)
    return () => { window.removeEventListener('balance-changed', bump); window.removeEventListener('tx-status-changed', bump) }
  }, [enabled, bump])
  useEffect(() => {
    if (!enabled || !wallet) return
    let alive = true
    readTotalSpent(wallet, adminOriginator).then(value => { if (alive) setTotal(value) }, () => { if (alive) setTotal(previous => previous ?? undefined) })
    return () => { alive = false }
  }, [enabled, wallet, adminOriginator, chain, activeProfile?.identityKey, stamp])
  return total
}
