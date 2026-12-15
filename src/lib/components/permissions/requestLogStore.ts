/**
 * The request log (requestLog.ts) for the open wallet: localStorage, and the identity key and
 * network PermissionQueueManager last built a permissions manager for.
 */
import {
  appendRequestLog, clearRequestLog, listRequestLog, REQUEST_LOG_CHANGED_EVENT,
  type LogScope, type LogStorage, type RememberedFor, type RequestDraft, type RequestLogEntry, type RequestOutcome,
} from './requestLog'

let scope: LogScope | null = null

/** Set when a wallet's permissions manager is built (PermissionQueueManager.createPermissionsManager). */
export function setRequestLogScope (next: LogScope | null | undefined): void {
  scope = next?.identityKey && next?.chain ? { identityKey: next.identityKey, chain: next.chain } : null
  announce()
}

export function currentRequestLogScope (): LogScope | null {
  return scope
}

function storage (): LogStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function announce (): void {
  try { window.dispatchEvent(new CustomEvent(REQUEST_LOG_CHANGED_EVENT)) } catch { /* no window (tests) */ }
}

/** Records an answered request for the open wallet. Never throws: the log must not break a prompt. */
export function recordRequestNow (draft: RequestDraft | null | undefined, outcome: RequestOutcome, duration?: RememberedFor): void {
  try {
    const store = storage()
    if (!store || !draft) return
    if (appendRequestLog(store, scope, draft, outcome, { duration })) announce()
  } catch (error) {
    console.debug('[requestLog] not recorded:', error)
  }
}

export function listRequestsNow (origin?: string): RequestLogEntry[] {
  const store = storage()
  return store ? listRequestLog(store, scope, { origin }) : []
}

export function clearRequestsNow (origin?: string): void {
  const store = storage()
  if (!store) return
  clearRequestLog(store, scope, { origin })
  announce()
}
