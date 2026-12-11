/**
 * The home screen's "Hide balance", as a live value: Activity masks amounts too when it is on,
 * and follows it as it is turned on or off (here, on the home screen, or in another window).
 */
import { useCallback, useEffect, useState } from 'react'
import { HIDE_BALANCE_CHANGED_EVENT, HIDE_BALANCE_KEY, readHideBalance, writeHideBalance } from '../home/homeState'

export function useHideBalance(): [hidden: boolean, setHidden: (hidden: boolean) => void] {
  const [hidden, setHiddenState] = useState(() => readHideBalance())
  useEffect(() => {
    const changed = () => setHiddenState(readHideBalance())
    const fromStorage = (event: StorageEvent) => { if (event.key === null || event.key === HIDE_BALANCE_KEY) changed() }
    window.addEventListener(HIDE_BALANCE_CHANGED_EVENT, changed)
    window.addEventListener('storage', fromStorage)
    return () => {
      window.removeEventListener(HIDE_BALANCE_CHANGED_EVENT, changed)
      window.removeEventListener('storage', fromStorage)
    }
  }, [])
  const setHidden = useCallback((next: boolean) => writeHideBalance(next), [])
  return [hidden, setHidden]
}
