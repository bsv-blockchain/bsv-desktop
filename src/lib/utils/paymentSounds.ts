/**
 * The "Payment sounds" preference and the rule for when a payment tone plays (after BSV Browser's
 * sounds: payment-send.wav when a payment you made goes out, payment-receive.wav when money
 * arrives). On by default. Stored on this device in localStorage like the Notifications
 * preference, so it applies to every wallet profile and works before sign-in. Changes are
 * announced in this window ({@link PAYMENT_SOUNDS_EVENT}) and picked up from other windows through
 * the storage event.
 *
 * A tone is never the only signal: the Sent step, the toast and the system notification say the
 * same thing in words. No React and no audio here, so the rule is tested directly
 * (test/paymentSounds.test.ts); sounds/playPaymentSound.ts plays the files.
 */

export const PAYMENT_SOUNDS_KEY = 'bsv-desktop-payment-sounds-v1'
export const PAYMENT_SOUNDS_EVENT = 'payment-sounds-changed'
/** Payments that arrive within this long of the last receive tone fold into it (like the toasts). */
export const RECEIVE_TONE_GAP_MS = 3000

export type PaymentSound = 'send' | 'receive'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function storage(): StorageLike | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Anything but a stored 'off' is on. */
export function readPaymentSoundsEnabled(store: StorageLike | null = storage()): boolean {
  try { return store?.getItem(PAYMENT_SOUNDS_KEY) !== 'off' } catch { return true }
}

export function writePaymentSoundsEnabled(enabled: boolean, store: StorageLike | null = storage()): void {
  try { store?.setItem(PAYMENT_SOUNDS_KEY, enabled ? 'on' : 'off') } catch { /* blocked storage: the choice lasts for this session only */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<boolean>(PAYMENT_SOUNDS_EVENT, { detail: enabled }))
  }
}

/** Calls `fn` with the new value whenever it changes (in this window or another). */
export function subscribePaymentSoundsEnabled(fn: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  const onChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail
    fn(typeof detail === 'boolean' ? detail : readPaymentSoundsEnabled())
  }
  const onStorage = (event: StorageEvent) => { if (event.key === PAYMENT_SOUNDS_KEY || event.key === null) fn(readPaymentSoundsEnabled()) }
  window.addEventListener(PAYMENT_SOUNDS_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(PAYMENT_SOUNDS_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

export interface PaymentSoundContext {
  sound: PaymentSound
  /** the Payment sounds switch */
  enabled: boolean
  /** notifications are muted from the tray (notificationSettings.mutedUntil): tones are quiet too */
  muted: boolean
  /** a system notification is showing for this payment: it makes its own sound, so ours would double it */
  systemNotice?: boolean
  now: number
  /** when the last tone of this kind played (ms), 0 if never */
  lastPlayedAt?: number
}

/**
 * Whether a payment tone plays:
 * - never with Payment sounds off, or while notifications are muted;
 * - the send tone plays for every payment you make (you are looking at the Sent step);
 * - the receive tone plays once for a burst of arrivals (within {@link RECEIVE_TONE_GAP_MS}), and
 *   not when a system notification sounds for it instead (the window is in the background).
 */
export function shouldPlayPaymentSound({ sound, enabled, muted, systemNotice = false, now, lastPlayedAt = 0 }: PaymentSoundContext): boolean {
  if (!enabled || muted) return false
  if (sound === 'send') return true
  if (systemNotice) return false
  return !(lastPlayedAt > 0 && now - lastPlayedAt >= 0 && now - lastPlayedAt < RECEIVE_TONE_GAP_MS)
}
