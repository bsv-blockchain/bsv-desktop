/**
 * Requests from a blocked app are denied before any prompt, and "Until I lock" approvals are
 * answered without one (src/lib/components/permissions/requestGate.ts, wired into
 * PermissionQueueManager's callbacks). A blocked app's call is rejected, never left waiting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('@bsv/btms-permission-module-ui', () => ({ BtmsPermissionPrompt: () => null }))

import { PermissionQueueManager } from '../src/lib/services/PermissionQueueManager'
import { blockApp, setBlockedAppsScope } from '../src/lib/components/permissions/blockedApps'
import { gatePermissionRequest } from '../src/lib/components/permissions/requestGate'
import { clearSessionGrantsOnLock, createSessionGrants, sessionGrants, sessionKey } from '../src/lib/components/permissions/sessionGrants'

const ALICE = '02' + 'aa'.repeat(32)
const BOB = '03' + 'bb'.repeat(32)

const memory = () => {
  const data: Record<string, string> = {}
  return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v }, removeItem: (k: string) => { delete data[k] } }
}

let storage: ReturnType<typeof memory>
let scope = ALICE
beforeEach(() => {
  storage = memory()
  scope = ALICE
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), dispatchEvent: vi.fn() })
  setBlockedAppsScope(() => scope)
  sessionGrants.clear()
})
afterEach(() => {
  setBlockedAppsScope(() => undefined)
  sessionGrants.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const protocolReq = (requestID: string, originator = 'evil.example') => ({
  type: 'protocol', requestID, originator, privileged: false, protocolID: [2, 'todo list'], counterparty: 'self',
})
const basketReq = (requestID: string, originator = 'evil.example', basket = 'todo') => ({ type: 'basket', requestID, originator, basket })

function makeQueue () {
  const queue = new PermissionQueueManager()
  queue.adminOriginator = 'admin.example.com'
  queue.permissionsConfig = {} as any
  const pm = {
    grantPermission: vi.fn(async () => {}),
    denyPermission: vi.fn(async () => {}),
    denyGroupedPermission: vi.fn(async () => {}),
    denyCounterpartyPermission: vi.fn(async () => {}),
  }
  queue.setPermissionsManager(pm)
  return { queue, pm }
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('gatePermissionRequest', () => {
  it('denies a blocked app, asks otherwise', () => {
    const sessions = createSessionGrants()
    const deps = { isBlocked: (o?: string) => o === 'evil.example', scope: () => ALICE, sessions }
    expect(gatePermissionRequest('spending', { requestID: 'r1', originator: 'evil.example' }, deps)).toBe('deny')
    expect(gatePermissionRequest('group', { requestID: 'r2', originator: 'evil.example' }, deps)).toBe('deny')
    expect(gatePermissionRequest('spending', { requestID: 'r3', originator: 'good.example' }, deps)).toBe('ask')
  })

  it('grants silently what was approved "Until I lock", for the same request only', () => {
    const sessions = createSessionGrants()
    const deps = { isBlocked: () => false, scope: () => ALICE, sessions }
    expect(gatePermissionRequest('protocol', protocolReq('p1', 'good.example'), deps)).toBe('ask')
    expect(sessions.remember('p1')).toBe(true)
    expect(gatePermissionRequest('protocol', protocolReq('p2', 'good.example'), deps)).toBe('grant-session')
    expect(gatePermissionRequest('protocol', { ...protocolReq('p3', 'good.example'), protocolID: [2, 'other'] }, deps)).toBe('ask')
    expect(gatePermissionRequest('protocol', protocolReq('p4', 'other.example'), deps)).toBe('ask')
    expect(gatePermissionRequest('protocol', { ...protocolReq('p5', 'good.example'), privileged: true }, deps)).toBe('ask')
    // Another profile never inherits it.
    expect(gatePermissionRequest('protocol', protocolReq('p6', 'good.example'), { ...deps, scope: () => BOB })).toBe('ask')
  })
})

describe('session keys', () => {
  it('follow the toolbox\'s own grant matching', () => {
    expect(sessionKey('protocol', protocolReq('x', 'https://a.example:3000') as any, ALICE))
      .toBe(sessionKey('protocol', protocolReq('y', 'a.example') as any, ALICE))
    // Level 1 protocols are not tied to a counterparty.
    const l1 = (counterparty: string) => sessionKey('protocol', { originator: 'a.example', protocolID: [1, 'p'], counterparty }, ALICE)
    expect(l1('self')).toBe(l1('02ff'))
    expect(sessionKey('certificate', { originator: 'a.example', certificate: { certType: 'T', verifier: 'V', fields: ['b', 'a'] } }, ALICE))
      .toBe(sessionKey('certificate', { originator: 'a.example', certificate: { certType: 'T', verifier: 'V', fields: ['a', 'b'] } }, ALICE))
    expect(sessionKey('basket', { originator: 'a.example' }, ALICE)).toBeNull()
    expect(sessionKey('basket', { originator: 'a.example', basket: 'b' }, '')).toBeNull()
  })

  it('are forgotten when the wallet locks', () => {
    const sessions = createSessionGrants()
    const listeners = new Map<string, () => void>()
    const target = { addEventListener: (n: string, f: any) => listeners.set(n, f), removeEventListener: (n: string) => listeners.delete(n) }
    const off = clearSessionGrantsOnLock(target as any, sessions)
    expect([...listeners.keys()]).toEqual(['lock-wallet', 'vault-locked'])
    sessions.note('r', 'k')
    sessions.remember('r')
    expect(sessions.has('k')).toBe(true)
    listeners.get('lock-wallet')!()
    expect(sessions.has('k')).toBe(false)
    off()
    expect(listeners.size).toBe(0)
  })
})

describe('PermissionQueueManager and blocked apps', () => {
  it('denies every kind of request from a blocked app with its requestID, and shows no prompt', async () => {
    blockApp(storage, ALICE, 'evil.example')
    const { queue, pm } = makeQueue()
    queue.basketAccessCallback(basketReq('b1') as any)
    queue.certificateAccessCallback({ type: 'certificate', requestID: 'c1', originator: 'evil.example', certificate: { certType: 'T', fields: {}, verifier: 'V' } } as any)
    await queue.protocolPermissionCallback(protocolReq('p1') as any)
    await queue.spendingAuthorizationCallback({ type: 'spending', requestID: 's1', originator: 'evil.example', spending: { satoshis: 5 } } as any)
    await queue.groupPermissionCallback({ requestID: 'g1', originator: 'evil.example', permissions: { protocolPermissions: [] } as any })
    await queue.counterpartyPermissionCallback({ requestID: 'k1', originator: 'evil.example', counterparty: '02ab', permissions: { protocols: [] } } as any)
    await flush()
    expect(pm.denyPermission.mock.calls.map(c => c[0]).sort()).toEqual(['b1', 'c1', 'g1', 'k1', 'p1', 's1'])
    const snap = queue.getSnapshot()
    expect([snap.basketRequests, snap.certificateRequests, snap.protocolRequests, snap.spendingRequests, snap.groupPermissionRequests, snap.counterpartyPermissionRequests].flat()).toEqual([])
    expect(snap.groupPhase).toBe('idle')
  })

  it('still queues requests from other apps, and from the same app on another profile', async () => {
    blockApp(storage, ALICE, 'evil.example')
    const { queue, pm } = makeQueue()
    queue.basketAccessCallback(basketReq('b1', 'good.example') as any)
    scope = BOB
    queue.basketAccessCallback(basketReq('b2', 'evil.example') as any)
    await flush()
    expect(pm.denyPermission).not.toHaveBeenCalled()
    expect(queue.getSnapshot().basketRequests.map(r => r.requestID)).toEqual(['b1', 'b2'])
  })

  it('answers an "Until I lock" request again with an ephemeral grant, without a prompt', async () => {
    const { queue, pm } = makeQueue()
    queue.basketAccessCallback(basketReq('b1', 'good.example') as any)
    expect(queue.getSnapshot().basketRequests).toHaveLength(1)
    sessionGrants.remember('b1')
    queue.advanceBasketQueue('b1')
    queue.basketAccessCallback(basketReq('b2', 'good.example') as any)
    await flush()
    expect(pm.grantPermission).toHaveBeenCalledWith({ requestID: 'b2', ephemeral: true })
    expect(queue.getSnapshot().basketRequests).toEqual([])
    // A different basket still asks.
    queue.basketAccessCallback(basketReq('b3', 'good.example', 'other') as any)
    expect(queue.getSnapshot().basketRequests.map(r => r.requestID)).toEqual(['b3'])
  })

  it('"Don\'t allow and block" denies everything the app has waiting, held-back requests too', async () => {
    const { queue, pm } = makeQueue()
    queue.basketAccessCallback(basketReq('b1') as any)
    queue.basketAccessCallback(basketReq('b2', 'good.example') as any)
    await queue.protocolPermissionCallback(protocolReq('p1', 'https://evil.example:8080') as any)
    ;(queue as any)._deferred.spending.push({ requestID: 's1', originator: 'evil.example' })
    await queue.denyAllFromOrigin('evil.example')
    expect(pm.denyPermission.mock.calls.map(c => c[0]).sort()).toEqual(['b1', 'p1', 's1'])
    const snap = queue.getSnapshot()
    expect(snap.basketRequests.map(r => r.requestID)).toEqual(['b2'])
    expect(snap.protocolRequests).toEqual([])
    expect((queue as any)._deferred.spending).toEqual([])
  })
})

describe('with the real WalletPermissionsManager', () => {
  it('a blocked app\'s call is rejected as denied, not left waiting', async () => {
    blockApp(storage, ALICE, 'evil.example')
    const queue = new PermissionQueueManager()
    queue.adminOriginator = 'admin.example.com'
    queue.permissionsConfig = { seekBasketInsertionPermissions: true, seekGroupedPermission: false } as any
    const wallet: any = {
      listOutputs: vi.fn(async () => ({ totalOutputs: 0, outputs: [] })),
      listActions: vi.fn(async () => ({ totalActions: 0, actions: [] })),
    }
    const pm = queue.createPermissionsManager(wallet)
    queue.setPermissionsManager(pm)
    const result = await Promise.race([
      (pm as any).ensureBasketAccess({ originator: 'evil.example', basket: 'todo', reason: 'x', usageType: 'insertion' })
        .then(() => 'granted', (e: any) => e?.code ?? String(e)),
      new Promise(resolve => setTimeout(() => resolve('hung'), 2000)),
    ])
    expect(result).toBe('ERR_PERMISSION_DENIED')
    expect(queue.getSnapshot().basketRequests).toEqual([])
  })
})
