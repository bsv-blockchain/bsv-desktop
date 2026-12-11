import { describe, expect, it } from 'vitest'

import { biometricPlatform, passwordStrength, rateLimitSeconds } from '../src/lib/utils/lockScreen'

describe('passwordStrength', () => {
  it('calls anything under 8 characters weak', () => {
    expect(passwordStrength('')).toBe('weak')
    expect(passwordStrength('Xk9#mP2')).toBe('weak')
  })

  it('penalises common words, runs and repeats', () => {
    expect(passwordStrength('password')).toBe('weak')
    expect(passwordStrength('Password1!')).toBe('weak')
    expect(passwordStrength('abcdefgh')).toBe('weak')
    expect(passwordStrength('12345678')).toBe('weak')
    expect(passwordStrength('qwertyuiop')).toBe('weak')
    expect(passwordStrength('aaaaaaaaaaaa')).toBe('weak')
  })

  it('rates a short mixed password fair', () => {
    expect(passwordStrength('Xk9#mP2$vL')).toBe('fair')
    expect(passwordStrength('Tr0ub4dor&3')).toBe('fair')
  })

  it('rates a long phrase fair, a longer one strong', () => {
    expect(passwordStrength('mountainriverstone')).toBe('fair')
    expect(passwordStrength('correct horse battery staple')).toBe('strong')
  })

  it('rates a long, varied password strong', () => {
    expect(passwordStrength('Tr0ub4dor&3xyz!q')).toBe('strong')
  })

  it('never gets weaker by adding varied characters to a fair one', () => {
    const order = { weak: 0, fair: 1, strong: 2 }
    expect(order[passwordStrength('Xk9#mP2$vLw7')]).toBeGreaterThanOrEqual(order[passwordStrength('Xk9#mP2$vL')])
  })
})

describe('biometricPlatform', () => {
  it('names Touch ID on macOS and Windows Hello on Windows', () => {
    expect(biometricPlatform('MacIntel')).toBe('mac')
    expect(biometricPlatform('macOS')).toBe('mac')
    expect(biometricPlatform('Win32')).toBe('windows')
    expect(biometricPlatform('Windows')).toBe('windows')
    expect(biometricPlatform('Linux x86_64')).toBe('other')
  })
})

describe('rateLimitSeconds', () => {
  it("reads the wait from the vault's message", () => {
    expect(rateLimitSeconds('Too many attempts. Try again in 16 seconds.')).toBe(16)
    expect(rateLimitSeconds('Too many attempts. Try again in 1 seconds.')).toBe(1)
  })

  it('ignores other errors', () => {
    expect(rateLimitSeconds('Incorrect device password. Try again.')).toBeNull()
    expect(rateLimitSeconds(null)).toBeNull()
  })
})

import { askProfilesAfterUnlock, readLockScreenHasProfiles, rememberLockScreenHasProfiles, takeProfilesAfterUnlock } from '../src/lib/components/shell/autoLock'

describe('lock screen: open a different profile', () => {
  const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } } }
  it('remembers only whether there is more than one profile', () => {
    const store = memory()
    rememberLockScreenHasProfiles(true, store)
    expect(readLockScreenHasProfiles(store)).toBe(true)
    rememberLockScreenHasProfiles(false, store)
    expect(readLockScreenHasProfiles(store)).toBe(false)
  })
  it('asks for the Profiles sheet once, after unlocking', () => {
    const store = memory()
    askProfilesAfterUnlock(true, store)
    expect(takeProfilesAfterUnlock(store)).toBe(true)
    expect(takeProfilesAfterUnlock(store)).toBe(false)
  })
})
