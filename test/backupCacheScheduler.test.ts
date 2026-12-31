/**
 * When pushes happen: debounce, backoff, the drain per pass, stop, and the change signal.
 * Timers are injected, so no test waits.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { BackupPushScheduler, MAX_CHUNKS_PER_PASS, PUSH_DEBOUNCE_MS, PUSH_FIRST_DELAY_MS, PUSH_SAFETY_INTERVAL_MS } from '../src/lib/services/backupCache/pushScheduler'
import { isMutatingStorageMethod, noteWalletChanged, onWalletChanged } from '../src/lib/services/backupCache/changeSignal'
import { memoryStore, setKeyValueStore } from '../src/lib/services/backupCache/kvStore'
import { canBackUp } from '../src/lib/services/backupCache/walletBackup'

const primary = new PrivateKey(1).toArray('be', 32)

/** Timers that run only when the test says so. */
function fakeTimers() {
  const pending: Array<{ id: number; fn: () => void; ms: number }> = []
  let next = 1
  return {
    pending,
    setTimer: (fn: () => void, ms: number) => { const t = { id: next++, fn, ms }; pending.push(t); return t.id },
    clearTimer: (id: unknown) => { const i = pending.findIndex(t => t.id === id); if (i >= 0) pending.splice(i, 1) },
    /** The long timer (not the short yield between chunks). */
    longTimers: () => pending.filter(t => t.ms >= 1000),
    fire(t: { id: number; fn: () => void }) { const i = pending.indexOf(t as any); if (i >= 0) pending.splice(i, 1); t.fn() }
  }
}

const storage = () => ({ makeAvailable: vi.fn(async () => ({ storageIdentityKey: 'db' })), getSyncChunk: vi.fn(async () => ({})) }) as any

function make(push: (deps: any) => Promise<any>, extra: Record<string, unknown> = {}) {
  const timers = fakeTimers()
  const statuses: any[] = []
  const s = storage()
  const scheduler = new BackupPushScheduler({
    storage: s, primaryKey: primary, chain: 'main', identityKey: '02' + 'ab'.repeat(32), client: {} as any,
    push, setTimer: timers.setTimer, clearTimer: timers.clearTimer, onStatus: st => statuses.push(st), ...extra
  } as any)
  return { scheduler, timers, statuses, storage: s }
}

const idle = { pushed: 0, bytes: 0, windowClosed: true, rotated: false }
/** Let queued promise callbacks and the 25 ms yield run. */
async function settle(timers: ReturnType<typeof fakeTimers>) {
  for (let i = 0; i < 400; i++) {
    await Promise.resolve()
    const short = timers.pending.find(t => t.ms < 1000)
    if (short) timers.fire(short)
  }
}

beforeEach(() => setKeyValueStore(memoryStore()))

