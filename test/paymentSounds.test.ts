import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  PAYMENT_SOUNDS_KEY, RECEIVE_TONE_GAP_MS, readPaymentSoundsEnabled, shouldPlayPaymentSound, writePaymentSoundsEnabled,
} from '../src/lib/utils/paymentSounds'

const memory = (initial: Record<string, string> = {}) => {
  const data = { ...initial }
  return { getItem: (key: string) => (key in data ? data[key] : null), setItem: (key: string, value: string) => { data[key] = value }, data }
}
const read = (file: string) => fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf8')

describe('Payment sounds preference', () => {
  it('is on by default and only a stored off turns it off', () => {
    expect(readPaymentSoundsEnabled(memory())).toBe(true)
    expect(readPaymentSoundsEnabled(memory({ [PAYMENT_SOUNDS_KEY]: 'on' }))).toBe(true)
    expect(readPaymentSoundsEnabled(memory({ [PAYMENT_SOUNDS_KEY]: 'off' }))).toBe(false)
    expect(readPaymentSoundsEnabled(null)).toBe(true)
    expect(readPaymentSoundsEnabled({ getItem: () => { throw new Error('blocked') }, setItem: () => {} })).toBe(true)
  })

  it('saves the choice', () => {
    const store = memory()
    writePaymentSoundsEnabled(false, store)
    expect(store.data[PAYMENT_SOUNDS_KEY]).toBe('off')
    expect(readPaymentSoundsEnabled(store)).toBe(false)
    writePaymentSoundsEnabled(true, store)
    expect(readPaymentSoundsEnabled(store)).toBe(true)
  })
})

describe('when a payment tone plays', () => {
  const now = 1_000_000
  const base = { enabled: true, muted: false, now }

  it('plays the send tone for every payment made', () => {
    expect(shouldPlayPaymentSound({ ...base, sound: 'send' })).toBe(true)
    expect(shouldPlayPaymentSound({ ...base, sound: 'send', lastPlayedAt: now - 10 })).toBe(true)
    // a system notification only matters for arrivals
    expect(shouldPlayPaymentSound({ ...base, sound: 'send', systemNotice: true })).toBe(true)
  })

  it('stays quiet with Payment sounds off or notifications muted', () => {
    for (const sound of ['send', 'receive'] as const) {
      expect(shouldPlayPaymentSound({ ...base, sound, enabled: false })).toBe(false)
      expect(shouldPlayPaymentSound({ ...base, sound, muted: true })).toBe(false)
    }
  })

  it('plays the receive tone once for a burst of arrivals', () => {
    expect(shouldPlayPaymentSound({ ...base, sound: 'receive' })).toBe(true)
    expect(shouldPlayPaymentSound({ ...base, sound: 'receive', lastPlayedAt: now - 500 })).toBe(false)
    expect(shouldPlayPaymentSound({ ...base, sound: 'receive', lastPlayedAt: now - RECEIVE_TONE_GAP_MS })).toBe(true)
    // a clock that went backwards doesn't silence it for good
    expect(shouldPlayPaymentSound({ ...base, sound: 'receive', lastPlayedAt: now + 60_000 })).toBe(true)
  })

  it('leaves an arrival in the background to the system notification', () => {
    expect(shouldPlayPaymentSound({ ...base, sound: 'receive', systemNotice: true })).toBe(false)
  })
})

describe('where the tones are wired', () => {
  it('ships the mobile tones as Vite assets (copied into dist/assets, packaged with dist/**)', () => {
    const player = read('sounds/playPaymentSound.ts')
    expect(player).toMatch(/import sendUrl from '\.\/payment-send\.wav'/)
    expect(player).toMatch(/import receiveUrl from '\.\/payment-receive\.wav'/)
    for (const file of ['payment-send.wav', 'payment-receive.wav']) expect(fs.statSync(path.join(__dirname, '../src/lib/sounds', file)).size).toBeGreaterThan(1000)
  })

  it('plays the send tone on the Sent step and the receive tone with the arrival toast', () => {
    expect(read('pages/Dashboard/Payments/steps/PaySent.tsx')).toMatch(/playPaymentSound\('send'\)/)
    expect(read('components/PaymentToasts.tsx')).toMatch(/playPaymentSound\('receive', \{ systemNotice: shouldNotify\(/)
  })

  it('has a Payment sounds switch in Settings, findable by search', () => {
    const settings = read('pages/Dashboard/Settings/index.tsx')
    expect(settings).toMatch(/id: 'payment-sounds', title: t\('settings_payment_sounds_title'\)[^\n]*text: \['payment sounds sound audio/)
  })
})
