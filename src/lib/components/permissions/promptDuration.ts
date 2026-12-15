/**
 * How long an approval lasts, chosen on the prompt (as Rabby and Phantom do), and what each
 * choice means to WalletPermissionsManager (@bsv/wallet-toolbox 2.15):
 *
 * - "Just this time" (`once`): `grantPermission({ requestID, ephemeral: true })`. The waiting
 *   call goes ahead and nothing is stored: no permission token, no cache entry, so the next
 *   call asks again.
 * - "Until I lock" (`session`): the same ephemeral grant, and the request is remembered in
 *   memory (sessionGrants.ts). Until the wallet locks (or the window reloads, or the profile
 *   changes), the same request is answered with another ephemeral grant without a prompt.
 *   Nothing is written to the wallet.
 * - "For 30 days" (`days30`): a permission token whose expiry (unix seconds) is 30 days away.
 *   After it the toolbox asks again, as a renewal.
 * - "Always" (`always`): a token with expiry 0 (never expires). What Allow did before, so it
 *   is the default.
 *
 * Protocol, basket and certificate prompts (`grantPermission`) support all four. Counterparty
 * prompts (`grantCounterpartyPermission`) take an expiry but have no ephemeral form, so they
 * offer "For 30 days" and "Always". Spending prompts keep their own choice.
 *
 * Grouped prompts (`grantGroupedPermission`) offer "Until I lock", "For 30 days" and "Always",
 * and always start on "Until I lock" (nothing on chain, no fee). "Until I lock" is the toolbox's
 * session grant (`sessionDurationMs`, at most 30 minutes), and each granted item is remembered in
 * sessionGrants.ts, so once the toolbox's session runs out the same requests are still answered
 * without a prompt until the wallet locks (requestGate.ts). The toolbox has no session form for a
 * spending limit, so while the group's spending limit is ticked only the stored choices show
 * (a grouped spending limit is always stored without expiry: a monthly limit).
 *
 * The last choice per prompt kind is remembered on this computer (not for grouped prompts):
 *   prompts-duration-v1:<kind> → "once" | "session" | "days30" | "always"
 */

export type PromptKind = 'protocol' | 'basket' | 'certificate' | 'counterparty' | 'group'
export type Duration = 'once' | 'session' | 'days30' | 'always'

export const DEFAULT_DURATION: Duration = 'always'
export const DAYS_30_SECONDS = 30 * 24 * 60 * 60
export const DURATION_KEY_PREFIX = 'prompts-duration-v1'

const ALL: Duration[] = ['once', 'session', 'days30', 'always']
const STORED_ONLY: Duration[] = ['days30', 'always']
const GROUP: Duration[] = ['session', 'days30', 'always']

/** The toolbox's longest session grant; "Until I lock" renews it while the wallet stays unlocked. */
export const SESSION_GRANT_MS = 30 * 60 * 1000

/** Prompt kinds that always start on one choice instead of the last one made. */
const FIXED_DEFAULT: Partial<Record<PromptKind, Duration>> = { group: 'session' }

/**
 * The choices a prompt kind offers, in the order they are shown. `withSpending`: a grouped
 * request whose spending limit is ticked (the toolbox can't hold a spending limit for a session).
 */
export function durationsFor (kind: PromptKind, withSpending = false): Duration[] {
  if (kind === 'counterparty') return STORED_ONLY
  if (kind === 'group') return withSpending ? STORED_ONLY : GROUP
  return ALL
}

/** The translation key of each choice's label. */
export const DURATION_LABEL_KEYS: Record<Duration, string> = {
  once: 'prompts_duration_once',
  session: 'prompts_duration_session',
  days30: 'prompts_duration_30_days',
  always: 'prompts_duration_always',
}

/** Unix seconds a stored grant runs out at: 0 (never) unless "For 30 days". */
export function expiryFor (duration: Duration, nowMs: number = Date.now()): number {
  return duration === 'days30' ? Math.floor(nowMs / 1000) + DAYS_30_SECONDS : 0
}

/** True for the choices that grant once, without storing a permission token. */
export const isEphemeral = (duration: Duration): boolean => duration === 'once' || duration === 'session'

/**
 * The arguments for `grantPermission` besides `requestID`. "Always" adds nothing, so it is
 * exactly the call Allow made before.
 */
export function grantArgs (duration: Duration, nowMs: number = Date.now()): { ephemeral?: true; expiry?: number } {
  if (isEphemeral(duration)) return { ephemeral: true }
  if (duration === 'days30') return { expiry: expiryFor(duration, nowMs) }
  return {}
}

export interface DurationStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
}

export const durationKey = (kind: PromptKind): string => `${DURATION_KEY_PREFIX}:${kind}`

/**
 * `grantGroupedPermission`'s arguments besides `requestID` and `granted`: a session grant for
 * "Until I lock", else an expiry (0 for "Always").
 */
export function groupGrantArgs (duration: Duration, nowMs: number = Date.now()): { sessionDurationMs: number } | { expiry: number } {
  return duration === 'session' ? { sessionDurationMs: SESSION_GRANT_MS } : { expiry: expiryFor(duration, nowMs) }
}

/** The last choice for `kind` on this computer, if that kind still offers it; else the default. */
export function readDuration (storage: DurationStorage | null, kind: PromptKind): Duration {
  const fixed = FIXED_DEFAULT[kind]
  if (fixed) return fixed
  let saved: string | null = null
  try { saved = storage?.getItem(durationKey(kind)) ?? null } catch { /* unreadable */ }
  return durationsFor(kind).includes(saved as Duration) ? saved as Duration : DEFAULT_DURATION
}

export function writeDuration (storage: DurationStorage | null, kind: PromptKind, duration: Duration): void {
  if (FIXED_DEFAULT[kind] || !durationsFor(kind).includes(duration)) return
  try { storage?.setItem(durationKey(kind), duration) } catch { /* full or blocked: a convenience */ }
}
