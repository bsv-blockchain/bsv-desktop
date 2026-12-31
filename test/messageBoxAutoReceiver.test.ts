import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'
import { MessageBoxClient } from '@bsv/message-box-client'
import { Hash, PublicKey, Utils, ProtoWallet, LockingScript, MerklePath, P2PKH, PrivateKey, Transaction, UnlockingScript } from '@bsv/sdk'
import { paymentKey } from '@bsv/webrtpay'
import { CALL_MS, MessageBoxAutoReceiver, recordsStorageKey, YIELD_MS } from '../src/lib/services/MessageBoxAutoReceiver'
import { activeUserWalletOperations, BACKGROUND_RETRY_BUSY, beginBackgroundWalletOperation, MESSAGEBOX_RECEIVE_BUSY, setHttpBridgePaused, walletChangeBlocker, _test_resetHttpBridgeSessions } from '../src/lib/services/httpBridgeSession'
import { createSeenStore } from '../src/lib/pages/Dashboard/Payments/directPayments'

const IDENTITY = '02' + 'ab'.repeat(32)
const CHAIN = 'test'
const HOST = 'https://box.example.com'

let local: Map<string, string>
let events: CustomEvent[]

beforeEach(() => {
  _test_resetHttpBridgeSessions()
  local = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v) },
    removeItem: (k: string) => { local.delete(k) }
  })
  const target = new EventTarget()
  events = []
  const dispatch = target.dispatchEvent.bind(target)
  target.dispatchEvent = (event: Event) => { events.push(event as CustomEvent); return dispatch(event) }
  vi.stubGlobal('window', target)
})

/** Atomic BEEF paying `satoshis` at output 0, with a single-leaf proof for the parent. */
function beef(satoshis: number): { tx: number[]; txid: string } {
  const parent = new Transaction()
  parent.addInput({ sourceTXID: '00'.repeat(32), sourceOutputIndex: 0xffffffff, unlockingScript: new UnlockingScript() })
  parent.addOutput({ lockingScript: new P2PKH().lock(PrivateKey.fromRandom().toPublicKey().toHash()), satoshis: satoshis + 1000 })
  parent.merklePath = MerklePath.fromCoinbaseTxidAndHeight(parent.id('hex'), 1)
  const child = new Transaction()
  child.addInput({ sourceTransaction: parent, sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
  child.addOutput({ lockingScript: new P2PKH().lock(PrivateKey.fromRandom().toPublicKey().toHash()) as LockingScript, satoshis })
  return { tx: child.toAtomicBEEF(), txid: child.id('hex') }
}

function payment(messageId: string, amount = 1000) {
  const { tx, txid } = beef(amount)
  return { messageId, sender: '03' + 'cd'.repeat(32), txid, token: { customInstructions: { derivationPrefix: 'cHJlZml4', derivationSuffix: `c3Vm${messageId}` }, transaction: tx, amount } }
}

const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r }); return { promise, resolve } }

const accepted = (payment: any) => ({ payment, paymentResult: { accepted: true } })

function fakeClient(inbox: any[] = []) {
  let live: ((p: any) => void) | undefined
  const client = {
    inbox,
    listIncomingPayments: vi.fn(async (_host?: string) => [...client.inbox]),
    listIncomingPaymentRequests: vi.fn(async () => []),
    listenForLivePayments: vi.fn(async ({ onPayment }: { onPayment: (p: any) => void }) => { live = onPayment }),
    acceptPayment: vi.fn(async (p: any) => { client.inbox = client.inbox.filter(m => m.messageId !== p.messageId); return accepted(p) }),
    acknowledgeMessage: vi.fn(async ({ messageIds }: { messageIds: string[] }) => { client.inbox = client.inbox.filter(m => !messageIds.includes(m.messageId)); return 'success' }),
    findIncomingPaymentsByMessageId: vi.fn(async (id: string) => client.inbox.filter(m => m.messageId === id)),
    deliver: (p: any) => live!(p)
  }
  return client
}

const start = (receiver: MessageBoxAutoReceiver, client: ReturnType<typeof fakeClient>) =>
  receiver.start({ client: client as any, host: HOST, identity: IDENTITY, chain: CHAIN })

const announced = () => events.filter(e => e.type === 'messagebox-payment-received').map(e => e.detail)

