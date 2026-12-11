/**
 * "All from this site" (src/lib/components/permissions/siteTrust.ts, requestGate.ts): the site's
 * other requests are answered for the chosen time, per profile; never payments or protected keys,
 * never a blocked site; "This session" ends at lock; 30 days runs out.
 */
import { describe, expect, test } from 'vitest'
import { createSiteTrust, trustGrantArgs } from '../src/lib/components/permissions/siteTrust'
import { gatePermissionRequest, trustCovers } from '../src/lib/components/permissions/requestGate'

function memory () {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
}

describe('siteTrust', () => {
  test('per profile and host; "once" is never remembered', () => {
    const storage = memory()
    const trust = createSiteTrust(() => storage, () => 1000)
    expect(trust.set('p1', 'https://app.example', 'once')).toBe(null)
    trust.set('p1', 'https://app.example', 'always')
    expect(trust.get('p1', 'https://app.example/path')).toEqual({ duration: 'always', until: 0 })
    expect(trust.get('p2', 'https://app.example')).toBe(null)
    expect(trust.get('p1', 'https://other.example')).toBe(null)
  })

  test('"This session" is memory only and ends at lock', () => {
    const storage = memory()
    const trust = createSiteTrust(() => storage, () => 1000)
    trust.set('p1', 'https://app.example', 'session')
    expect(trust.get('p1', 'https://app.example')?.duration).toBe('session')
    expect(storage.getItem('site-trust-v1')).toBe(null)
    trust.clearSession()
    expect(trust.get('p1', 'https://app.example')).toBe(null)
  })

  test('30 days is saved and runs out', () => {
    const storage = memory()
    let now = 1_000_000
    const trust = createSiteTrust(() => storage, () => now)
    const entry = trust.set('p1', 'https://app.example', 'days30')!
    expect(entry.until).toBe(1_000_000 + 30 * 24 * 3600 * 1000)
    expect(trustGrantArgs(entry)).toEqual({ expiry: Math.floor(entry.until / 1000) })
    expect(createSiteTrust(() => storage, () => now).get('p1', 'https://app.example')?.duration).toBe('days30')
    now = entry.until + 1
    expect(trust.get('p1', 'https://app.example')).toBe(null)
  })

  test('grant arguments match the prompt\'s own', () => {
    expect(trustGrantArgs({ duration: 'session', until: 0 })).toEqual({ ephemeral: true })
    expect(trustGrantArgs({ duration: 'always', until: 0 })).toEqual({})
  })
})

describe('the gate', () => {
  const sessions = { has: () => false, note: () => {}, hasAll: () => false } as any
  const deps = (trusted: boolean, blocked = false) => ({ isBlocked: () => blocked, scope: () => 'p1', sessions, trust: () => (trusted ? { duration: 'always' as const, until: 0 } : null) })

  test('a trusted site\'s key, data and certificate requests are granted', () => {
    expect(gatePermissionRequest('protocol', { requestID: '1', originator: 'https://a.example', protocolID: [1, 'x'] }, deps(true))).toBe('grant-trusted')
    expect(gatePermissionRequest('basket', { requestID: '2', originator: 'https://a.example', basket: 'b' }, deps(true))).toBe('grant-trusted')
    expect(gatePermissionRequest('protocol', { requestID: '3', originator: 'https://a.example', protocolID: [1, 'x'] }, deps(false))).toBe('ask')
  })

  test('never payments, protected keys, grouped spending, or a blocked site', () => {
    expect(gatePermissionRequest('spending', { requestID: '1', originator: 'https://a.example' }, deps(true))).toBe('ask')
    expect(gatePermissionRequest('protocol', { requestID: '2', originator: 'https://a.example', protocolID: [1, 'x'], privileged: true }, deps(true))).toBe('ask')
    expect(trustCovers('group', { permissions: { spendingAuthorization: { amount: 1 } } })).toBe(false)
    expect(trustCovers('group', { permissions: { protocolPermissions: [{ privileged: true }] } })).toBe(false)
    expect(trustCovers('group', { permissions: { protocolPermissions: [{}], basketAccess: [] } })).toBe(true)
    expect(trustCovers('counterparty', {})).toBe(false)
    expect(trustCovers('protocol', { usageType: 'linkageRevelation' })).toBe(false)
    expect(trustCovers('protocol', { usageType: 'signing' })).toBe(true)
    expect(gatePermissionRequest('protocol', { requestID: '3', originator: 'https://a.example', protocolID: [1, 'x'] }, deps(true, true))).toBe('deny')
  })
})
