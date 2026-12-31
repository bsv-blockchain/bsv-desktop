import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { WalletContext } from '../WalletContext'
import { readRecentActions } from '../utils/walletOverview'
import { loadAccountBalance } from '../utils/loadAccountBalance'
import { readOverviewCache, writeOverviewCache, type WalletOverviewCache } from '../utils/walletOverviewCache'
import { withTrayWork } from '../services/trayActivity'
import type { WalletAction } from '@bsv/sdk'
import { plainWalletError } from '../utils/walletErrors'

/**
 * Announced after each read (detail: `{ at }` when it succeeded, `{ error }` when it failed), so the
 * tray's status line ("Up to date · checked 2 min ago") follows whichever page read last.
 */
export const WALLET_OVERVIEW_READ_EVENT = 'wallet-overview-read'
export type WalletOverviewReadDetail = { at?: number; error?: string }
const announceRead = (detail: WalletOverviewReadDetail) => {
  try { window.dispatchEvent(new CustomEvent<WalletOverviewReadDetail>(WALLET_OVERVIEW_READ_EVENT, { detail })) } catch { /* no window */ }
}

/**
 * The balance and recent activity for Home, Activity and Payments.
 *
 * Instant start: the last read for this wallet and network (utils/walletOverviewCache.ts) is
 * shown at once, with `stale` true and `loading` false, and the fresh read replaces it quietly.
 * `refreshing` is true while any read runs, cached data on screen or not. A failed read keeps
 * the saved figures on screen (still `stale`) and sets `error`. `checkedAt`: when the last read
 * succeeded (null until one has), for the tray's "Up to date · checked 2 min ago".
 */
export function useWalletOverview(limit = 30) {
  const { managers, adminOriginator, chain, activeProfile } = useContext(WalletContext)
  const identityKey = activeProfile?.identityKey
  const [seed] = useState(() => readOverviewCache(identityKey, chain))
  const [balance, setBalance] = useState<number | null>(seed?.balance ?? null)
  const [actions, setActions] = useState<WalletAction[]>((seed?.actions as WalletAction[]) ?? [])
  const [totalActions, setTotalActions] = useState(seed?.totalActions ?? 0)
  // Saved figures on screen, not yet replaced by a fresh read; and when they were read.
  const [cachedAt, setCachedAt] = useState<number | null>(seed?.savedAt ?? null)
  const [reading, setReading] = useState(true)
  const [error, setError] = useState('')
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const current = ++generation.current
    const wallet = managers.permissionsManager
    if (!wallet) { setReading(false); return }
    setReading(true)
    try {
      // The tray icon turns while this reads (trayActivity.ts).
      const [amount, recent] = await withTrayWork(() => Promise.all([
        loadAccountBalance(wallet, adminOriginator),
        readRecentActions(wallet, adminOriginator, limit),
      ]))
      if (current !== generation.current) return
      setBalance(amount)
      setActions(recent.actions)
      setTotalActions(recent.totalActions)
      setCachedAt(null)
      setError('')
      const at = Date.now()
      setCheckedAt(at)
      announceRead({ at })
      writeOverviewCache(identityKey, chain, { balance: amount, actions: recent.actions, totalActions: recent.totalActions })
    } catch (error) {
      if (current === generation.current) {
        const message = plainWalletError(error?.message || '') || "Couldn't refresh your wallet. Try again."
        setError(message)
        announceRead({ error: message })
      }
    } finally { if (current === generation.current) setReading(false) }
  }, [managers.permissionsManager, adminOriginator, chain, identityKey, limit])
  // Another wallet, network or profile: what was shown is not theirs. Loading more (a higher
  // `limit`) keeps the list on screen and the next read adds the older actions under it.
  useEffect(() => {
    setBalance(null); setActions([]); setTotalActions(0); setCheckedAt(null)
  }, [managers.permissionsManager, chain, activeProfile?.identityKey])
  // ...and that wallet's saved figures, if any, are shown until its read lands (same render).
  useEffect(() => {
    const saved: WalletOverviewCache | null = readOverviewCache(identityKey, chain)
    if (saved) {
      setBalance(saved.balance)
      setActions(saved.actions as WalletAction[])
      setTotalActions(saved.totalActions)
    }
    setError('')
    setCachedAt(saved?.savedAt ?? null)
  }, [managers.permissionsManager, chain, activeProfile?.identityKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    void refresh()
    const update = () => { void refresh() }
    window.addEventListener('balance-changed', update)
    window.addEventListener('tx-status-changed', update)
    return () => {
      generation.current++
      window.removeEventListener('balance-changed', update)
      window.removeEventListener('tx-status-changed', update)
    }
  }, [refresh])
  const stale = cachedAt !== null || (!!error && checkedAt !== null)
  return { balance, actions, totalActions, loading: reading && !stale, refreshing: reading, stale, cachedAt, checkedAt, error, refresh }
}
