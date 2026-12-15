/**
 * A lasting approval ("For 30 days", "Always") whose permission token couldn't be saved (an empty
 * wallet can't pay the 1 sat for it) is remembered on this computer instead (deviceGrants.ts):
 * the same request from the same app is then answered without a prompt, until it expires; blocking
 * or disconnecting the app forgets it; nothing else matches it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetDeviceGrantsFor, hasDeviceGrant, rememberOnDevice, DEVICE_GRANTS_KEY } from '../src/lib/components/permissions/deviceGrants'
import { gatePermissionRequest } from '../src/lib/components/permissions/requestGate'
import { createSessionGrants, sessionKey } from '../src/lib/components/permissions/sessionGrants'

const toasts: Array<[string, string]> = []
vi.mock('../src/lib/utils/toast', () => ({ toast: { info: (m: string) => toasts.push(['info', m]), warning: (m: string) => toasts.push(['warning', m]) } }))
vi.mock('i18next', () => ({ default: { t: (k: string) => k } }))

function memoryStore () {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) }, clear: () => m.clear(), key: () => null, get length () { return m.size }, m }
}

const SCOPE = '02' + 'aa'.repeat(32)
const request = { requestID: 'r1', originator: 'https://peck.shop', protocolID: [2, 'chat messages'] as [number, string], counterparty: '03' + 'bb'.repeat(32) }

describe('approvals kept on this computer', () => {
  it('match the same request until they expire, and nothing else', () => {
    const store = memoryStore()
    const key = sessionKey('protocol', request, SCOPE)!
    const now = 1_000_000_000_000
    expect(rememberOnDevice(key, Math.floor(now / 1000) + 60, store, now)).toBe(true)
    expect(hasDeviceGrant(key, store, now)).toBe(true)
    expect(hasDeviceGrant(key, store, now + 61_000)).toBe(false)
    expect(hasDeviceGrant(sessionKey('protocol', { ...request, protocolID: [2, 'other'] }, SCOPE), store, now)).toBe(false)
    expect(hasDeviceGrant(sessionKey('protocol', request, '03' + 'cc'.repeat(32)), store, now)).toBe(false) // another profile
    rememberOnDevice(key, 0, store, now) // "Always"
    expect(hasDeviceGrant(key, store, now + 10 * 365 * 86_400_000)).toBe(true)
  })

  it('answer the request without a prompt, but a blocked app is still denied', () => {
    const store = memoryStore()
    const key = sessionKey('protocol', request, SCOPE)!
    rememberOnDevice(key, 0, store)
    const deps = { isBlocked: () => false, scope: () => SCOPE, sessions: createSessionGrants(), onDevice: (k: string) => hasDeviceGrant(k, store) }
    expect(gatePermissionRequest('protocol', request, deps)).toBe('grant-session')
    expect(gatePermissionRequest('protocol', { ...request, protocolID: [2, 'other'] }, deps)).toBe('ask')
    expect(gatePermissionRequest('protocol', request, { ...deps, isBlocked: () => true })).toBe('deny')
  })

  it('are forgotten for an app that is blocked or disconnected', () => {
    const store = memoryStore()
    rememberOnDevice(sessionKey('protocol', request, SCOPE), 0, store)
    rememberOnDevice(sessionKey('basket', { originator: 'https://peck.shop', basket: 'tokens' }, SCOPE), 0, store)
    rememberOnDevice(sessionKey('basket', { originator: 'https://other.app', basket: 'tokens' }, SCOPE), 0, store)
    expect(forgetDeviceGrantsFor('peck.shop', undefined, store)).toBe(2)
    expect(hasDeviceGrant(sessionKey('basket', { originator: 'https://other.app', basket: 'tokens' }, SCOPE), store)).toBe(true)
    expect(Object.keys(JSON.parse(store.getItem(DEVICE_GRANTS_KEY)!))).toHaveLength(1)
  })
})

describe('when the token for a lasting approval can\'t be saved', () => {
  beforeEach(() => { toasts.length = 0; (globalThis as any).localStorage = memoryStore() })

  it('it is kept on this computer and the person is told so', async () => {
    const { sessionGrants } = await import('../src/lib/components/permissions/sessionGrants')
    const { catchPermissionSave } = await import('../src/lib/components/permissions/saveErrors')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const key = sessionKey('protocol', request, SCOPE)!
    sessionGrants.note('r1', key)
    sessionGrants.holdLasting('r1', 0)
    await catchPermissionSave(Promise.reject(new Error('Insufficient funds')), 'protocol grant', 'r1')
    expect(hasDeviceGrant(key)).toBe(true)
    expect(toasts).toEqual([['info', 'perm_saved_on_device']])
  })

  it('a token that saved keeps nothing here; a failure with nothing held warns as before', async () => {
    const { sessionGrants } = await import('../src/lib/components/permissions/sessionGrants')
    const { catchPermissionSave } = await import('../src/lib/components/permissions/saveErrors')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const key = sessionKey('protocol', { ...request, requestID: 'r2' }, SCOPE)!
    sessionGrants.note('r2', key)
    sessionGrants.holdLasting('r2', 0)
    await catchPermissionSave(Promise.resolve('ok'), 'protocol grant', 'r2')
    expect(hasDeviceGrant(key)).toBe(false)
    await catchPermissionSave(Promise.reject(new Error('x')), 'protocol deny')
    expect(toasts).toEqual([['warning', 'perm_save_failed']])
  })
})

describe('revoking from the Permissions page', () => {
  it('forgets the approvals that page cannot list: kept on this computer and the toolbox session', async () => {
    const store = memoryStore()
    vi.stubGlobal('localStorage', store)
    try {
      const { forgetRememberedApprovals } = await import('../src/lib/pages/Dashboard/Apps/disconnectApps')
      const key = sessionKey('protocol', request, SCOPE)!
      rememberOnDevice(key, 0, store)
      expect(hasDeviceGrant(key, store)).toBe(true)
      const manager = { revokeSessionPermissions: vi.fn() }
      forgetRememberedApprovals(manager, 'peck.shop')
      expect(hasDeviceGrant(key, store)).toBe(false)
      expect(manager.revokeSessionPermissions).toHaveBeenCalledWith('peck.shop')
      // and never throws without a manager
      expect(() => forgetRememberedApprovals(null, 'peck.shop')).not.toThrow()
    } finally { vi.unstubAllGlobals() }
  })
})
