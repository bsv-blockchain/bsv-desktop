/**
 * The two synth bells share inharmonic partials. Send rises E5 G5 B5 with a soft B4 underneath.
 * Receive rises from B4 to G5 with a soft D5 and G4 underneath.
 * Vite copies both files into dist/assets, which the packaged app ships with
 * dist/**. Fire and forget: it never throws and never waits. A blocked autoplay, a missing audio
 * device or a decode error just means the payment is quiet; the words on screen still say it.
 *
 * When a tone plays is decided in utils/paymentSounds.ts (the switch, the tray mute, bursts,
 * system notifications).
 */
import sendUrl from './payment-send.wav'
import receiveUrl from './payment-receive.wav'
import { notificationsMuted } from '../utils/notificationSettings'
import { readPaymentSoundsEnabled, shouldPlayPaymentSound, type PaymentSound } from '../utils/paymentSounds'

/** Moderate: a receipt, not an alarm. */
const VOLUME = 0.6
const URLS: Record<PaymentSound, string> = { send: sendUrl, receive: receiveUrl }
const players: Partial<Record<PaymentSound, HTMLAudioElement>> = {}
const lastPlayed: Record<PaymentSound, number> = { send: 0, receive: 0 }

/** Plays `sound` if the preference, the mute and the burst rule allow it. `systemNotice`: a system notification sounds for it instead. */
export function playPaymentSound(sound: PaymentSound, { systemNotice = false }: { systemNotice?: boolean } = {}): void {
  try {
    const now = Date.now()
    if (!shouldPlayPaymentSound({ sound, enabled: readPaymentSoundsEnabled(), muted: notificationsMuted(), systemNotice, now, lastPlayedAt: lastPlayed[sound] })) return
    if (typeof Audio !== 'function') return
    lastPlayed[sound] = now
    let player = players[sound]
    if (!player) {
      player = new Audio(URLS[sound])
      player.preload = 'auto'
      player.volume = VOLUME
      players[sound] = player
    }
    player.currentTime = 0
    void player.play()?.catch?.(() => { /* no audio device, or autoplay refused: stay quiet */ })
  } catch {
    /* never let a tone break a payment */
  }
}
