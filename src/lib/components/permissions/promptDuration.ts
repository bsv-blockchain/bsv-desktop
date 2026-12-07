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
 * and grouped prompts (`grantCounterpartyPermission`, `grantGroupedPermission`) take an expiry
 * but have no ephemeral form (resolving them without tokens only lets the app ask again item by
 * item), so they offer "For 30 days" and "Always". A grouped spending limit is always stored
 * without expiry by the toolbox (a monthly limit). Spending prompts keep their own choice.
 *
 * The last choice per prompt kind is remembered on this computer:
 *   prompts-duration-v1:<kind> → "once" | "session" | "days30" | "always"
 */

export type PromptKind = 'protocol' | 'basket' | 'certificate' | 'counterparty' | 'group'
export type Duration = 'once' | 'session' | 'days30' | 'always'

export const DEFAULT_DURATION: Duration = 'always'
export const DAYS_30_SECONDS = 30 * 24 * 60 * 60
export const DURATION_KEY_PREFIX = 'prompts-duration-v1'

const ALL: Duration[] = ['once', 'session', 'days30', 'always']
const STORED_ONLY: Duration[] = ['days30', 'always']

/** The choices a prompt kind offers, in the order they are shown. */
export function durationsFor (kind: PromptKind): Duration[] {
  return kind === 'counterparty' || kind === 'group' ? STORED_ONLY : ALL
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

/** The last choice for `kind` on this computer, if that kind still offers it; else the default. */
export function readDuration (storage: DurationStorage | null, kind: PromptKind): Duration {
  let saved: string | null = null
  try { saved = storage?.getItem(durationKey(kind)) ?? null } catch { /* unreadable */ }
  return durationsFor(kind).includes(saved as Duration) ? saved as Duration : DEFAULT_DURATION
}

export function writeDuration (storage: DurationStorage | null, kind: PromptKind, duration: Duration): void {
  if (!durationsFor(kind).includes(duration)) return
  try { storage?.setItem(durationKey(kind), duration) } catch { /* full or blocked: a convenience */ }
}
