/**
 * What happens to a permission request before it is queued for a prompt
 * (PermissionQueueManager's callbacks, which every request reaches, from the HTTP bridge or
 * from inside the app):
 *
 * - `deny`: the app is blocked on this profile (blockedApps.ts). The request is denied through
 *   the permissions manager with its requestID, so the app's call is rejected at once
 *   (ERR_PERMISSION_DENIED) and no prompt shows.
 * - `grant-session`: the same request was approved "Until I lock" (sessionGrants.ts). It is
 *   granted ephemerally with no prompt. A grouped request without a spending limit whose items
 *   were all approved "Until I lock" is granted as a session again (its toolbox session ran out).
 * - `ask`: queued for a prompt as before. Protocol, basket and certificate requests are noted,
 *   so an "Until I lock" answer can be remembered.
 */
import { currentBlockScope, isBlockedNow } from './blockedApps'
import { groupSessionKeys, sessionGrants as defaultSessions, sessionKey, type SessionGrants, type SessionKind, type SessionRequest } from './sessionGrants'
import { hasDeviceGrant } from './deviceGrants'

export type GateKind = SessionKind | 'spending' | 'group' | 'counterparty'
export type GateDecision = 'deny' | 'grant-session' | 'ask'

export interface GateDeps {
  isBlocked: (originator: string | undefined) => boolean
  scope: () => string
  sessions: SessionGrants
  /** approvals kept on this computer when their token couldn't be saved (deviceGrants.ts) */
  onDevice?: (key: string) => boolean
}

const defaults: GateDeps = { isBlocked: isBlockedNow, scope: currentBlockScope, sessions: defaultSessions, onDevice: key => hasDeviceGrant(key) }

export function gatePermissionRequest (
  kind: GateKind,
  request: SessionRequest & { requestID: string; originator?: string; renewal?: boolean; permissions?: any },
  deps: GateDeps = defaults
): GateDecision {
  if (!request?.requestID) return 'ask'
  // (blocked first: blocking an app outranks anything remembered for it)
  if (deps.isBlocked(request.originator)) return 'deny'
  if (kind === 'protocol' || kind === 'basket' || kind === 'certificate') {
    const key = sessionKey(kind, request, deps.scope())
    if (key && (deps.sessions.has(key) || deps.onDevice?.(key))) return 'grant-session'
    deps.sessions.note(request.requestID, key)
  }
  if (kind === 'group' && request.permissions && !request.permissions.spendingAuthorization) {
    if (deps.sessions.hasAll(groupSessionKeys(request.permissions, request.originator, deps.scope()))) return 'grant-session'
  }
  return 'ask'
}
