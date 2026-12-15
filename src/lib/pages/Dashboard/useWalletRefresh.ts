import { useEffect, useRef } from 'react'

/** The event the refresh shortcut (Cmd/Ctrl+R) sends to the screen that is showing. */
export const WALLET_REFRESH_EVENT = 'wallet-refresh'

/**
 * Re-runs this screen's data loads when the refresh shortcut is pressed. The latest `reload`
 * is always the one called, and the listener goes away with the screen.
 */
export function useWalletRefresh(reload: () => void | Promise<unknown>) {
  const latest = useRef(reload)
  latest.current = reload
  useEffect(() => {
    const onRefresh = () => { void latest.current() }
    window.addEventListener(WALLET_REFRESH_EVENT, onRefresh)
    return () => window.removeEventListener(WALLET_REFRESH_EVENT, onRefresh)
  }, [])
}
