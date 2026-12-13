/**
 * Locks the wallet when the computer locks its screen or goes to sleep. The main process reports
 * these from Electron's powerMonitor (`power.onSystemLock`), and the wallet locks the way the Lock
 * command does, without waiting for open sheets, since the person has left (createSystemLock in
 * autoLock.ts). Mounted by the dashboard.
 *
 * The wallet has no idle timer and no setting for this: it follows the operating system's own
 * screen lock, which the person sets up in the system settings.
 */
import { useEffect } from 'react'
import { LOCK_WALLET_EVENT, createSystemLock, type LockWalletDetail } from './autoLock'

export function useSystemLock(): void {
  useEffect(() => {
    const subscribe = window.electronAPI?.power?.onSystemLock
    if (typeof subscribe !== 'function') return
    const system = createSystemLock({
      lock: () => window.dispatchEvent(new CustomEvent<LockWalletDetail>(LOCK_WALLET_EVENT, { detail: { auto: true, reason: 'system' } })),
    })
    const unsubscribe = subscribe(() => system.locked())
    const unsubscribeResume = window.electronAPI?.power?.onSystemResume?.(() => system.resumed())
    return () => { system.stop(); unsubscribe?.(); unsubscribeResume?.() }
  }, [])
}
