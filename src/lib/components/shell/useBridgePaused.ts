/**
 * Pause apps (electron/bridgeControl.ts): whether apps are paused, kept current from main (the
 * tray menu can change it too), and the way to change it. `null` outside the desktop app.
 */
import { useCallback, useEffect, useState } from 'react'

export function useBridgePaused(): { paused: boolean | null; setPaused: (paused: boolean) => Promise<boolean> } {
  const bridge = typeof window !== 'undefined' ? window.electronAPI?.bridge : undefined
  const [paused, setPausedState] = useState<boolean | null>(null)

  useEffect(() => {
    if (!bridge) return
    let live = true
    const unsubscribe = bridge.onPausedChange(value => { if (live) setPausedState(value) })
    void bridge.getPaused().then(value => { if (live) setPausedState(value) }).catch(() => { /* not available */ })
    return () => { live = false; unsubscribe() }
  }, [bridge])

  const setPaused = useCallback(async (next: boolean) => {
    if (!bridge) throw new Error('Not available')
    const value = await bridge.setPaused(next)
    setPausedState(value)
    return value
  }, [bridge])

  return { paused, setPaused }
}
