/**
 * Permission queues: releasing requests held back during a grouped prompt keeps what was
 * already queued (src/lib/services/PermissionQueueManager.ts `_releaseDeferredAfterGroup`), and
 * a prompt's answer removes the request it answered, not whatever is at the front.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('@bsv/btms-permission-module-ui', () => ({ BtmsPermissionPrompt: () => null }))

import { dropAnswered, mergeQueue, PermissionQueueManager } from '../src/lib/services/PermissionQueueManager'

beforeEach(() => vi.stubGlobal('window', { setTimeout, clearTimeout }))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const ids = (list: Array<{ requestID: string }>) => list.map(r => r.requestID)
const basket = (requestID: string, name = 'todo') => ({ requestID, basket: name, originator: 'app.example' })
const spend = (requestID: string, authorizationAmount = 100) => ({
  requestID, originator: 'app.example', authorizationAmount, transactionAmount: 0, totalPastSpending: 0, amountPreviouslyAuthorized: 0, lineItems: [],
})

describe('mergeQueue', () => {
  it('keeps the queue, appends the re-queued requests, and never repeats a request', () => {
    const queue = [{ requestID: 'a' }, { requestID: 'b' }]
    expect(ids(mergeQueue(queue, [{ requestID: 'c' }, { requestID: 'a' }, { requestID: 'c' }]))).toEqual(['a', 'b', 'c'])
    expect(mergeQueue(queue, [])).toBe(queue)
    expect(mergeQueue(queue, [{ requestID: 'b' }])).toBe(queue)
    expect(ids(mergeQueue([], [{ requestID: 'x' }]))).toEqual(['x'])
  })
})

describe('releasing requests held back by a grouped prompt', () => {
  it('keeps requests already queued in every queue and adds the uncovered ones after them', async () => {
    const queue = new PermissionQueueManager()
    const q = queue as any
    // Already queued and waiting for an answer.
    q._basketRequests = [basket('b-queued')]
    q._certificateRequests = [{ requestID: 'c-queued', originator: 'app.example', certificateType: 'T', fieldsArray: [] }]
    q._protocolRequests = [{ requestID: 'p-queued', originator: 'app.example', protocolID: 'chat', protocolSecurityLevel: 1 }]
    q._spendingRequests = [spend('s-queued')]
    // Held back while the grouped prompt was open, one of them a request already queued.
    q._groupPhase = 'pending'
    q._deferred = {
      basket: [basket('b-held'), basket('b-queued')],
      certificate: [{ requestID: 'c-held', originator: 'app.example', certificateType: 'T', fieldsArray: [] }],
      protocol: [{ requestID: 'p-held', originator: 'app.example', protocolID: 'chat', protocolSecurityLevel: 1 }],
      spending: [spend('s-held')],
      counterparty: [],
    }

    await q._releaseDeferredAfterGroup(null)

    const snap = queue.getSnapshot()
    expect(ids(snap.basketRequests)).toEqual(['b-queued', 'b-held'])
    expect(ids(snap.certificateRequests)).toEqual(['c-queued', 'c-held'])
    expect(ids(snap.protocolRequests)).toEqual(['p-queued', 'p-held'])
    expect(ids(snap.spendingRequests)).toEqual(['s-queued', 's-held'])
    expect(snap.groupPhase).toBe('idle')
  })

  it('still answers covered requests through the grant: only uncovered ones are re-queued', async () => {
    const queue = new PermissionQueueManager()
    const q = queue as any
    q._basketRequests = [basket('b-queued', 'other')]
    q._groupPhase = 'pending'
    q._deferred = { basket: [basket('b-covered', 'todo'), basket('b-uncovered', 'notes')], certificate: [], protocol: [], spending: [], counterparty: [] }

    await q._releaseDeferredAfterGroup({ allow: { baskets: new Set(['todo']) } })

    expect(ids(queue.getSnapshot().basketRequests)).toEqual(['b-queued', 'b-uncovered'])
  })
})

describe('advancing a queue after an answer', () => {
  it('removes the answered request wherever it is, and nothing else', () => {
    const queue = new PermissionQueueManager()
    const q = queue as any
    q._spendingRequests = [spend('s1'), spend('s2'), spend('s3')]
    queue.advanceSpendingQueue('s2')
    expect(ids(queue.getSnapshot().spendingRequests)).toEqual(['s1', 's3'])
  })

  it('does not drop the next request when the answered one already left the queue', () => {
    const queue = new PermissionQueueManager()
    const q = queue as any
    q._spendingRequests = [spend('s1'), spend('s2')]
    // s1's client went away while its grant was in flight: it is taken out of the queue.
    q._removeRequestIdsFromQueues(new Set(['s1']))
    queue.advanceSpendingQueue('s1')
    expect(ids(queue.getSnapshot().spendingRequests)).toEqual(['s2'])

    q._basketRequests = [basket('b2')]
    queue.advanceBasketQueue('b1')
    expect(ids(queue.getSnapshot().basketRequests)).toEqual(['b2'])
  })

  it('drops the front request when no id is given, as before', () => {
    const queue = new PermissionQueueManager()
    const q = queue as any
    q._protocolRequests = [{ requestID: 'p1' }, { requestID: 'p2' }]
    queue.advanceProtocolQueue()
    expect(ids(queue.getSnapshot().protocolRequests)).toEqual(['p2'])
    expect(ids(dropAnswered([{ requestID: 'a' }, { requestID: 'b' }]))).toEqual(['b'])
    expect(ids(dropAnswered([{ requestID: 'a' }, { requestID: 'b' }], 'b'))).toEqual(['a'])
  })

  it('every queue takes the id, and still releases focus once it is empty', () => {
    const queue = new PermissionQueueManager()
    const q = queue as any
    const released = vi.fn()
    queue.on('focusReleasable', released)
    q._basketRequests = [basket('b1')]
    q._certificateRequests = [{ requestID: 'c1' }]
    q._protocolRequests = [{ requestID: 'p1' }]
    q._spendingRequests = [spend('s1')]
    q._groupRequests = [{ requestID: 'g1' }]
    q._counterpartyRequests = [{ requestID: 'k1' }]
    q._hadCounterpartyRequest = true
    queue.advanceBasketQueue('b1')
    queue.advanceCertificateQueue('c1')
    queue.advanceProtocolQueue('p1')
    queue.advanceSpendingQueue('s1')
    queue.advanceGroupQueue('g1')
    queue.advanceCounterpartyPermissionQueue('k1')
    const snap = queue.getSnapshot()
    expect([snap.basketRequests, snap.certificateRequests, snap.protocolRequests, snap.spendingRequests, snap.groupPermissionRequests, snap.counterpartyPermissionRequests].every(list => list.length === 0)).toBe(true)
    expect(released).toHaveBeenCalledTimes(6)
  })

  it('each prompt passes the id of the request it answered', () => {
    const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib/components', file), 'utf8')
    expect(read('SpendingAuthorizationHandler/index.tsx').match(/advanceSpendingQueue\(spendingRequests\[0\]\?\.requestID\)/g)).toHaveLength(2)
    expect(read('BasketAccessHandler/index.tsx').match(/advanceBasketQueue\(basketRequests\[0\]\?\.requestID\)/g)).toHaveLength(2)
    expect(read('ProtocolPermissionHandler/index.tsx').match(/advanceProtocolQueue\(protocolRequests\[0\]\?\.requestID\)/g)).toHaveLength(2)
    expect(read('CertificateAccessHandler/index.tsx')).toMatch(/advanceCertificateQueue\(answered\)/)
    expect(read('CertificateAccessHandler/index.tsx')).toMatch(/advanceCertificateQueue\(requestID\)/)
    expect(read('GroupPermissionHandler/index.tsx').match(/advanceGroupQueue\(requestID \?\? undefined\)/g)).toHaveLength(2)
    expect(read('CounterpartyPermissionHandler/index.tsx').match(/advanceCounterpartyPermissionQueue\(currentRequest\?\.requestID\)/g)).toHaveLength(2)
    expect(read('permissions/hooks.ts')).toMatch(/advance\(active\.requestID\)/)
    for (const file of ['SpendingAuthorizationHandler/index.tsx', 'BasketAccessHandler/index.tsx', 'ProtocolPermissionHandler/index.tsx', 'CertificateAccessHandler/index.tsx', 'GroupPermissionHandler/index.tsx', 'CounterpartyPermissionHandler/index.tsx']) {
      expect(read(file)).not.toMatch(/advance\w*Queue\(\)/)
    }
  })
})
