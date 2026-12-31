/**
 * "The wallet's database changed": the cue for a debounced backup push.
 *
 * Every wallet call from the interface or from an app ends in a storage method that goes
 * through `StorageElectronIPC` (`createAction`, `internalizeAction`, an `insert*`, an
 * `update*`, ...). That class announces each successful write here. The monitor worker
 * writes without it (a proof arriving, a status change); those reach the push through the
 * `tx-status-changed` window event and the scheduler's slow timer.
 *
 * The backup code's own storage adapter does not use that class, so a restore replaying
 * history never signals a change.
 */
type Listener = (identityKey: string, chain: string) => void

const listeners = new Set<Listener>()

/** Listen for changes; returns the function that stops listening. */
export function onWalletChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function noteWalletChanged(identityKey: string, chain: string): void {
  for (const listener of [...listeners]) {
    try { listener(identityKey, chain) } catch { /* a listener must not break a wallet call */ }
  }
}

/** Storage methods that change wallet data. Reads, height updates and lifecycle calls do not count. */
export function isMutatingStorageMethod(method: string): boolean {
  if (method === 'updateHeight' || method === 'destroy' || method === 'migrate') return false
  return /^(insert|update|delete)/.test(method) ||
    /^(createAction|processAction|internalizeAction|abortAction|relinquish|processSyncChunk)/.test(method)
}
