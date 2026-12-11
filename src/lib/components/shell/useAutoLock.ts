/**
 * "Lock automatically" (Settings → Preferences): locks the wallet after the chosen minutes
 * without a key press, click, tap or scroll. Off ("Never") by default. Mounted by the dashboard.
 *
 * Never mid-prompt: while a permission or payment request is queued, or any sheet or dialog is
 * open, it waits and looks again every few seconds, and locks once it has closed. Not while the
 * window is hidden (closed to the tray, or minimised): then nobody can close that sheet, so it
 * locks on time (idleLockWaits in autoLock.ts). The lock itself
 * is the menu's (LOCK_WALLET_EVENT), with its own checks: if the wallet is still busy (an app
 * request over the HTTP bridge, a payment going out) it doesn't lock and this asks again later.
 *
 * The open profile may have its own idle time ("Use for this profile only" in Wallet settings,
 * utils/profileSettings.ts); it wins over the app-wide choice while that profile is open.
 *
 * Also "Lock when the computer sleeps or locks" (on by default): the main process reports sleep
 * and screen lock (`power.onSystemLock`) and the wallet locks the same way, without waiting for
 * open sheets, since the person has left (createSystemLock in autoLock.ts).
 */
import { useContext, useEffect, useRef, useState } from 'react'
import { WalletContext } from '../../WalletContext'
import { AUTO_LOCK_CHANGED_EVENT, AUTO_LOCK_KEY, LOCK_WALLET_EVENT, createIdleLock, createSystemLock, idleLockWaits, readEffectiveAutoLockMinutes, readLockOnSleep, type IdleLock, type LockWalletDetail } from './autoLock'
import { PROFILE_SETTINGS_CHANGED_EVENT, PROFILE_SETTINGS_KEY } from '../../utils/profileSettings'
import { hasOpenOverlay } from './shortcuts'

/** The running idle timer, for autoLockAt (one dashboard, so one timer at a time). */
let runningIdle: IdleLock | null = null

/** When the idle timer will lock the wallet (ms), or null when "Lock automatically" is off. */
export function autoLockAt(): number | null {
  return runningIdle?.lockAt() ?? null
}

/** Any dialog, sheet, menu or popover on screen, MUI or not. */
function dialogOpen(): boolean {
  return hasOpenOverlay() || !!document.querySelector('.MuiDialog-root:not(.MuiModal-hidden)')
}

export function useAutoLock(): void {
  const { basketRequests, protocolRequests, certificateRequests, spendingRequests, groupPermissionRequests, counterpartyPermissionRequests, switchingNetwork, activeProfile } = useContext(WalletContext)
  const profileKey = activeProfile?.identityKey
  const [minutes, setMinutes] = useState(() => readEffectiveAutoLockMinutes(profileKey))
  // A request waiting for an answer (its sheet may be between two queued items): read through a ref.
  const pending = useRef(false)
  pending.current = !!switchingNetwork || [basketRequests, protocolRequests, certificateRequests, spendingRequests, groupPermissionRequests, counterpartyPermissionRequests].some(queue => (queue?.length ?? 0) > 0)

  useEffect(() => {
    const reread = () => setMinutes(readEffectiveAutoLockMinutes(profileKey))
    reread()
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === AUTO_LOCK_KEY || event.key === PROFILE_SETTINGS_KEY) reread() }
    window.addEventListener(AUTO_LOCK_CHANGED_EVENT, reread)
    window.addEventListener(PROFILE_SETTINGS_CHANGED_EVENT, reread)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(AUTO_LOCK_CHANGED_EVENT, reread); window.removeEventListener(PROFILE_SETTINGS_CHANGED_EVENT, reread); window.removeEventListener('storage', onStorage) }
  }, [profileKey])

  // Sleep or screen lock. The preference is read each time, so a change in Settings applies at once.
  useEffect(() => {
    const subscribe = window.electronAPI?.power?.onSystemLock
    if (typeof subscribe !== 'function') return
    const system = createSystemLock({
      enabled: () => readLockOnSleep(),
      lock: () => window.dispatchEvent(new CustomEvent<LockWalletDetail>(LOCK_WALLET_EVENT, { detail: { auto: true, reason: 'system' } })),
    })
    const unsubscribe = subscribe(() => system.locked())
    const unsubscribeResume = window.electronAPI?.power?.onSystemResume?.(() => system.resumed())
    return () => { system.stop(); unsubscribe?.(); unsubscribeResume?.() }
  }, [])

  useEffect(() => {
    if (!minutes) return
    const idle = createIdleLock({
      limitMs: minutes * 60_000,
      isBlocked: () => idleLockWaits({ hidden: document.visibilityState === 'hidden', pending: pending.current, overlay: dialogOpen() }),
      lock: () => window.dispatchEvent(new CustomEvent<LockWalletDetail>(LOCK_WALLET_EVENT, { detail: { auto: true } })),
    })
    runningIdle = idle
    const onActivity = () => idle.activity()
    const onVisibility = () => { if (document.visibilityState === 'visible') idle.activity() }
    // Capture, so a sheet that stops its keys still counts; passive, so scrolling never waits on this.
    const options: AddEventListenerOptions = { capture: true, passive: true }
    const events = ['keydown', 'pointerdown', 'wheel'] as const
    events.forEach(name => window.addEventListener(name, onActivity, options))
    window.addEventListener('focus', onActivity)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      idle.stop()
      if (runningIdle === idle) runningIdle = null
      events.forEach(name => window.removeEventListener(name, onActivity, options))
      window.removeEventListener('focus', onActivity)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [minutes])
}
