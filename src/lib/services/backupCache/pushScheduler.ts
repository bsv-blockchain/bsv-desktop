/**
 * When the open wallet pushes to the backup log (desktop only).
 *
 * `pushOnce` takes at most one chunk. This class decides when to call it and keeps every
 * call off the interface's critical path:
 *
 *  - a change (`noteChanged`) starts a pass after a quiet period, so a burst of wallet calls
 *    makes one pass, not many;
 *  - passes are at least MIN_PUSH_INTERVAL_MS apart, with a slow timer as a safety net for
 *    changes nothing announced (the monitor worker's proof updates, for one);
 *  - a pass drains the backlog one chunk at a time and yields between chunks, with a cap
 *    per pass so a first snapshot of a large wallet is spread over several passes;
 *  - a failure backs off, and never throws to the caller.
 *
 * `stop()` ends it for good. After `stop()` no further storage call is made: the wallet's
 * database may already be released, and a late call would open it again. It waits only for
 * a storage call already in flight, never for the network: a request that hangs can finish
 * (or time out) in the background, and does not hold up a profile or network switch.
 */
import { BackupHttpError } from './client'
import { MIN_PUSH_INTERVAL_MS, type BackupChain } from './constants'
import { pushOnce, type PushDeps, type PushResult } from './push'
import type { BackupStorage } from './storageAdapter'

export type BackupPushState = 'idle' | 'pushing' | 'off' | 'error' | 'full'

export interface BackupPushStatus {
  state: BackupPushState
  /** When a chunk was last appended in this session (ms since epoch). */
  lastPushAt?: number
  /** A short, key-free reason for the last failure. */
  error?: string
}

export interface PushSchedulerDeps extends Omit<PushDeps, 'storage'> {
  storage: BackupStorage
  onStatus?: (status: BackupPushStatus) => void
  /** Test seams. */
  push?: (deps: PushDeps) => Promise<PushResult>
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

/** A quiet period after the last change before a pass starts. */
export const PUSH_DEBOUNCE_MS = 20_000
/** The safety-net period between passes when nothing announced a change. */
export const PUSH_SAFETY_INTERVAL_MS = 5 * 60_000
/** The first pass after the wallet opens. */
export const PUSH_FIRST_DELAY_MS = 30_000
/** Chunks one pass may append before it hands the thread back and schedules the rest. */
export const MAX_CHUNKS_PER_PASS = 20
const MAX_BACKOFF_MS = 15 * 60_000

class Stopped extends Error {
  constructor() { super('backup stopped'); this.name = 'BackupStopped' }
}

export class BackupPushScheduler {
  private stopped = false
  private timer: unknown
  private running: Promise<void> | null = null
  /** Storage calls the pass has started and not yet seen finish. */
  private readonly inStorage = new Set<Promise<unknown>>()
  private lastRun = 0
  private failures = 0
  private status: BackupPushStatus = { state: 'idle' }
  private readonly set: (fn: () => void, ms: number) => unknown
  private readonly clear: (handle: unknown) => void
  private readonly push: (deps: PushDeps) => Promise<PushResult>
  private readonly storage: BackupStorage

  constructor(private readonly deps: PushSchedulerDeps) {
    this.set = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clear = deps.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.push = deps.push ?? pushOnce
    // Every storage call goes through the stopped check.
    const guard = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
      if (this.stopped) throw new Stopped()
      const call = fn(...args)
      this.inStorage.add(call)
      try { return await call } finally { this.inStorage.delete(call) }
    }
    const s = deps.storage
    this.storage = { ...s, makeAvailable: guard(s.makeAvailable.bind(s)), getSyncChunk: guard(s.getSyncChunk.bind(s)) }
  }

  get chain(): BackupChain { return this.deps.chain }

  getStatus(): BackupPushStatus { return this.status }

  /** First pass soon, then the safety net. */
  start(): void {
    this.schedule(PUSH_FIRST_DELAY_MS)
  }

  /** The wallet changed: push after a quiet period. */
  noteChanged(): void {
    if (this.stopped) return
    const sinceLast = Date.now() - this.lastRun
    this.schedule(Math.max(PUSH_DEBOUNCE_MS, MIN_PUSH_INTERVAL_MS - sinceLast))
  }

  /** Push now (the "Back up now" action). Resolves when the pass is done. */
  async flush(): Promise<void> {
    if (this.stopped) return
    this.cancelTimer()
    await this.run()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.cancelTimer()
    await Promise.allSettled([...this.inStorage])
  }

  /** Resolves when no pass is running (it does not stop a new one). Used before an erase. */
  async idle(): Promise<void> {
    try { await this.running } catch { /* the pass reports its own failure */ }
  }

  private schedule(ms: number): void {
    if (this.stopped) return
    this.cancelTimer()
    this.timer = this.set(() => { this.timer = undefined; void this.run() }, ms)
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) this.clear(this.timer)
    this.timer = undefined
  }

  private run(): Promise<void> {
    if (this.running) return this.running
    this.running = this.pass().finally(() => { this.running = null })
    return this.running
  }

  private emit(next: BackupPushStatus): void {
    this.status = next
    try { this.deps.onStatus?.(next) } catch { /* a listener must not stop the push */ }
  }

  private async pass(): Promise<void> {
    if (this.stopped) return
    this.lastRun = Date.now()
    let next = PUSH_SAFETY_INTERVAL_MS
    try {
      this.emit({ ...this.status, state: 'pushing', error: undefined })
      let more = false
      for (let i = 0; i < MAX_CHUNKS_PER_PASS; i++) {
        if (this.stopped) throw new Stopped()
        const result = await this.push({ ...this.deps, storage: this.storage })
        if (result.optedOut) { this.emit({ state: 'off' }); return this.rest(next) }
        if (result.oversized) {
          this.emit({ ...this.status, state: 'full', error: 'A wallet record is too large for the backup service.' })
          return this.rest(next)
        }
        if (result.pushed > 0) this.status = { ...this.status, lastPushAt: Date.now() }
        // An empty read closes the window (windowClosed, pushed 0) and ends the pass.
        more = result.pushed > 0
        if (!more) break
        // Hand the thread back between chunks so wallet calls and the interface stay responsive.
        await new Promise<void>(resolve => this.set(resolve, 25))
      }
      this.failures = 0
      this.emit({ state: 'idle', ...(this.status.lastPushAt != null ? { lastPushAt: this.status.lastPushAt } : {}) })
      // Chunks left over: come back soon instead of waiting for the safety net.
      if (more) next = MIN_PUSH_INTERVAL_MS / 4
    } catch (error) {
      if (error instanceof Stopped || this.stopped) return
      this.failures++
      next = Math.min(MAX_BACKOFF_MS, 30_000 * 2 ** (this.failures - 1))
      this.emit({ ...this.status, state: 'error', error: describe(error) })
    }
    this.rest(next)
  }

  private rest(ms: number): void {
    this.schedule(ms)
  }
}

/** A short reason with no secret in it: only the error's code or message, never a key. */
function describe(error: unknown): string {
  if (error instanceof BackupHttpError) return `${error.code} (${error.status})`
  return (error instanceof Error ? error.message : String(error)).slice(0, 200)
}
