/**
 * How long an approval lasts (src/lib/components/permissions/promptDuration.ts): each choice's
 * grant arguments, the choices each prompt kind offers, and the remembered last choice.
 */
import { describe, expect, it } from 'vitest'
import {
  DAYS_30_SECONDS, DEFAULT_DURATION, durationKey, durationsFor, expiryFor, grantArgs, groupGrantArgs, readDuration, SESSION_GRANT_MS, writeDuration,
} from '../src/lib/components/permissions/promptDuration'

const memory = (seed: Record<string, string> = {}) => {
  const data = { ...seed }
  return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v } }
}
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0)

describe('grant arguments', () => {
  it('"Always" is exactly the grant Allow made before (no expiry, not ephemeral)', () => {
    expect(DEFAULT_DURATION).toBe('always')
    expect(grantArgs('always', NOW)).toEqual({})
    expect(expiryFor('always', NOW)).toBe(0)
  })
  it('"Just this time" and "Until I lock" grant ephemerally, storing nothing', () => {
    expect(grantArgs('once', NOW)).toEqual({ ephemeral: true })
    expect(grantArgs('session', NOW)).toEqual({ ephemeral: true })
  })
  it('"For 30 days" stores a grant expiring in 30 days, in unix seconds', () => {
    expect(grantArgs('days30', NOW)).toEqual({ expiry: Math.floor(NOW / 1000) + DAYS_30_SECONDS })
    expect(expiryFor('days30', NOW + 999)).toBe(Math.floor(NOW / 1000) + 30 * 86400)
  })
})

describe('choices per prompt kind', () => {
  it('protocol, basket and certificate prompts offer all four', () => {
    for (const kind of ['protocol', 'basket', 'certificate'] as const) {
      expect(durationsFor(kind)).toEqual(['once', 'session', 'days30', 'always'])
    }
  })
  it('counterparty prompts have no one-time grant, so only 30 days and Always', () => {
    expect(durationsFor('counterparty')).toEqual(['days30', 'always'])
  })

  it('grouped prompts offer Until I lock (a toolbox session), except with a spending limit', () => {
    expect(durationsFor('group')).toEqual(['session', 'days30', 'always'])
    expect(durationsFor('group', true)).toEqual(['days30', 'always'])
    expect(groupGrantArgs('session')).toEqual({ sessionDurationMs: SESSION_GRANT_MS })
    expect(SESSION_GRANT_MS).toBe(30 * 60 * 1000)
    expect(groupGrantArgs('always')).toEqual({ expiry: 0 })
    expect(groupGrantArgs('days30', 1_000_000)).toEqual({ expiry: 1000 + 30 * 24 * 60 * 60 })
  })
})

describe('the remembered choice', () => {
  it('grouped prompts always start on Until I lock and remember nothing', () => {
    const store = memory({ [durationKey('group')]: 'always' })
    expect(readDuration(store, 'group')).toBe('session')
    writeDuration(store, 'group', 'days30')
    expect(store.data[durationKey('group')]).toBe('always')
  })

  it('defaults to Always and remembers the last choice per kind', () => {
    const store = memory()
    expect(readDuration(store, 'protocol')).toBe('always')
    writeDuration(store, 'protocol', 'once')
    writeDuration(store, 'basket', 'days30')
    expect(store.data).toEqual({ [durationKey('protocol')]: 'once', [durationKey('basket')]: 'days30' })
    expect(durationKey('protocol')).toBe('prompts-duration-v1:protocol')
    expect(readDuration(store, 'protocol')).toBe('once')
    expect(readDuration(store, 'basket')).toBe('days30')
    expect(readDuration(store, 'certificate')).toBe('always')
  })
  it('ignores a choice the kind does not offer, and unknown or unreadable values', () => {
    const store = memory({ [durationKey('counterparty')]: 'once', [durationKey('protocol')]: 'forever' })
    expect(readDuration(store, 'counterparty')).toBe('always')
    expect(readDuration(store, 'protocol')).toBe('always')
    writeDuration(store, 'counterparty', 'session')
    expect(store.data[durationKey('counterparty')]).toBe('once')
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } }
    expect(readDuration(broken, 'basket')).toBe('always')
    expect(() => writeDuration(broken, 'basket', 'once')).not.toThrow()
    expect(readDuration(null, 'basket')).toBe('always')
  })
})