describe('MessageBoxAutoReceiver', () => {
  it('never announces a rejected acceptance or a different fresh payment', async () => {
    for (const result of [{ paymentResult: { accepted: false } }, accepted(payment('same'))]) {
      const client = fakeClient([payment('same')])
      client.acceptPayment.mockResolvedValueOnce(result as any)
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)
      expect(receiver.records()[0].status).toBe('failed')
      expect(announced()).toEqual([])
      await receiver.stop()
    }
  })

  it('does not report an empty inbox if the check failed', async () => {
    const client = fakeClient()
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    client.listIncomingPayments.mockRejectedValueOnce(new Error('unavailable'))
    await expect(receiver.takeWaiting()).rejects.toThrow('finish checking')
    await receiver.stop()
  })

  it('takes one output once across concurrent live and listed copies with different IDs', async () => {
    const p = payment('m1')
    const client = fakeClient([p])
    const gate = deferred()
    client.acceptPayment.mockImplementationOnce(async row => { await gate.promise; return accepted(row) })
    const receiver = new MessageBoxAutoReceiver()
    const started = start(receiver, client)
    await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalledTimes(1))
    client.deliver({ ...p, messageId: 'm2' })
    gate.resolve()
    await started
    expect(client.acceptPayment).toHaveBeenCalledTimes(1)
    expect(announced()).toHaveLength(1)
    await receiver.stop()
  })

  it('accepts waiting payments on start', async () => {
    const [a, b] = [payment('m1', 1000), payment('m2', 2500)]
    const client = fakeClient([a, b])
    const receiver = new MessageBoxAutoReceiver()
    const changed = vi.fn()
    receiver.on('changed', changed)

    await start(receiver, client)

    expect(client.listIncomingPayments).toHaveBeenCalledWith(HOST)
    expect(client.acceptPayment).toHaveBeenCalledTimes(2)
    expect(receiver.records().map(r => [r.messageId, r.status, r.amount])).toEqual([['m2', 'received', 2500], ['m1', 'received', 1000]])
    expect(announced()).toEqual([{ amount: 1000, sender: a.sender }, { amount: 2500, sender: b.sender }])
    expect(events.filter(e => e.type === 'balance-changed')).toHaveLength(2)
    expect(JSON.parse(local.get(recordsStorageKey(IDENTITY, CHAIN))!)).toEqual(receiver.records())
    expect(changed).toHaveBeenLastCalledWith(receiver.records())
    await receiver.stop()
  })

  it('survives a client that throws synchronously while listing, and lists again later', async () => {
    const a = payment('m1', 1000)
    const client = fakeClient([a])
    client.listIncomingPayments.mockImplementationOnce(() => { throw new Error('no host') })
    const receiver = new MessageBoxAutoReceiver()

    await start(receiver, client)
    expect(client.acceptPayment).not.toHaveBeenCalled()

    await receiver.takeWaiting()
    expect(client.acceptPayment).toHaveBeenCalledTimes(1)
    await receiver.stop()
  })

  it('accepts a live payment', async () => {
    const client = fakeClient()
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    expect(client.listenForLivePayments).toHaveBeenCalledWith(expect.objectContaining({ overrideHost: HOST }))

    const p = payment('live-1', 700)
    client.inbox.push(p)
    client.deliver(p)
    await vi.waitFor(() => expect(receiver.records()).toHaveLength(1))

    expect(client.acceptPayment).toHaveBeenCalledWith(p)
    expect(announced()).toEqual([{ amount: 700, sender: p.sender }])
    await receiver.stop()
  })

  it('accepts each payment once across list and live', async () => {
    const p = payment('m1', 1000)
    const client = fakeClient([p])
    const gate = deferred()
    client.acceptPayment.mockImplementationOnce(async p => { await gate.promise; client.inbox = []; return accepted(p) })
    const receiver = new MessageBoxAutoReceiver()
    const started = start(receiver, client)
    await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalledTimes(1))

    // The same message arrives live, and a re-list (window focus) sees it while it is in flight.
    client.deliver(p)
    window.dispatchEvent(new Event('focus'))
    gate.resolve()
    await started
    // After it was taken, later copies are ignored too.
    client.deliver(p)
    window.dispatchEvent(new Event('focus'))
    await new Promise(r => setTimeout(r, 0))

    expect(client.acceptPayment).toHaveBeenCalledTimes(1)
    expect(receiver.records()).toHaveLength(1)
    expect(announced()).toHaveLength(1)
    await receiver.stop()
  })

  it('records failure and retries', async () => {
    const p = payment('m1', 1200)
    const client = fakeClient([p])
    client.acceptPayment.mockRejectedValueOnce(new Error('Your wallet is locked.'))
    const receiver = new MessageBoxAutoReceiver()

    await start(receiver, client)
    expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'failed', error: 'Your wallet is locked.', amount: 1200 })])
    expect(client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(client.inbox).toHaveLength(1)
    expect(announced()).toEqual([])

    await receiver.retry('m1')
    expect(client.findIncomingPaymentsByMessageId).toHaveBeenCalledWith('m1', HOST)
    expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received' })])
    expect(receiver.records()[0].error).toBeUndefined()
    expect(announced()).toEqual([{ amount: 1200, sender: p.sender }])
    await receiver.stop()
  })

  it('retries a failure on the next listing', async () => {
    const client = fakeClient([payment('m1')])
    client.acceptPayment.mockRejectedValueOnce(new Error('busy')).mockRejectedValueOnce(new Error('busy'))
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    expect(receiver.records()[0].status).toBe('failed')
    // The same failure again leaves the records as they were.
    const failed = receiver.records()
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalledTimes(2))
    await new Promise(r => setTimeout(r, 0))
    expect(receiver.records()).toBe(failed)

    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(receiver.records()[0].status).toBe('received'))
    expect(receiver.records()).toHaveLength(1)
    await receiver.stop()
  })

  it('says when a failed payment is no longer in the message box', async () => {
    const client = fakeClient([payment('m1')])
    client.acceptPayment.mockRejectedValueOnce(new Error('busy'))
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    client.inbox = []

    await receiver.retry('m1')
    expect(receiver.records()).toEqual([expect.objectContaining({ status: 'failed', error: 'This payment is no longer waiting for you.' })])
    await receiver.stop()
  })

  it('stop ignores late callbacks', async () => {
    const client = fakeClient()
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    await receiver.stop()

    client.deliver(payment('late'))
    window.dispatchEvent(new Event('focus'))
    await new Promise(r => setTimeout(r, 0))

    expect(client.acceptPayment).not.toHaveBeenCalled()
    expect(client.listIncomingPayments).toHaveBeenCalledTimes(1)
    expect(receiver.records()).toEqual([])
  })

  it('keeps an accept that finished after stop on the device, without announcing it', async () => {
    const client = fakeClient([payment('m1')])
    const gate = deferred()
    client.acceptPayment.mockImplementationOnce(async p => { await gate.promise; return accepted(p) })
    const receiver = new MessageBoxAutoReceiver()
    const started = start(receiver, client)
    await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalled())
    await receiver.stop()
    gate.resolve()
    await started

    expect(receiver.records()).toEqual([])
    expect(announced()).toEqual([])
    expect(JSON.parse(local.get(recordsStorageKey(IDENTITY, CHAIN))!)).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received' })])
  })

  it('does not list payment requests', async () => {
    const client = fakeClient([payment('m1')])
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    expect(client.listIncomingPaymentRequests).not.toHaveBeenCalled()
    await receiver.stop()
  })

  it('suppresses a seen output without deleting by ID, toast or record', async () => {
    const p = payment('m1')
    createSeenStore(IDENTITY, CHAIN).add(paymentKey(p.txid, 0, p.token.customInstructions.derivationPrefix, p.token.customInstructions.derivationSuffix))
    const client = fakeClient([p])
    const receiver = new MessageBoxAutoReceiver()

    await start(receiver, client)

    expect(client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(client.acceptPayment).not.toHaveBeenCalled()
    expect(receiver.records()).toEqual([])
    expect(events).toEqual([])
  })

  it('leaves a newly reused message ID alone when the original notice arrives late', async () => {
    const previous = payment('reused')
    const replacement = payment('reused')
    const client = fakeClient([previous])
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    client.inbox = [replacement]
    client.deliver(previous)
    await vi.waitFor(() => expect(client.findIncomingPaymentsByMessageId).toHaveBeenCalledWith('reused', HOST))
    await Promise.resolve()
    expect(client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(client.inbox).toEqual([replacement])
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalledWith(replacement))
    expect(client.acceptPayment).toHaveBeenCalledTimes(2)
    await receiver.stop()
  })

  it('counts a new original with a recycled ID after restart without acknowledging a stale event', async () => {
    const original = payment('same-server-id', 29)
    const later = payment('same-server-id', 29)
    const client = fakeClient([original])
    const earlier = new MessageBoxAutoReceiver()
    await start(earlier, client)
    await earlier.stop()
    const reopened = new MessageBoxAutoReceiver()
    await start(reopened, client)
    try {
      client.inbox = [later]
      client.deliver(original)
      await vi.waitFor(() => expect(client.findIncomingPaymentsByMessageId).toHaveBeenCalledWith(original.messageId, HOST))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(client.acknowledgeMessage).not.toHaveBeenCalled()
      expect(client.inbox).toEqual([later])
      expect(await reopened.takeWaiting()).toEqual({ count: 1, sats: 29, failed: 0 })
      expect(reopened.records().map(r => r.status)).toEqual(['received', 'received'])
      expect(await reopened.takeWaiting()).toEqual({ count: 0, sats: 0, failed: 0 })
      expect(client.acceptPayment.mock.calls.map(([p]) => p.txid)).toEqual([original.txid, later.txid])
    } finally {
      await reopened.stop()
    }
  })

  it('suppresses a second copy of the same output across restart', async () => {
    const p = payment('m1')
    const client = fakeClient([p])
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    await receiver.stop()

    // A fresh run (the app restarted) without the old records sees the same output again.
    local.delete(recordsStorageKey(IDENTITY, CHAIN))
    const again = { ...p, messageId: 'm2' }
    client.inbox = [again]
    await start(receiver, client)
    expect(client.acceptPayment).toHaveBeenCalledTimes(1)
    expect(client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(receiver.records()).toEqual([])
    await receiver.stop()
  })

  it('shows the records stored for the wallet when it starts, and a restart with the same records keeps the reference stable', async () => {
    const client = fakeClient([payment('m1')])
    const receiver = new MessageBoxAutoReceiver()
    await start(receiver, client)
    const first = receiver.records()
    expect(receiver.records()).toBe(first)
    await receiver.stop()
    expect(receiver.records()).toEqual([])

    await start(receiver, client)
    expect(receiver.records()).toEqual(first)
    await receiver.stop()
  })

  it('keeps listing when live payments are unavailable', async () => {
    const client = fakeClient([payment('m1')])
    client.listenForLivePayments.mockRejectedValueOnce(new Error('no websocket'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const receiver = new MessageBoxAutoReceiver()
    await expect(start(receiver, client)).resolves.toBeUndefined()
    expect(receiver.records()).toHaveLength(1)
    warn.mockRestore()
    await receiver.stop()
  })

  describe('review minors', () => {
    it('does not reimport or delete by ID if the original acknowledgement was lost', async () => {
      const p = payment('m1')
      const client = fakeClient([p])
      client.acceptPayment.mockImplementationOnce(async p => accepted(p)) // internalized, but the ack was lost: still listed
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)
      expect(client.inbox).toEqual([p])

      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(client.findIncomingPaymentsByMessageId).toHaveBeenCalledWith('m1', HOST))
      expect(client.acknowledgeMessage).not.toHaveBeenCalled()
      expect(client.acceptPayment).toHaveBeenCalledTimes(1)
      expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received' })])
      expect(announced()).toHaveLength(1)
      await receiver.stop()
    })

    it('leaves a seen notice alone when the fresh read fails', async () => {
      const p = payment('m1')
      createSeenStore(IDENTITY, CHAIN).add(paymentKey(p.txid, 0, p.token.customInstructions.derivationPrefix, p.token.customInstructions.derivationSuffix))
      const client = fakeClient([p])
      client.findIncomingPaymentsByMessageId.mockRejectedValueOnce(new Error('offline'))
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)
      expect(receiver.records()).toEqual([])
      warn.mockRestore()
      await receiver.stop()
    })

    it('does not accept twice across a restart, and keeps the record of the accept that outlived it', async () => {
      const client = fakeClient([payment('m1', 300)])
      const gate = deferred()
      client.acceptPayment.mockImplementationOnce(async p => { await gate.promise; client.inbox = []; return accepted(p) })
      const receiver = new MessageBoxAutoReceiver()
      void start(receiver, client)
      await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalledTimes(1))

      // Restarted (say, a new message box client) while the first accept still runs.
      const restarted = start(receiver, client)
      gate.resolve()
      await restarted
      await new Promise(r => setTimeout(r, 0))

      expect(client.acceptPayment).toHaveBeenCalledTimes(1)
      expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received', amount: 300 })])
      // A later record of the new run keeps it.
      const next = payment('m2')
      client.inbox = [next]
      client.deliver(next)
      await vi.waitFor(() => expect(receiver.records().map(r => r.messageId)).toEqual(['m2', 'm1']))
      expect(JSON.parse(local.get(recordsStorageKey(IDENTITY, CHAIN))!).map((r: any) => r.messageId)).toEqual(['m2', 'm1'])
      await receiver.stop()
    })

    it('says to try again when Retry is pressed while it gives way to Lock', async () => {
      const client = fakeClient([payment('m1')])
      client.acceptPayment.mockRejectedValueOnce(new Error('busy'))
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)
      walletChangeBlocker('Finish your current payment first.')

      await receiver.retry('m1')
      expect(client.acceptPayment).toHaveBeenCalledTimes(1)
      expect(receiver.records()).toEqual([expect.objectContaining({ status: 'failed', error: 'Your wallet is busy. Try again in a few seconds.' })])
      await receiver.stop()
    })
  })

  describe('takeWaiting (Wallet Check)', () => {
    it('is null while not running', async () => {
      expect(await new MessageBoxAutoReceiver().takeWaiting()).toBeNull()
    })

    it('takes what is waiting through the usual path and says what it added and what still fails', async () => {
      const client = fakeClient()
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)
      const [a, b, c] = [payment('m1', 500), payment('m2', 1000), payment('m3', 50)]
      client.inbox = [a, b, c]
      client.acceptPayment.mockImplementation(async (p: any) => {
        if (p.messageId === 'm3') throw new Error('busy')
        client.inbox = client.inbox.filter(m => m.messageId !== p.messageId)
        return accepted(p)
      })

      expect(await receiver.takeWaiting()).toEqual({ count: 2, sats: 1500, failed: 1 })
      expect(announced()).toHaveLength(2)
      // Asked again, nothing new: each payment is taken once.
      expect(await receiver.takeWaiting()).toEqual({ count: 0, sats: 0, failed: 1 })
      expect(client.acceptPayment.mock.calls.filter(([p]) => p.messageId !== 'm3')).toHaveLength(2)
      await receiver.stop()
    })
  })

  describe('as background work', () => {
    it('yields to Lock: the blocker names message box receiving, and nothing new is taken until the pause ends', async () => {
      const [a, b] = [payment('m1', 1000), payment('m2', 2000)]
      const client = fakeClient([a, b])
      const gate = deferred()
      client.acceptPayment.mockImplementationOnce(async p => { await gate.promise; client.inbox = client.inbox.filter(m => m !== a); return accepted(p) })
      const receiver = new MessageBoxAutoReceiver()
      const started = start(receiver, client)
      await vi.waitFor(() => expect(client.acceptPayment).toHaveBeenCalledTimes(1))

      // Lock is asked for while the first payment is being accepted.
      expect(activeUserWalletOperations()).toBe(1)
      expect(walletChangeBlocker('Finish your current payment first.')).toBe(MESSAGEBOX_RECEIVE_BUSY)
      gate.resolve()
      await started

      // The accept in progress finished; the next one was left in the message box, not failed.
      expect(client.acceptPayment).toHaveBeenCalledTimes(1)
      expect(receiver.records().map(r => [r.messageId, r.status])).toEqual([['m1', 'received']])
      expect(client.inbox).toEqual([b])
      expect(walletChangeBlocker('Finish your current payment first.')).toBe('') // the user's next try goes ahead

      // Still paused: a live copy and a re-list take nothing.
      client.deliver(b)
      window.dispatchEvent(new Event('focus'))
      await new Promise(r => setTimeout(r, 0))
      expect(client.acceptPayment).toHaveBeenCalledTimes(1)

      // After the pause the next listing takes it.
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + YIELD_MS + 1)
      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(receiver.records()).toHaveLength(2))
      expect(client.acceptPayment).toHaveBeenCalledTimes(2)
      vi.restoreAllMocks()
      await receiver.stop()
    })

    it('takes waiting payments at once when it starts after a Lock or switch was asked for (desktop review finding 2)', async () => {
      const client = fakeClient([payment('m1')])
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)
      await receiver.stop()

      // Lock (or a switch) is asked for, the wallet closes and opens again.
      expect(walletChangeBlocker('Finish your current payment first.')).toBe('')
      client.inbox = [payment('m2')]
      await start(receiver, client)

      expect(receiver.records().map(r => r.messageId)).toEqual(['m2', 'm1'])
      await receiver.stop()
    })

    it('treats a busy or switching wallet as no failure: the payment waits for the next listing', async () => {
      const client = fakeClient([payment('m1')])
      setHttpBridgePaused(true)
      const receiver = new MessageBoxAutoReceiver()
      await start(receiver, client)

      expect(client.acceptPayment).not.toHaveBeenCalled()
      expect(receiver.records()).toEqual([])
      expect(client.inbox).toHaveLength(1)

      setHttpBridgePaused(false)
      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received' })]))
      await receiver.stop()
    })

    it('releases the wallet when an accept hangs, leaves no failure, and records it if it finishes later (desktop review finding 3)', async () => {
      vi.useFakeTimers()
      try {
        const client = fakeClient([payment('m1', 900)])
        const gate = deferred()
        client.acceptPayment.mockImplementationOnce(async p => { await gate.promise; client.inbox = []; return accepted(p) })
        const receiver = new MessageBoxAutoReceiver()
        const started = start(receiver, client)
        await vi.advanceTimersByTimeAsync(0)
        expect(activeUserWalletOperations()).toBe(1)

        await vi.advanceTimersByTimeAsync(CALL_MS)
        await started
        expect(activeUserWalletOperations()).toBe(0) // Lock or a switch can go ahead
        expect(receiver.records()).toEqual([])

        // Still running: a new listing does not start it twice.
        window.dispatchEvent(new Event('focus'))
        await vi.advanceTimersByTimeAsync(0)
        expect(client.acceptPayment).toHaveBeenCalledTimes(1)

        gate.resolve()
        await vi.advanceTimersByTimeAsync(0)
        expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received', amount: 900 })])
        expect(announced()).toHaveLength(1)
        await receiver.stop()
      } finally { vi.useRealTimers() }
    })

    it('gives up on a listing that hangs, so the next one runs', async () => {
      vi.useFakeTimers()
      try {
        const client = fakeClient([payment('m1')])
        client.listIncomingPayments.mockImplementationOnce(() => new Promise(() => {}))
        const receiver = new MessageBoxAutoReceiver()
        const started = start(receiver, client)
        await vi.advanceTimersByTimeAsync(CALL_MS)
        await started
        expect(receiver.records()).toEqual([])

        window.dispatchEvent(new Event('focus'))
        await vi.advanceTimersByTimeAsync(0)
        expect(receiver.records()).toEqual([expect.objectContaining({ messageId: 'm1', status: 'received' })])
        await receiver.stop()
      } finally { vi.useRealTimers() }
    })

    it('leaves the direct-pay busy message to direct-pay retries', () => {
      const releaseReceive = beginBackgroundWalletOperation('messagebox-receive')
      const releaseRetry = beginBackgroundWalletOperation()
      expect(walletChangeBlocker('x')).toBe(BACKGROUND_RETRY_BUSY)
      releaseRetry()
      expect(walletChangeBlocker('x')).toBe(MESSAGEBOX_RECEIVE_BUSY)
      releaseReceive()
      expect(walletChangeBlocker('x')).toBe('')
    })
  })
})

