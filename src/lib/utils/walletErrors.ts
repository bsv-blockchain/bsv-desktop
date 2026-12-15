/**
 * Plain words for the wallet's own error messages, wherever they would otherwise reach people
 * as-is (toasts show error.message in many places). The toolbox's messages are written for
 * developers, and local storage wraps them again ("Storage method createAction failed: …").
 *
 *   "Storage method createAction failed: Insufficient funds in the available inputs to cover the
 *    cost of the required outputs and the transaction fee (51 more satoshis are needed, …"
 *   → "Not enough in your wallet. Add at least 51 sats with Get paid, then try again."
 *
 * Recognised, most specific first (only the message crosses IPC, so it goes by the text and the
 * WERR_ code names it may carry):
 *   not enough money     WERR_INSUFFICIENT_FUNDS / "Insufficient funds…"
 *   not sent             WERR_BROADCAST_UNAVAILABLE, WERR_REVIEW_ACTIONS (e.g. a double spend)
 *   wrong network        WERR_NETWORK_CHAIN
 *   wallet busy          SQLite "database is locked" / SQLITE_BUSY
 *   still opening        the wallet, its storage or services not there yet, WERR_NOT_ACTIVE
 *   offline              fetch failures, DNS / connection errors, timeouts, a server's 5xx
 *   not allowed          WERR_UNAUTHORIZED
 *   not valid            WERR_INVALID_PARAMETER / WERR_MISSING_PARAMETER / WERR_BAD_REQUEST
 *   went wrong           WERR_INTERNAL / WERR_NOT_IMPLEMENTED / WERR_INVALID_OPERATION
 * Anything else comes back unchanged, minus the storage wrapper: the app's own messages are
 * already written for people.
 */
// The global i18next instance, set up by ../i18n (imported by the app); not imported here so this stays testable.
import i18n from 'i18next'

const STORAGE_WRAPPER = /^(?:Error:\s*)?Storage method \w+ failed:\s*/i
const MORE_NEEDED = /\((\d[\d,]*) more satoshis? (?:are|is) needed/i

type Translate = (key: string, options?: Record<string, unknown>) => string

const RULES: Array<[RegExp, string]> = [
  [/WERR_BROADCAST_UNAVAILABLE|Unable to broadcast transaction|WERR_REVIEW_ACTIONS|require review\.?$|double.?spend/i, 'wallet_err_not_sent'],
  [/WERR_NETWORK_CHAIN|network chain is invalid/i, 'wallet_err_network_chain'],
  [/database is locked|SQLITE_BUSY/i, 'wallet_err_busy'],
  [/WERR_NOT_ACTIVE|not accessing user's active storage|^Wallet (?:manager )?not available|^Storage manager not available|^Services not set|^Settings not available|^Failed to make storage available|^Failed to initialize services|not authenticated/i, 'wallet_err_not_ready'],
  [/fetch failed|failed to fetch|network ?error|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|timeout of \d+ ?ms exceeded|(?:Server responded with|status code) 5\d\d/i, 'wallet_err_offline'],
  [/WERR_UNAUTHORIZED|Access is denied due to an authorization error/i, 'wallet_err_unauthorized'],
  [/WERR_INVALID_PARAMETER|WERR_MISSING_PARAMETER|WERR_BAD_REQUEST|^The \w+ parameter must be|^The required \w+ parameter is missing|^The request is invalid/i, 'wallet_err_invalid'],
  [/WERR_INTERNAL|An internal error has occurred|WERR_NOT_IMPLEMENTED|^Not implemented\.?$|WERR_INVALID_OPERATION|An invalid operation was requested/i, 'wallet_err_generic'],
]

/** Whether the wallet refused for lack of money (the one failure a contact save can fall back from). */
export const isInsufficientFunds = (message: string) => /WERR_INSUFFICIENT_FUNDS|insufficient funds/i.test(message)

export function plainWalletError(message: string, t: Translate = (key, options) => i18n.t(key, options) as string): string {
  const text = message.replace(STORAGE_WRAPPER, '')
  if (/WERR_INSUFFICIENT_FUNDS|insufficient funds/i.test(text)) {
    const more = Number((text.match(MORE_NEEDED)?.[1] ?? '').replace(/,/g, ''))
    return more > 0 ? t('wallet_err_insufficient_amount', { count: more }) : t('wallet_err_insufficient')
  }
  for (const [pattern, key] of RULES) if (pattern.test(text)) return t(key)
  return text
}
