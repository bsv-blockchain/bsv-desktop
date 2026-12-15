/**
 * "The wallet is working" for the tray icon, which turns while anything here is in progress and
 * shows a check when it all finishes (electron/tray.ts). Any piece of work joins with `trayWork()`
 * and calls the returned function when done; the tray hears only the change between idle and busy.
 */
let count = 0
let reported = false

function report(): void {
  const busy = count > 0
  if (busy === reported) return
  reported = busy
  try { window.electronAPI?.tray?.setBusy?.(busy) } catch { /* not in the desktop app */ }
}

/** Start a piece of work; call the returned function (once) when it ends, however it ends. */
export function trayWork(): () => void {
  count++
  report()
  let ended = false
  return () => {
    if (ended) return
    ended = true
    count = Math.max(0, count - 1)
    report()
  }
}

/** Run `work` as tray work. */
export async function withTrayWork<T>(work: () => Promise<T>): Promise<T> {
  const end = trayWork()
  try { return await work() } finally { end() }
}
