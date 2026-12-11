/**
 * A double-click on a prompt's approve button must not answer the next request. The sheet
 * stays open between queued requests and only its content changes, so the second click of a
 * double-click (or a key repeat) would land on the next request's approve button, e.g. the
 * next payment's Pay. For PRIMARY_GUARD_MS after a request appears, its approve button
 * ignores clicks; "Don't allow" is never held back.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export const PRIMARY_GUARD_MS = 600

/**
 * The guard's clock. `arm` starts the quiet period (a new request is on screen); `blocked`
 * says whether a click now falls inside it. Time comes from `now`, so it holds even before
 * the disabled look has rendered.
 */
export function createPrimaryGuard (now: () => number = Date.now, ms: number = PRIMARY_GUARD_MS) {
  let until = -Infinity
  return {
    arm () { until = now() + ms },
    blocked () { return now() < until },
    /** ms left in the quiet period, 0 once it is over */
    remaining () { return Math.max(0, until - now()) },
  }
}

/**
 * Arms the guard when the prompt mounts and whenever `requestKey` changes. Returns whether
 * the approve button is held back (for its disabled look) and `guard`, which wraps its click
 * handler so a click inside the quiet period does nothing.
 */
export function usePrimaryGuard (requestKey: string | undefined) {
  const clock = useRef(createPrimaryGuard())
  const [held, setHeld] = useState(true)

  // Before paint, so the new request never shows an approve button that would accept a click.
  useLayoutEffect(() => {
    clock.current.arm()
    setHeld(true)
  }, [requestKey])

  useEffect(() => {
    if (!held) return
    const timer = setTimeout(() => setHeld(false), clock.current.remaining())
    return () => clearTimeout(timer)
  }, [held, requestKey])

  const guard = useCallback((onClick: () => void) => () => {
    if (clock.current.blocked()) return
    onClick()
  }, [])

  return { held, guard }
}