describe('push scheduler', () => {
  it('waits before the first pass, then runs it', async () => {
    const push = vi.fn(async () => idle)
    const { scheduler, timers } = make(push)
    scheduler.start()
    expect(timers.longTimers()[0].ms).toBe(PUSH_FIRST_DELAY_MS)
    expect(push).not.toHaveBeenCalled()
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    expect(push).toHaveBeenCalledTimes(1)
    // and falls back to the slow safety timer
    expect(timers.longTimers()[0].ms).toBe(PUSH_SAFETY_INTERVAL_MS)
  })

  it('makes one pass for a burst of changes', async () => {
    const push = vi.fn(async () => idle)
    const { scheduler, timers } = make(push)
    for (let i = 0; i < 20; i++) scheduler.noteChanged()
    expect(timers.longTimers()).toHaveLength(1)
    expect(timers.longTimers()[0].ms).toBeGreaterThanOrEqual(PUSH_DEBOUNCE_MS)
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('drains a backlog one chunk at a time, up to a cap, then comes back soon', async () => {
    const push = vi.fn(async () => ({ ...idle, pushed: 1, windowClosed: false }))
    const { scheduler, timers } = make(push)
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    expect(push).toHaveBeenCalledTimes(MAX_CHUNKS_PER_PASS)
    expect(timers.longTimers()[0].ms).toBeLessThan(PUSH_SAFETY_INTERVAL_MS)
  })

  it('backs off after a failure, and never throws', async () => {
    const push = vi.fn(async () => { throw new Error('offline') })
    const { scheduler, timers, statuses } = make(push)
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    const first = timers.longTimers()[0].ms
    expect(statuses.at(-1)).toMatchObject({ state: 'error', error: 'offline' })
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    expect(timers.longTimers()[0].ms).toBeGreaterThan(first)
  })

  it('reports off when the person opted out, and keeps the safety timer', async () => {
    const push = vi.fn(async () => ({ ...idle, optedOut: true }))
    const { scheduler, timers, statuses } = make(push)
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    expect(statuses.at(-1)).toEqual({ state: 'off' })
    expect(timers.longTimers()).toHaveLength(1)
  })

  it('reports a record the service cannot take', async () => {
    const push = vi.fn(async () => ({ ...idle, oversized: true }))
    const { scheduler, timers, statuses } = make(push)
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await settle(timers)
    expect(statuses.at(-1)).toMatchObject({ state: 'full' })
  })

  it('stop makes no further storage call, and does not wait for the network', async () => {
    // a pass stuck in a request that never answers
    const push = vi.fn(async () => await new Promise<never>(() => {}))
    const { scheduler, timers } = make(push)
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await Promise.resolve()
    await scheduler.stop() // resolves although the pass never does
    expect(timers.pending).toHaveLength(0)
    scheduler.noteChanged()
    expect(timers.pending).toHaveLength(0)
  })

  it('stop waits for a storage call already in flight, then refuses the next one', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let secondCall: Promise<unknown> | undefined
    const push = vi.fn(async (deps: any) => {
      await deps.storage.getSyncChunk({}) // in flight when stop is called
      secondCall = deps.storage.getSyncChunk({}).catch((e: Error) => e.message)
      return idle
    })
    const { scheduler, timers, storage: s } = make(push)
    s.getSyncChunk.mockImplementation(async () => { await gate; return {} })
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await Promise.resolve(); await Promise.resolve()
    let stopped = false
    const stopping = scheduler.stop().then(() => { stopped = true })
    await Promise.resolve(); await Promise.resolve()
    expect(stopped).toBe(false) // the database call is still running
    release()
    await stopping
    await settle(timers)
    expect(await secondCall).toBe('backup stopped')
    expect(s.getSyncChunk).toHaveBeenCalledTimes(1)
    expect(scheduler.getStatus().state).not.toBe('error')
  })

  it('idle waits for a running pass, for an erase', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const push = vi.fn(async () => { await gate; return idle })
    const { scheduler, timers } = make(push)
    scheduler.noteChanged()
    timers.fire(timers.longTimers()[0])
    await Promise.resolve()
    let done = false
    const waiting = scheduler.idle().then(() => { done = true })
    await Promise.resolve()
    expect(done).toBe(false)
    release()
    await waiting
    expect(done).toBe(true)
  })
})

describe('the change signal', () => {
  it('tells listeners about a write and stops after unsubscribe', () => {
    const seen: string[] = []
    const off = onWalletChanged((identity, chain) => seen.push(`${identity}:${chain}`))
    noteWalletChanged('02aa', 'main')
    off()
    noteWalletChanged('02bb', 'main')
    expect(seen).toEqual(['02aa:main'])
  })

  it('counts writes, and not reads or housekeeping', () => {
    for (const m of ['createAction', 'internalizeAction', 'processAction', 'abortAction', 'insertTransaction', 'updateOutput', 'deleteTxLabel', 'relinquishOutput', 'processSyncChunk']) expect(isMutatingStorageMethod(m), m).toBe(true)
    for (const m of ['findOutputs', 'listOutputs', 'getSyncChunk', 'getHeight', 'updateHeight', 'makeAvailable', 'migrate', 'destroy', 'listActions']) expect(isMutatingStorageMethod(m), m).toBe(false)
  })

  it('does not let a failing listener break a wallet call', () => {
    const off = onWalletChanged(() => { throw new Error('boom') })
    expect(() => noteWalletChanged('02aa', 'main')).not.toThrow()
    off()
  })
})

describe('which wallets back up', () => {
  it('only recovery-phrase wallets on local storage, on a network with a backup chain', () => {
    expect(canBackUp('mnemonic', false, 'main')).toBe(true)
    expect(canBackUp('mnemonic', false, 'ttn')).toBe(true)
    expect(canBackUp('mnemonic', true, 'main')).toBe(false)
    expect(canBackUp('direct-key', false, 'main')).toBe(false)
    expect(canBackUp('mnemonic-advanced', false, 'main')).toBe(false)
    expect(canBackUp('wab', false, 'main')).toBe(false)
    expect(canBackUp('mnemonic', false, 'tstn')).toBe(false)
  })
})
