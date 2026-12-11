/**
 * The request log is written from PermissionQueueManager: a request is noted when its callback
 * runs and logged once it is answered through the permissions manager, or at once when the gate
 * answers it (blocked app, "Until I lock" repeat).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'

vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('@bsv/btms-permission-module-ui', () => ({ BtmsPermissionPrompt: () => null }))

import { PermissionQueueManager } from '../src/lib/services/PermissionQueueManager'
import { blockApp, setBlockedAppsScope } from '../src/lib/components/permissions/blockedApps'
import { sessionGrants } from '../src/lib/components/permissions/sessionGrants'
import { listRequestLog } from '../src/lib/components/permissions/requestLog'
import { setRequestLogScope } from '../src/lib/components/permissions/requestLogStore'

const ALICE = '02' + 'aa'.repeat(32)
const SCOPE = { identityKey: ALICE, chain: 'main' }

const memory = () => {
  const data: Record<string, string> = {}
  return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v }, removeItem: (k: string) => { delete data[k] } }
}
let storage: ReturnType<typeof memory>

beforeEach(() => {
  storage = memory()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), dispatchEvent: vi.fn() })
  setBlockedAppsScope(() => ALICE)
  sessionGrants.clear()
  for (const name of ['grantPermission', 'denyPermission', 'grantGroupedPermission', 'denyGroupedPermission', 'dismissGroupedPermission', 'grantCounterpartyPermission', 'denyCounterpartyPermission'] as const) {
    vi.spyOn(WalletPermissionsManager.prototype as any, name).mockResolvedValue(undefined)
  }
})
afterEach(() => {
  setBlockedAppsScope(() => undefined)
  setRequestLogScope(null)
  sessionGrants.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function build () {
  const queue = new PermissionQueueManager()
  queue.adminOriginator = 'admin.example.com'
  queue.permissionsConfig = {} as any
  const pm = queue.createPermissionsManager({} as any, { identityKey: ALICE, chain: 'main' } as any) as any
  queue.setPermissionsManager(pm)
  return { queue, pm }
}
const log = () => listRequestLog(storage, SCOPE)
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('request log wiring', () => {
  it('logs a payment approved once, and a denied basket request, once each', async () => {
    const { queue, pm } = build()
    await queue.spendingAuthorizationCallback({ requestID: 's1', originator: 'shop.example', reason: 'Hat', spending: { satoshis: 500 } } as any)
    queue.basketAccessCallback({ requestID: 'b1', originator: 'shop.example', basket: 'todo' } as any)
    expect(log()).toEqual([])

    await pm.grantPermission({ requestID: 's1', ephemeral: true })
    await pm.denyPermission('b1')
    await pm.denyPermission('b1') // a second answer is not logged again
    expect(log().map(e => [e.kind, e.outcome])).toEqual(expect.arrayContaining([['spend', 'approved'], ['basket', 'denied']]))
    expect(log()).toHaveLength(2)
    expect(log().find(e => e.kind === 'spend')).toMatchObject({ sats: 500, description: 'Hat', origin: 'shop.example' })
  })

  it('logs remembered approvals with their duration, and "Until I lock" as session', async () => {
    const { queue, pm } = build()
    await queue.protocolPermissionCallback({ requestID: 'p1', originator: 'app.example', protocolID: [2, 'todo list'], counterparty: 'self' } as any)
    await queue.protocolPermissionCallback({ requestID: 'p2', originator: 'app.example', protocolID: [2, 'notes'], counterparty: 'self' } as any)
    await pm.grantPermission({ requestID: 'p1', expiry: Math.floor(Date.now() / 1000) + 100 })
    sessionGrants.remember('p2') // what the prompt's "Until I lock" does before granting
    await pm.grantPermission({ requestID: 'p2', ephemeral: true })
    const byDetail = Object.fromEntries(log().map(e => [e.detail, e]))
    expect(byDetail['todo list']).toMatchObject({ outcome: 'remembered', duration: 'days30' })
    expect(byDetail.notes).toMatchObject({ outcome: 'session' })

    // The same request again is granted by the gate, without a prompt.
    await queue.protocolPermissionCallback({ requestID: 'p3', originator: 'app.example', protocolID: [2, 'notes'], counterparty: 'self' } as any)
    expect(log()[0]).toMatchObject({ detail: 'notes', outcome: 'auto' })
  })

  it('logs a blocked app\'s request as blocked, and "Deny and block" for what was waiting', async () => {
    const { queue } = build()
    queue.basketAccessCallback({ requestID: 'w1', originator: 'evil.example', basket: 'x' } as any)
    await queue.denyAllFromOrigin('evil.example')
    blockApp(storage, ALICE, 'evil.example')
    queue.basketAccessCallback({ requestID: 'w2', originator: 'evil.example', basket: 'x' } as any)
    await flush()
    expect(log().map(e => e.outcome)).toEqual(['blocked', 'blocked'])
  })

  it('reads a counterparty prompt that grants nothing as denied, and skips cooldown dismissals', async () => {
    const { queue, pm } = build()
    await queue.counterpartyPermissionCallback({ requestID: 'c1', originator: 'app.example', counterparty: '03' + 'cc'.repeat(32), permissions: { protocols: [] } } as any)
    await pm.grantCounterpartyPermission({ requestID: 'c1', granted: { protocols: [] }, expiry: 0 })
    expect(log()).toHaveLength(1)
    expect(log()[0]).toMatchObject({ kind: 'counterparty', outcome: 'denied' })

    queue.startPactCooldownForCounterparty('app.example', '03' + 'cc'.repeat(32))
    await queue.counterpartyPermissionCallback({ requestID: 'c2', originator: 'app.example', counterparty: '03' + 'cc'.repeat(32), permissions: { protocols: [] } } as any)
    expect(log()).toHaveLength(1)
  })

  it('logs nothing for an answer to a request the manager does not know', async () => {
    const { pm } = build()
    ;(WalletPermissionsManager.prototype as any).grantPermission.mockRejectedValueOnce(new Error('Request ID not found.'))
    await expect(pm.grantPermission({ requestID: 'nope' })).rejects.toThrow()
    expect(log()).toEqual([])
  })
})
