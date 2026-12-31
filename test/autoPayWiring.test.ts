/**
 * Auto-pay in PermissionQueueManager.spendingAuthorizationCallback: a small payment that passes
 * every check is granted as "Just this payment" (ephemeral) with no prompt and logged as
 * auto-paid; everything else is queued for the prompt as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'

vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('@bsv/btms-permission-module-ui', () => ({ BtmsPermissionPrompt: () => null }))

import { PermissionQueueManager } from '../src/lib/services/PermissionQueueManager'
import { blockApp, setBlockedAppsScope } from '../src/lib/components/permissions/blockedApps'
import { listRequestLog } from '../src/lib/components/permissions/requestLog'
import { setRequestLogScope } from '../src/lib/components/permissions/requestLogStore'
import { AUTO_PAID_EVENT, autoPaidLast24h, setAutoPayProfile, writeSiteLimitNow } from '../src/lib/services/autoPay/autoPayStore'
import { writePaymentAuth } from '../src/lib/services/paymentAuth/paymentAuth'
import { recordApproval } from '../src/lib/components/permissions/approvalHistory'
import { Utils } from '@bsv/sdk'

const ALICE = '02' + 'aa'.repeat(32)
const SCOPE = { identityKey: ALICE, chain: 'main' }

const memory = () => {
  const data: Record<string, string> = {}
  return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v }, removeItem: (k: string) => { delete data[k] } }
}
let storage: ReturnType<typeof memory>
let pausedListener: ((paused: boolean) => void) | null = null
let dispatched: Event[] = []
// Each test a minute after the last, so one test's 10-second cooldown (kept in memory) is over.
let clock = 1_700_000_000_000

// One window for the file: the store follows Pause apps from the first time it is set up.
vi.stubGlobal('CustomEvent', class { type: string; detail: unknown; constructor (type: string, init?: { detail?: unknown }) { this.type = type; this.detail = init?.detail } })
vi.stubGlobal('window', {
  setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(),
  dispatchEvent: (event: Event) => { dispatched.push(event); return true },
  electronAPI: { bridge: { getPaused: async () => false, onPausedChange: (cb: (p: boolean) => void) => { pausedListener = cb; return () => {} } } },
})

beforeEach(async () => {
  storage = memory()
  dispatched = []
  clock += 60_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  vi.stubGlobal('localStorage', storage)
  setBlockedAppsScope(() => ALICE)
  setAutoPayProfile(() => ({ identityKey: ALICE, id: [1, 2, 3] }))
  // The person approved a payment for shop.example before: auto-pay never answers a site's first.
  recordApproval(storage, Utils.toBase64([1, 2, 3]), 'shop.example', { spend: 1_000 }, clock - 120_000)
  await new Promise(resolve => setTimeout(resolve, 0))
  pausedListener?.(false)
  for (const name of ['grantPermission', 'denyPermission'] as const) {
    vi.spyOn(WalletPermissionsManager.prototype as any, name).mockResolvedValue(undefined)
  }
})
afterEach(() => {
  setBlockedAppsScope(() => undefined)
  setAutoPayProfile(() => null)
  setRequestLogScope(null)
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
const queued = (queue: PermissionQueueManager) => ((queue as any)._spendingRequests as Array<{ requestID: string }>).map(r => r.requestID)
const grants = () => vi.mocked((WalletPermissionsManager.prototype as any).grantPermission).mock.calls.map(([arg]: any[]) => arg)
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const pay = (requestID: string, satoshis: number, extra: Record<string, unknown> = {}) =>
  ({ requestID, originator: 'shop.example', reason: 'Song', spending: { satoshis, lineItems: [] }, ...extra }) as any

describe('auto-pay wiring', () => {
  it('pays a small payment with no prompt, as "Just this payment", and logs it as auto-paid', async () => {
    const { queue } = build()
    await queue.spendingAuthorizationCallback(pay('s1', 500))
    await flush()
    expect(queued(queue)).toEqual([])
    expect(grants()).toEqual([{ requestID: 's1', ephemeral: true, amount: 500 }])
    expect(listRequestLog(storage, SCOPE).map(e => [e.kind, e.outcome, e.sats])).toEqual([['spend', 'autopaid', 500]])
    expect(autoPaidLast24h(ALICE, 'https://shop.example')).toBe(500)
    expect(dispatched.some(e => e.type === AUTO_PAID_EVENT)).toBe(true)
  })

  it('asks for the next payment from the same app within 10 seconds', async () => {
    const { queue } = build()
    await queue.spendingAuthorizationCallback(pay('s1', 500))
    await queue.spendingAuthorizationCallback(pay('s2', 500))
    await flush()
    expect(queued(queue)).toEqual(['s2'])
  })

  it.each(['Create a spending limit', 'Increase spending limit'])('asks before paying an itemized "%s"', async reason => {
    const { queue } = build()
    const lineItems = [{ type: 'output', satoshis: 495 }, { type: 'fee', satoshis: 5 }]
    await queue.spendingAuthorizationCallback(pay('p1', 500, { reason, spending: { satoshis: 500, lineItems } }))
    await flush()
    expect(queued(queue)).toEqual(['p1'])
    expect(grants()).toEqual([])
  })

  it('never answers a monthly limit request, or a renewal', async () => {
    const { queue } = build()
    await queue.spendingAuthorizationCallback(pay('l1', 500, { reason: 'Increase spending limit' }))
    await queue.spendingAuthorizationCallback(pay('r1', 500, { renewal: true }))
    await flush()
    expect(queued(queue)).toEqual(['l1', 'r1'])
    expect(grants()).toEqual([])
  })

  it('asks when the app chose Always ask, or Touch ID for payments covers the amount', async () => {
    const { queue } = build()
    writeSiteLimitNow(ALICE, 'shop.example', 0)
    await queue.spendingAuthorizationCallback(pay('s1', 500))
    writeSiteLimitNow(ALICE, 'shop.example', undefined)
    writePaymentAuth(storage, ALICE, { enabled: true, thresholdSats: 0 })
    await queue.spendingAuthorizationCallback(pay('s2', 500))
    await flush()
    expect(queued(queue)).toEqual(['s1', 's2'])
    expect(grants()).toEqual([])
  })

  it('asks while apps are paused, and never pays a blocked app', async () => {
    const { queue } = build()
    pausedListener?.(true)
    await queue.spendingAuthorizationCallback(pay('s1', 500))
    pausedListener?.(false)
    blockApp(storage, ALICE, 'shop.example')
    await queue.spendingAuthorizationCallback(pay('s2', 500))
    await flush()
    expect(queued(queue)).toEqual(['s1'])
    expect(grants()).toEqual([])
    expect(vi.mocked((WalletPermissionsManager.prototype as any).denyPermission)).toHaveBeenCalledWith('s2')
  })

  it('asks for the first payment to a site the person never paid, however small', async () => {
    const { queue } = build()
    await queue.spendingAuthorizationCallback(pay('n1', 1, { originator: 'new.example' }))
    await flush()
    expect(queued(queue)).toEqual(['n1'])
    expect(grants()).toEqual([])
  })

  it('denies the request when the automatic grant fails, so the app is not left waiting', async () => {
    const { queue } = build()
    vi.mocked((WalletPermissionsManager.prototype as any).grantPermission).mockRejectedValueOnce(new Error('request gone'))
    await queue.spendingAuthorizationCallback(pay('s1', 500))
    await flush()
    await flush()
    expect(queued(queue)).toEqual([])
    expect(vi.mocked((WalletPermissionsManager.prototype as any).denyPermission)).toHaveBeenCalledWith('s1')
  })

  it('asks for a payment the prompt would warn about (much larger than before)', async () => {
    const { queue } = build()
    await queue.spendingAuthorizationCallback(pay('s1', 50_000))
    await flush()
    expect(queued(queue)).toEqual(['s1'])
  })
})
