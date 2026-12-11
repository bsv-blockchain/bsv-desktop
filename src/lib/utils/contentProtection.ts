/**
 * Keeps the window out of screenshots and screen recordings while secrets are on screen
 * (`window.electronAPI.setContentProtection`, a no-op on Linux).
 *
 * Several screens can show secrets at the same time (Settings → Security shows the phrase while
 * the backup check is open, and printing the emergency kit adds a third). Each one holds the
 * protection while it shows secrets. The protection goes off only when the last hold is released.
 */
type SetProtection = (enabled: boolean) => unknown

const defaultSet: SetProtection = enabled => window.electronAPI?.setContentProtection?.(enabled)

export function createContentProtection (set: SetProtection = defaultSet) {
  let holds = 0
  const apply = (enabled: boolean) => {
    try { void Promise.resolve(set(enabled)).catch(() => { /* no main process (tests, browser) */ }) } catch { /* same */ }
  }
  /** Turns the protection on until the returned function is called. Calling that twice does nothing more. */
  return function hold (): () => void {
    holds++
    if (holds === 1) apply(true)
    let released = false
    return () => {
      if (released) return
      released = true
      holds--
      if (holds === 0) apply(false)
    }
  }
}

/** The app's one shared counter. */
export const holdContentProtection = createContentProtection()
