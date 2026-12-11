/**
 * Coalesces "you were paid" toasts. The first arrival is shown at once ("+500 sats from Alice");
 * arrivals within `windowMs` after it are folded into that same toast, which is replaced by a
 * summary ("+12,000 sats from 3 payments") covering all of them, so a burst never stacks a toast
 * per payment. Pure (no React), so the PaymentToasts component stays thin.
 *
 * Toasts keep to one line. `fit(prefix, name)` returns the text with the sender's name shortened
 * as needed to fit; the default leaves it whole.
 *
 * `show(text)` shows a new toast and returns a handle for it; `show(text, handle)` replaces the
 * toast with that handle (or shows a new one if it is gone).
 */
import { formatSatoshis } from '../components/AmountDisplay/amountFormatHelpers'

export type PaidToast = { amount: number; from: string; live: boolean }

const defaultFormat = (sats: number) => formatSatoshis(sats, false, true, null, 'SATS')

const keepWhole = (prefix: string, name: string) => prefix + name

export function createToastQueue(show: (text: string, replace?: unknown) => unknown, windowMs = 3000, format: (sats: number) => string = defaultFormat, fit: (prefix: string, name: string) => string = keepWhole): { push(p: PaidToast): void; flush(): void } {
  let open: { handle: unknown; count: number; total: number } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Ends the window: the next arrival gets a toast of its own. */
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    open = null
  }
  return {
    push(p) {
      if (open) {
        open.count++
        open.total += p.amount
        open.handle = show(`+${format(open.total)} from ${open.count} payments`, open.handle) ?? open.handle
        return
      }
      const handle = show(fit(`+${format(p.amount)} from `, p.from))
      open = { handle, count: 1, total: p.amount }
      timer = setTimeout(flush, windowMs)
    },
    flush
  }
}