// Use the published PeerPay receipt path. Mock only the two user wallets'
// persistence and relay IO. The BRC-29 destination and signature are real.
describe('requested payment receipts', () => {
  const messageId = 'wallet-payment-v1-ba23b203-aac0-4043-a881-0bd37a4aa555'
  let receiver: MessageBoxAutoReceiver
  afterEach(async () => { await receiver?.stop(); vi.restoreAllMocks() })

  async function fixture(chain: 'main' | 'ttn' | 'test' = 'main') {
    const payer = new ProtoWallet(PrivateKey.fromRandom())
    const payee = new ProtoWallet(PrivateKey.fromRandom())
    const sender = (await payer.getPublicKey({ identityKey: true })).publicKey
    const recipient = (await payee.getPublicKey({ identityKey: true })).publicKey
    const customInstructions = { derivationPrefix: 'cHJlZml4', derivationSuffix: 'c3VmZml4' }
    const { publicKey } = await payer.getPublicKey({ protocolID: [2, '3241645161d8'],
      keyID: 'cHJlZml4 c3VmZml4', counterparty: recipient, forSelf: false })
    const funding = Transaction.fromAtomicBEEF(beef(50).tx)
    const tx = new Transaction()
    tx.addInput({ sourceTransaction: funding, sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
    tx.addOutput({ satoshis: 25, lockingScript: new P2PKH().lock(PublicKey.fromString(publicKey).toAddress()) })
    const token = { transaction: tx.toAtomicBEEF(), outputIndex: 0, amount: 25, customInstructions }
    const txid = tx.id('hex')
    const listed = { messageId, sender, token }
    const body = { ...token, ...customInstructions }
    const envelope = { messageId, sender, created_at: '', updated_at: '', body }
    const client = fakeClient([listed])
    const row = { txid, vout: 0, senderIdentityKey: sender, satoshis: 25, ...customInstructions, change: true,
      spendable: false, spentBy: 88 }
    const rows: typeof row[] = []
    const findOutputs = vi.fn(async () => [...rows])
    const internalizeAction = vi.fn(async () => { rows.push(row); return { accepted: true } })
    const createAction = vi.fn(), signAction = vi.fn()
    const read = vi.spyOn(MessageBoxClient.prototype, 'listMessagesLite').mockResolvedValue([envelope] as any)
    const send = vi.spyOn(MessageBoxClient.prototype, 'sendMessage').mockResolvedValue({ status: 'success', messageId: 'ok' } as any)
    const ack = vi.spyOn(MessageBoxClient.prototype, 'acknowledgeMessage').mockResolvedValue('success' as any)
    const currentChain = vi.fn(() => chain as string)
    const wallet = Object.assign(payee, { createAction, signAction, internalizeAction,
      getNetwork: async () => ({ network: chain === 'main' ? 'mainnet' : 'testnet' }) })
    const scope = { client: client as any, identity: recipient, host: HOST, chain,
      creditSession: { wallet: new WalletPermissionsManager(wallet as any, 'admin.local'), originator: 'admin.local', currentChain, storage: { findOutputs } as any } }
    receiver = new MessageBoxAutoReceiver()
    return { listed, sender, recipient, payer, client, envelope, row, rows, txid, findOutputs,
      internalizeAction, createAction, signAction, currentChain, send, read, ack, scope, start: () => receiver.start(scope) }
  }

  it.each(['main', 'ttn', 'test'] as const)('signs the exact %s receipt only after a fresh durable credit', async chain => {
    const f = await fixture(chain)
    await f.start()
    expect(receiver.records()).toMatchObject([{ status: 'received' }])
    expect(f.client.acceptPayment).not.toHaveBeenCalled()
    expect(f.findOutputs).toHaveBeenCalledTimes(2)
    expect(f.findOutputs.mock.invocationCallOrder[1]).toBeLessThan(f.send.mock.invocationCallOrder[0])
    expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ host: HOST, messageId, messageBox: 'payment_inbox' }))
    const box = 'wallet-payment-receipts-v1'
    const data = Utils.toArray(JSON.stringify([box, chain, messageId, f.sender, f.recipient, f.txid, 0, 25]), 'utf8')
    const signature = JSON.parse(f.send.mock.calls[0][0].body as string).signature
    expect(f.send).toHaveBeenCalledExactlyOnceWith({ messageBox: box, recipient: f.sender, maximumPayment: 0,
      messageId: Utils.toHex(Hash.sha256(data)), body: JSON.stringify({ signature }) }, HOST)
    expect((await f.payer.verifySignature({ protocolID: [1, 'wallet payment receipt'], keyID: 'v1',
      counterparty: f.recipient, data, signature })).valid).toBe(true)
    expect(f.ack).toHaveBeenCalledExactlyOnceWith({ messageIds: [messageId], host: HOST })
    expect(f.createAction).not.toHaveBeenCalled()
    expect(f.signAction).not.toHaveBeenCalled()
    expect(announced()).toHaveLength(1)
  })

  it('retries failed delivery and cleanup across restart without another import or notification', async () => {
    const f = await fixture()
    f.send.mockRejectedValueOnce(Error('offline'))
    await f.start()
    expect(f.ack).not.toHaveBeenCalled()
    expect(receiver.records()[0].status).toBe('received')
    f.ack.mockRejectedValueOnce(Error('retry cleanup'))
    await f.start()
    expect(f.send).toHaveBeenCalledTimes(2)
    const key = [...local.keys()].find(k => k.startsWith('messagebox-received-v1:ack:'))!
    expect(key).toBeTruthy()
    expect(local.get(key)).not.toContain('signature')
    await receiver.stop()
    receiver = new MessageBoxAutoReceiver()
    await f.start()
    expect(f.ack).toHaveBeenCalledTimes(2)
    expect(local.has(key)).toBe(false)
    expect(f.send).toHaveBeenCalledTimes(2)
    expect(f.internalizeAction).toHaveBeenCalledOnce()
    expect(announced()).toHaveLength(1)
  })

  it.each(['unconfirmed', 'wrong sender', 'ambiguous', 'foreign output', 'switched', 'different message', 'expired'])('does not sign or clear %s evidence', async reason => {
    const f = await fixture()
    if (reason === 'unconfirmed') f.internalizeAction.mockResolvedValue({ accepted: true })
    if (reason === 'wrong sender') f.rows.push({ ...f.row, senderIdentityKey: f.recipient })
    if (reason === 'ambiguous') f.rows.push(f.row, f.row)
    if (reason === 'foreign output') f.rows.push({ ...f.row, vout: 1 })
    if (reason === 'switched') f.currentChain.mockReturnValue('ttn')
    if (reason === 'different message') f.listed.sender = f.recipient
    if (reason === 'expired') f.findOutputs.mockImplementation(async () => { await receiver.stop(); return [] })
    await f.start()
    expect(f.send).not.toHaveBeenCalled()
    expect(f.ack).not.toHaveBeenCalled()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.internalizeAction).toHaveBeenCalledTimes(reason === 'unconfirmed' ? 1 : 0)
    expect(announced()).toEqual([])
  })

  it('acknowledges already spent exact credit silently without re-import', async () => {
    const f = await fixture()
    f.rows.push(f.row)
    await f.start()
    expect(f.internalizeAction).not.toHaveBeenCalled()
    expect(f.send).toHaveBeenCalledOnce()
    expect(f.ack).toHaveBeenCalledOnce()
    expect(announced()).toEqual([])
  })

  it('does not use a stale seen flag to send a receipt, remove the message or repeat an import', async () => {
    const f = await fixture()
    f.rows.push(f.row)
    f.send.mockRejectedValueOnce(Error('offline'))
    await f.start()
    f.rows.length = 0
    await f.start()
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.ack).not.toHaveBeenCalled()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.internalizeAction).not.toHaveBeenCalled()
  })

  it.each(['missing', 'wrong sender', 'ambiguous', 'different suffix', 'wrong amount', 'switched'])(
    'keeps seen legacy messages pending when durable credit is %s after restart', async reason => {
      const f = await fixture()
      f.listed.messageId = 'legacy'
      const seen = createSeenStore(f.recipient, f.scope.chain)
      const { derivationPrefix, derivationSuffix } = f.listed.token.customInstructions
      seen.add(paymentKey(f.txid, 0, derivationPrefix, derivationSuffix))
      if (reason === 'wrong sender') f.rows.push({ ...f.row, senderIdentityKey: f.recipient })
      if (reason === 'ambiguous') f.rows.push(f.row, f.row)
      if (reason === 'different suffix') f.rows.push({ ...f.row, derivationSuffix: 'other' })
      if (reason === 'wrong amount') f.rows.push({ ...f.row, satoshis: 24 })
      if (reason === 'switched') {
        f.rows.push(f.row)
        f.currentChain.mockReturnValue('ttn')
      }
      await f.start()
      expect(f.client.acceptPayment).not.toHaveBeenCalled()
      expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
      expect(f.client.inbox).toEqual([f.listed])
      expect(announced()).toEqual([])
    }
  )

  it('retains the later failed original when a stale paid event arrives on the same ID', async () => {
    const f = await fixture()
    f.listed.messageId = 'legacy'
    f.rows.push(f.row)
    await f.start()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    await receiver.stop()
    receiver = new MessageBoxAutoReceiver()
    const replacement = { ...f.listed, token: { ...f.listed.token, transaction: beef(25).tx } }
    f.client.inbox = [replacement]
    f.rows.length = 0
    f.client.acceptPayment.mockRejectedValueOnce(Error('Try again'))
    await f.start()
    expect(receiver.records()).toMatchObject([{ status: 'failed' }])
    f.rows.push(f.row)
    f.client.deliver(f.listed)
    await vi.waitFor(() => expect(f.client.findIncomingPaymentsByMessageId).toHaveBeenCalledTimes(2))
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.client.inbox).toEqual([replacement])
    expect(receiver.records()).toMatchObject([{ status: 'failed' }])
  })

  it.each(['profile', 'storage', 'replacement'])('keeps a replay intact through a %s change after the indexed read', async mode => {
    const f = await fixture()
    f.listed.messageId = 'legacy'
    f.rows.push(f.row)
    const replacement = { ...f.listed, token: { ...f.listed.token, transaction: beef(25).tx } }
    f.client.findIncomingPaymentsByMessageId.mockImplementationOnce(async () => {
      if (mode === 'profile') f.currentChain.mockReturnValue('ttn')
      if (mode === 'storage') f.rows.length = 0
      if (mode === 'replacement') f.client.inbox = [replacement]
      return [f.listed]
    })
    await f.start()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.client.inbox).toEqual([mode === 'replacement' ? replacement : f.listed])
    expect(f.client.acceptPayment).not.toHaveBeenCalled()
    if (mode === 'storage') expect(f.findOutputs).toHaveBeenCalledTimes(2)
    expect(announced()).toEqual([])
  })

  it('rechecks the signed receipt original on restart after a lost acknowledgement', async () => {
    const f = await fixture()
    f.ack.mockRejectedValueOnce(Error('retry cleanup'))
    await f.start()
    expect(f.send).toHaveBeenCalledOnce()
    expect(f.ack).toHaveBeenCalledOnce()
    await receiver.stop()
    receiver = new MessageBoxAutoReceiver()
    const replacement = new Transaction()
    replacement.addInput({ sourceTransaction: Transaction.fromAtomicBEEF(beef(50).tx), sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
    replacement.addOutput(Transaction.fromAtomicBEEF(f.listed.token.transaction).outputs[0])
    const body = { ...f.envelope.body, transaction: replacement.toAtomicBEEF() }
    f.read.mockResolvedValue([{ ...f.envelope, body }] as any)
    await f.start()
    expect(f.read).toHaveBeenCalledTimes(2)
    expect(f.internalizeAction).toHaveBeenCalledOnce()
    expect(f.ack).toHaveBeenCalledOnce()
    expect(f.send).toHaveBeenCalledOnce()
    expect(announced()).toHaveLength(1)
  })

  it('never falls back to a legacy import for an unsupported signed-receipt session', async () => {
    const f = await fixture()
    await receiver.start({ ...f.scope, creditSession: undefined })
    await receiver.start({ ...f.scope, host: 'http://localhost' })
    expect(f.client.acceptPayment).not.toHaveBeenCalled()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.internalizeAction).not.toHaveBeenCalled()
    expect(f.ack).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
  })

  it('confirms a spent legacy credit even when the local seen marker was lost', async () => {
    const f = await fixture()
    f.listed.messageId = 'legacy'
    f.rows.push(f.row)
    await f.start()
    expect(f.client.acceptPayment).not.toHaveBeenCalled()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.findOutputs).toHaveBeenCalledTimes(2)
    expect(announced()).toEqual([])
  })

  it('does not announce or clear a legacy import missing durable evidence', async () => {
    const f = await fixture()
    f.listed.messageId = 'legacy'
    f.client.acceptPayment.mockImplementationOnce(async p => accepted(p))
    await f.start()
    expect(f.client.acceptPayment).toHaveBeenCalledOnce()
    expect(f.client.acknowledgeMessage).not.toHaveBeenCalled()
    expect(f.client.inbox).toEqual([f.listed])
    expect(receiver.records()).toMatchObject([{ status: 'failed' }])
    expect(announced()).toEqual([])
  })

  it('keeps legacy delivery unchanged without sending a receipt', async () => {
    const f = await fixture()
    f.listed.messageId = 'legacy'
    f.client.acceptPayment.mockImplementationOnce(async p => { f.rows.push(f.row); return accepted(p) })
    await f.start()
    expect(f.client.acceptPayment).toHaveBeenCalledOnce()
    expect(f.findOutputs).toHaveBeenCalledTimes(2)
    expect(announced()).toHaveLength(1)
    expect(f.read).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
  })
})
