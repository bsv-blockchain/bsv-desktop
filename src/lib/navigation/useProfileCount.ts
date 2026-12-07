import { useContext, useEffect, useState } from 'react'
import { WalletContext } from '../WalletContext'

/** Fired on window when a profile is added or renamed (Menu.tsx), so counts and names follow. */
export const WALLET_PROFILES_CHANGED_EVENT = 'wallet-profiles-changed'

/** How many profiles the open wallet has (1 for wallets that can't have more). */
export function useProfileCount(): number {
  const { managers, activeProfile } = useContext(WalletContext)
  const manager = managers.walletManager
  const supportsProfiles = typeof manager?.listProfiles === 'function'
  const [count, setCount] = useState(1)
  useEffect(() => {
    if (!supportsProfiles) { setCount(1); return }
    let alive = true
    const read = () => { Promise.resolve(manager.listProfiles()).then((list: unknown[]) => { if (alive) setCount(Array.isArray(list) ? Math.max(1, list.length) : 1) }).catch(() => {}) }
    read()
    window.addEventListener(WALLET_PROFILES_CHANGED_EVENT, read)
    return () => { alive = false; window.removeEventListener(WALLET_PROFILES_CHANGED_EVENT, read) }
  }, [supportsProfiles, manager, activeProfile?.identityKey])
  return count
}
