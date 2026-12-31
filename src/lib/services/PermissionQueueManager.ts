import { reviewRevocations } from './reviewedDebit'
/**
 * PermissionQueueManager — plain TypeScript class owning all permission queue logic.
 *
 * Extracted from WalletContext to eliminate:
 *  - Stale closures in group-gating effect (ESLint-disabled exhaustive-deps)
 *  - wasOriginallyFocused race condition (async isFocused inside setState)
 *  - permissionsManagerRef sync lag (separate useEffect to copy state into a ref)
 *
 * React integration: subscribe to 'snapshot' events and map to UI state.
 * Focus management: subscribe to 'focusNeeded' / 'focusReleasable' events.
 */

import {
  WalletPermissionsManager,
  PermissionRequest,
} from '@bsv/wallet-toolbox-client'
import { WalletInterface } from '@bsv/sdk'
import { EventEmittable } from './EventEmittable'
import { DEFAULT_PERMISSIONS_CONFIG, PermissionsConfig } from '../WalletContext'
import { ADMIN_ORIGINATOR } from '../config'
import {
  GroupPermissionRequest,
  CounterpartyPermissionRequest,
  GroupedPermissions,
} from '../types/GroupedPermissions'
import type {
  PermissionModuleContext,
  PermissionModuleDefinition,
  PermissionPromptHandler,
} from '../permissionModules/types'
import {
  createColorLinkageGrantPolicy,
  linkagePromptDescription,
  type ColorLinkageGrantPolicy,
  type LinkageRequest,
} from '../permissionModules/color/linkageGrant'
import { colorLinkageOverlayKeys } from '../permissionModules/color/overlayKeys'
import { bindOriginator } from '../permissionModules/color/bindOriginator'
import {
  markHttpBridgeSessionCancelled,
  normalizeBridgeOrigin,
  trackPermissionForHttpBridge,
} from './httpBridgeSession'
import { gatePermissionRequest, trustCovers, type GateKind } from '../components/permissions/requestGate'
import { siteTrust, trustGrantArgs, type SiteTrust } from '../components/permissions/siteTrust'
import { normalizeOrigin } from '../components/permissions/approvalHistory'
import { blockHost, currentBlockScope } from '../components/permissions/blockedApps'
import { EcpmSession, type EcpmWallet } from '../ecpm/ecpmSession'
import { sessionGrants, sessionKey, type SessionKind } from '../components/permissions/sessionGrants'
import { SESSION_GRANT_MS } from '../components/permissions/promptDuration'
import { draftFromRequest, grantOutcome, type AnswerMethod, type RequestDraft, type RequestOutcome } from '../components/permissions/requestLog'
import { recordRequestNow, setRequestLogScope } from '../components/permissions/requestLogStore'
import { isTrialTransferHost } from '../../../integrations/color-ttn/bridge'
import { tryAutoPay } from './autoPay/autoPayStore'

// ---- Internal types (mirrors WalletContext private types) ----

type GroupPhase = 'idle' | 'pending'

type GroupDecision = {
  allow: {
    protocols?: Set<string> | 'all'
    baskets?: Set<string>
    certificates?: Array<{ type: string; fields?: Set<string> }>
    spendingUpTo?: number
  }
}

type PermissionType = 'identity' | 'protocol' | 'renewal' | 'basket'

export type BasketAccessRequest = {
  requestID: string
  basket?: string
  originator: string
  reason?: string
  renewal?: boolean
}

export type CertificateAccessRequest = {
  requestID: string
  certificate?: {
    certType?: string
    fields?: Record<string, any>
    verifier?: string
  }
  originator: string
  reason?: string
  renewal?: boolean
}

export type ProtocolAccessRequest = {
  usageType?: string
  privileged?: boolean
  actionLabel?: { label: string; operation: 'apply' | 'list' }
  requestID: string
  protocolSecurityLevel: number
  protocolID: string
  counterparty?: string
  originator?: string
  description?: string
  renewal?: boolean
  type?: PermissionType
  /** A holder-send linkage request (D20): approve it with `approveColorLinkage`. */
  colorLinkage?: boolean
}

export type SpendingRequest = {
  requestID: string
  originator: string
  description?: string
  transactionAmount: number
  totalPastSpending: number
  amountPreviouslyAuthorized: number
  authorizationAmount: number
  renewal?: boolean
  lineItems: any[]
}

type DeferredBuffers = {
  basket: BasketAccessRequest[]
  certificate: CertificateAccessRequest[]
  protocol: ProtocolAccessRequest[]
  spending: SpendingRequest[]
  counterparty: CounterpartyPermissionRequest[]
}

export type QueueSnapshot = {
  basketRequests: BasketAccessRequest[]
  certificateRequests: CertificateAccessRequest[]
  protocolRequests: ProtocolAccessRequest[]
  spendingRequests: SpendingRequest[]
  groupPermissionRequests: GroupPermissionRequest[]
  counterpartyPermissionRequests: CounterpartyPermissionRequest[]
  groupPhase: GroupPhase
  permissionsConfig: PermissionsConfig
  enabledPermissionModules: string[]
}

type PermissionQueueEvents = {
  /** Emitted whenever any queue or config changes. React subscribes to re-render. */
  snapshot: QueueSnapshot
  /** Emitted when first request arrives in an empty queue. React must handle isFocused + onFocusRequested. */
  focusNeeded: void
  /**
   * Emitted when all queues drain to empty.
   * Payload: wasOriginallyFocused — if true, React should NOT relinquish focus.
   */
  focusReleasable: boolean
}

const GROUP_GRACE_MS = 20_000
/** Requests the request log remembers between arriving and being answered; the oldest go past this. */
const MAX_LOG_PENDING = 500

/** A request waiting for its answer, as the request log will record it. */
type LogPending = { draft: RequestDraft; sessionKey: string | null; override?: RequestOutcome | 'skip' }
const GROUP_COOLDOWN_MS = 5 * 60 * 1000
const PACT_COOLDOWN_MS = 5 * 60 * 1000

/**
 * `queue` with `requeued` appended, skipping any request already in it (same requestID).
 * Returns `queue` itself when there is nothing to add.
 */
export function mergeQueue<T extends { requestID: string }>(queue: T[], requeued: T[]): T[] {
  if (!requeued.length) return queue
  const ids = new Set(queue.map(r => r.requestID))
  const added: T[] = []
  for (const r of requeued) {
    if (ids.has(r.requestID)) continue
    ids.add(r.requestID)
    added.push(r)
  }
  return added.length ? [...queue, ...added] : queue
}

/**
 * The queue once the request a prompt answered is gone: `requestID` removed wherever it is
 * (the queue unchanged when it is no longer there), or the front request when no id is given.
 */
export function dropAnswered<T extends { requestID: string }>(queue: T[], requestID?: string): T[] {
  if (requestID === undefined) return queue.slice(1)
  return queue.some(r => r.requestID === requestID) ? queue.filter(r => r.requestID !== requestID) : queue
}

export class PermissionQueueManager extends EventEmittable<PermissionQueueEvents> {
  readonly ecpmSession = new EcpmSession(() => this._permissionsManager)

  // ---- Queue state (previously useState) ----
  private _basketRequests: BasketAccessRequest[] = []
  private _certificateRequests: CertificateAccessRequest[] = []
  private _protocolRequests: ProtocolAccessRequest[] = []
  private _spendingRequests: SpendingRequest[] = []
  private _groupRequests: GroupPermissionRequest[] = []
  private _counterpartyRequests: CounterpartyPermissionRequest[] = []

  // ---- Group phase state machine (previously useState + refs) ----
  private _groupPhase: GroupPhase = 'idle'
  private _deferred: DeferredBuffers = { basket: [], certificate: [], protocol: [], spending: [], counterparty: [] }
  private _groupDecision: GroupDecision | null = null
  private _groupTimer: number | null = null

  // ---- Cooldown tracking (previously useRefs) ----
  private _groupRequestCooldownKeyById = new Map<string, string>()
  private _groupCooldownUntil: Record<string, number> = {}
  private _pactCooldownUntil: Record<string, number> = {}

  // ---- Focus tracking (previously wasOriginallyFocused useState) ----
  private _wasOriginallyFocused = false

  // ---- Guard against spurious focus-release on mount ----
  private _hadCounterpartyRequest = false

  // ---- Group focus request deduplication ----
  private _pendingGroupFocusRequestId: string | null = null
  private _groupDidRequestFocus = false

  // ---- Live permissions manager (replaces permissionsManagerRef + sync useEffect) ----
  private _permissionsManager: any = null

  // ---- Configuration ----
  permissionsConfig: PermissionsConfig = DEFAULT_PERMISSIONS_CONFIG
  adminOriginator: string = ADMIN_ORIGINATOR
  enabledPermissionModules: string[] = []

  // ---- Permission module support ----
  private _getPermissionModuleById: ((id: string) => any) | null = null
  private _promptHandlers: Map<string, PermissionPromptHandler> = new Map()
  /** Modules built for the current wallet, disposed on rebuild and close. */
  private _permissionModuleInstances: Array<{ definition: PermissionModuleDefinition; module: unknown }> = []

  // ---- Holder-send linkage grants (D20) ----
  private _linkagePolicy: ColorLinkageGrantPolicy = createColorLinkageGrantPolicy({ overlayKeys: () => [] })
  /** Queued `Mandala token sending` requests by requestID. */
  private _colorLinkageRequests = new Map<string, LinkageRequest>()
  /** Bumped by disposePermissionModules(); an approval that spans it grants nothing. */
  private _linkageGeneration = 0
  /** Request log (components/permissions/requestLog.ts): requests waiting for an answer, by requestID. */
  private _logPending = new Map<string, LogPending>()

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------

  /**
   * `null` closes the wallet: the modules built for it are disposed (timers,
   * listeners and grants), so every close path releases them.
   */
  setPermissionsManager(pm: any) {
    this._permissionsManager = pm
    if (pm === null) this.disposePermissionModules()
  }

  /**
   * Disposes every module built by createPermissionsManager exactly once and
   * drops the linkage grants and pending linkage requests. Idempotent; a
   * module whose dispose throws is logged and the rest are still disposed.
   */
  disposePermissionModules(): void {
    this.ecpmSession.dispose()
    const instances = this._permissionModuleInstances
    this._permissionModuleInstances = []
    this._linkageGeneration++
    this._linkagePolicy.clear()
    this._colorLinkageRequests.clear()
    for (const { definition, module } of instances) {
      try {
        definition.dispose?.(module)
      } catch (error) {
        console.error(`[PermissionQueueManager] disposing permission module ${definition.id} failed:`, error)
      }
    }
  }

  /**
   * The user approved a `Mandala token sending` prompt. Grants it ephemerally,
   * records the linkage grant for its family, then grants (ephemerally, no
   * prompt) every queued request of the same originator the grant now covers.
   * The approved item stays queued: the prompt advances the queue itself.
   */
  async approveColorLinkage(requestID: string): Promise<void> {
    const request = this._colorLinkageRequests.get(requestID)
    if (!request) throw new Error('Not a Mandala token sending request')
    // Removed before the first await: a double-click approves once.
    this._colorLinkageRequests.delete(requestID)
    const pm = this._permissionsManager
    if (!pm) throw new Error('Not a Mandala token sending request')
    const generation = this._linkageGeneration
    const policy = this._linkagePolicy

    await pm.grantPermission({ requestID, ephemeral: true })
    // The wallet was rebuilt or closed while granting: its grants are gone.
    if (generation !== this._linkageGeneration || pm !== this._permissionsManager) return
    policy.grant(request)

    const covered: string[] = []
    for (const [id, r] of this._colorLinkageRequests) {
      if (r.originator === request.originator && policy.live(r)) covered.push(id)
    }
    if (covered.length === 0) return
    for (const id of covered) this._colorLinkageRequests.delete(id)
    this._removeRequestIdsFromQueues(new Set(covered))
    this._emitSnapshot()
    if (this._allQueuesEmpty()) this.emit('focusReleasable', this._wasOriginallyFocused)
    for (const id of covered) {
      try {
        await pm.grantPermission({ requestID: id, ephemeral: true })
      } catch {
        // Already answered or cancelled (e.g. the app went away).
      }
    }
  }

  /**
   * Replace the current permissions config. Updates three things:
   *   1. The queue's `permissionsConfig` (snapshot/UI source).
   *   2. The live `WalletPermissionsManager.config` so subsequent BRC-100
   *      requests honor the new flags without rebuilding the wallet —
   *      `WalletPermissionsManager` reads `this.config.seek*` on every call.
   *      `permissionModules` are preserved from the existing config.
   *   3. Emits a snapshot so `useSyncExternalStore` consumers re-render.
   *
   * Persistence to `localStorage` is the caller's responsibility (the React
   * adapter writes `permissionsConfig` to localStorage so the value survives
   * reloads). The queue stays storage-agnostic.
   */
  setPermissionsConfig(config: PermissionsConfig) {
    this.permissionsConfig = config
    if (this._permissionsManager) {
      const existingModules = this._permissionsManager.config?.permissionModules
      this._permissionsManager.config = {
        ...config,
        permissionModules: existingModules,
      }
    }
    this._emitSnapshot()
  }

  setPermissionsModuleHelpers(
    getById: (id: string) => any,
    promptHandlers: Map<string, PermissionPromptHandler>
  ) {
    this._getPermissionModuleById = getById
    this._promptHandlers = promptHandlers
  }

  /** Called by React adapter after handling focusNeeded event. */
  setWasOriginallyFocused(focused: boolean) {
    this._wasOriginallyFocused = focused
  }

  /**
   * HTTP client abandoned an in-flight wallet call. Deny any permission prompts
   * associated with that bridge request so the modal does not outlive the caller.
   */
  async cancelHttpBridgeRequest(requestId: number): Promise<void> {
    const session = markHttpBridgeSessionCancelled(requestId)
    if (!session) return

    const ids = new Set(session.permissionIds)
    // Also catch prompts already in the UI queues for this originator that may
    // not have been tracked (e.g. race before session association).
    for (const id of this._collectRequestIdsForOrigin(session.origin)) {
      ids.add(id)
    }

    if (ids.size === 0) return

    console.warn(
      `[PermissionQueue] cancelling ${ids.size} permission request(s) for abandoned HTTP request_id=${requestId}`
    )

    for (const requestID of ids) {
      this._logAs(requestID, 'cancelled')
      await this._denyPermissionRequest(requestID)
    }
    this._removeRequestIdsFromQueues(ids)
    this._emitSnapshot()
    if (this._allQueuesEmpty()) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
  }

  getSnapshot(): QueueSnapshot {
    return {
      basketRequests: this._basketRequests,
      certificateRequests: this._certificateRequests,
      protocolRequests: this._protocolRequests,
      spendingRequests: this._spendingRequests,
      groupPermissionRequests: this._groupRequests,
      counterpartyPermissionRequests: this._counterpartyRequests,
      groupPhase: this._groupPhase,
      permissionsConfig: this.permissionsConfig,
      enabledPermissionModules: this.enabledPermissionModules,
    }
  }

  // ------------------------------------------------------------------
  // Cooldown helpers
  // ------------------------------------------------------------------

  private _normalizeOriginator(o: string) {
    return o.replace(/^https?:\/\//, '')
  }

  private _getGroupCooldownKey(originator: string, permissions?: GroupedPermissions): string {
    const norm = this._normalizeOriginator(originator)
    const protocolPermissions = permissions?.protocolPermissions ?? []
    const hasOnlyProtocols =
      !!protocolPermissions.length &&
      !(permissions?.basketAccess?.length) &&
      !(permissions?.certificateAccess?.length) &&
      !permissions?.spendingAuthorization

    if (!hasOnlyProtocols) return norm

    const allLevel2 = protocolPermissions.every(p => (p.protocolID?.[0] ?? 0) === 2)
    if (!allLevel2) return norm

    const cps = new Set(protocolPermissions.map(p => p.counterparty ?? 'self'))
    if (cps.size !== 1) return norm

    const counterparty = protocolPermissions[0]?.counterparty ?? 'self'
    return `${norm}|${counterparty}`
  }

  private _isGroupCooldownActive(key: string): boolean {
    return Date.now() < (this._groupCooldownUntil[key] ?? 0)
  }

  private _startGroupCooldown(key: string) {
    this._groupCooldownUntil[key] = Date.now() + GROUP_COOLDOWN_MS
  }

  private _isPactCooldownActive(key: string): boolean {
    return Date.now() < (this._pactCooldownUntil[key] ?? 0)
  }

  startPactCooldownForCounterparty(originator: string, counterparty: string) {
    const key = `${this._normalizeOriginator(originator)}|${counterparty}`
    this._pactCooldownUntil[key] = Date.now() + PACT_COOLDOWN_MS
  }

  // ------------------------------------------------------------------
  // Group phase state machine (replaces Effect 5 in WalletContext)
  // ------------------------------------------------------------------

  /** Enter group-pending mode: stash live queues to deferred, clear them, start grace timer. */
  private _enterGroupPending() {
    if (this._groupPhase === 'pending') return

    this._groupPhase = 'pending'

    // Move live requests to deferred buffers
    this._deferred = {
      basket: [...this._deferred.basket, ...this._basketRequests],
      certificate: [...this._deferred.certificate, ...this._certificateRequests],
      protocol: [...this._deferred.protocol, ...this._protocolRequests],
      spending: [...this._deferred.spending, ...this._spendingRequests],
      counterparty: [...this._deferred.counterparty, ...this._counterpartyRequests],
    }

    // Clear live queues (modals will be closed by React via snapshot)
    this._basketRequests = []
    this._certificateRequests = []
    this._protocolRequests = []
    this._spendingRequests = []
    this._counterpartyRequests = []

    // Start grace timer
    if (this._groupTimer !== null) window.clearTimeout(this._groupTimer)
    this._groupTimer = window.setTimeout(() => {
      this._releaseDeferredAfterGroup(null)
    }, GROUP_GRACE_MS)

    this._emitSnapshot()
  }

  private _isCoveredByDecision(d: GroupDecision | null, req: any): boolean {
    if (!d) return false
    if ('basket' in req) {
      return !!d.allow.baskets && !!req.basket && d.allow.baskets.has(req.basket)
    }
    if ('certificateType' in req || 'type' in req) {
      const type = (req.certificateType ?? req.type) as string | undefined
      const fields = new Set<string>(req.fieldsArray ?? req.fields ?? [])
      if (!type) return false
      const rule = d.allow.certificates?.find(c => c.type === type)
      if (!rule) return false
      if (!rule.fields || rule.fields.size === 0) return true
      for (const f of fields) if (!rule.fields.has(f)) return false
      return true
    }
    if ('protocolID' in req) {
      if (d.allow.protocols === 'all') return true
      if (!(d.allow.protocols instanceof Set)) return false
      const key = req.protocolSecurityLevel === 2
        ? `${req.protocolID}|${req.counterparty ?? 'self'}`
        : req.protocolID
      return d.allow.protocols.has(key)
    }
    if ('authorizationAmount' in req) {
      return d.allow.spendingUpTo != null && req.authorizationAmount <= (d.allow.spendingUpTo as number)
    }
    return false
  }

  private _decisionFromGranted(granted: any): GroupDecision {
    const protocols = (() => {
      const arr = granted?.protocolPermissions ?? granted?.protocols ?? []
      const names = new Set<string>()
      for (const p of arr) {
        const id = p?.protocolID
        if (Array.isArray(id) && id.length > 1 && typeof id[1] === 'string') {
          const sec = id[0]
          const name = id[1]
          const counterparty = p?.counterparty ?? 'self'
          const key = sec === 2 ? `${name}|${counterparty}` : name
          names.add(key)
        } else if (typeof id === 'string') names.add(id)
        else if (typeof p?.name === 'string') names.add(p.name)
      }
      return names
    })()
    const baskets = (() => {
      const arr = granted?.basketAccess ?? granted?.baskets ?? []
      const set = new Set<string>()
      for (const b of arr) {
        if (typeof b === 'string') set.add(b)
        else if (typeof b?.basket === 'string') set.add(b.basket)
      }
      return set
    })()
    const certificates = (() => {
      const arr = granted?.certificateAccess ?? granted?.certificates ?? []
      const out: Array<{ type: string; fields?: Set<string> }> = []
      for (const c of arr) {
        const type = c?.type ?? c?.certificateType
        if (typeof type === 'string') {
          const fields = new Set<string>((c?.fields ?? []).filter((x: any) => typeof x === 'string'))
          out.push({ type, fields: fields.size ? fields : undefined })
        }
      }
      return out
    })()
    const spendingUpTo = (() => {
      const s = granted?.spendingAuthorization ?? granted?.spending ?? null
      if (!s) return undefined
      if (typeof s === 'number') return s
      if (typeof s?.satoshis === 'number') return s.satoshis
      return undefined
    })()
    return { allow: { protocols, baskets, certificates, spendingUpTo } }
  }

  private async _releaseDeferredAfterGroup(decision: GroupDecision | null) {
    if (this._groupTimer !== null) {
      window.clearTimeout(this._groupTimer)
      this._groupTimer = null
    }
    this._groupDecision = decision

    const requeue: DeferredBuffers = { basket: [], certificate: [], protocol: [], spending: [], counterparty: [] }

    const maybeHandle = (list: any[], key: keyof DeferredBuffers) => {
      for (const r of list) {
        if (!this._isCoveredByDecision(decision, r)) {
          (requeue as any)[key].push(r)
        }
      }
    }

    maybeHandle(this._deferred.basket, 'basket')
    maybeHandle(this._deferred.certificate, 'certificate')
    maybeHandle(this._deferred.protocol, 'protocol')
    maybeHandle(this._deferred.spending, 'spending')
    maybeHandle(this._deferred.counterparty, 'counterparty')

    this._deferred = { basket: [], certificate: [], protocol: [], spending: [], counterparty: [] }
    this._groupPhase = 'idle'

    // Re-queue uncovered items after anything already queued: replacing the queue would drop
    // requests that are waiting for an answer, leaving their callers hanging for good.
    this._basketRequests = mergeQueue(this._basketRequests, requeue.basket)
    this._certificateRequests = mergeQueue(this._certificateRequests, requeue.certificate)
    this._protocolRequests = mergeQueue(this._protocolRequests, requeue.protocol)
    this._spendingRequests = mergeQueue(this._spendingRequests, requeue.spending)
    if (requeue.counterparty.length) {
      this._counterpartyRequests = mergeQueue(this._counterpartyRequests, requeue.counterparty)
      this._hadCounterpartyRequest = true
    }

    this._emitSnapshot()
  }

  // ------------------------------------------------------------------
  // Advance queue functions (previously inline functions in WalletContext)
  //
  // Each takes the requestID the prompt answered and removes that request only, wherever it
  // is: if the front request left the queue while the answer was in flight (its client went
  // away), dropping the front would drop the next request unanswered. Without an id the
  // front request is dropped, as before.
  // ------------------------------------------------------------------

  advanceBasketQueue(requestID?: string) {
    this._basketRequests = dropAnswered(this._basketRequests, requestID)
    if (this._basketRequests.length === 0) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
    this._emitSnapshot()
  }

  advanceCertificateQueue(requestID?: string) {
    this._certificateRequests = dropAnswered(this._certificateRequests, requestID)
    if (this._certificateRequests.length === 0) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
    this._emitSnapshot()
  }

  advanceProtocolQueue(requestID?: string) {
    this._protocolRequests = dropAnswered(this._protocolRequests, requestID)
    if (this._protocolRequests.length === 0) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
    this._emitSnapshot()
  }

  advanceSpendingQueue(requestID?: string) {
    this._spendingRequests = dropAnswered(this._spendingRequests, requestID)
    if (this._spendingRequests.length === 0) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
    this._emitSnapshot()
  }

  advanceGroupQueue(requestID?: string) {
    this._groupRequests = dropAnswered(this._groupRequests, requestID)
    if (this._groupRequests.length === 0) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
    this._emitSnapshot()
  }

  advanceCounterpartyPermissionQueue(requestID?: string) {
    this._counterpartyRequests = dropAnswered(this._counterpartyRequests, requestID)
    if (this._counterpartyRequests.length === 0 && this._hadCounterpartyRequest) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
    this._emitSnapshot()
  }

  // ------------------------------------------------------------------
  // Auto-dismiss during cooldown (replaces Effect 15 in WalletContext)
  // ------------------------------------------------------------------

  /** Call this whenever groupPermissionRequests changes to check for cooldown dismissal. */
  checkGroupCooldownDismissal() {
    const current = this._groupRequests[0]
    if (!current) return
    const cooldownKey = this._getGroupCooldownKey(current.originator, current.permissions)
    if (!this._isGroupCooldownActive(cooldownKey)) return

    this._logAs(current.requestID, 'skip')
    ;(async () => {
      try {
        await (this._permissionsManager as any)?.dismissGroupedPermission?.(current.requestID)
      } catch (error) {
        console.debug('Failed to dismiss grouped permission during cooldown:', error)
      } finally {
        this._groupRequestCooldownKeyById.delete(current.requestID)
        this.advanceGroupQueue(current.requestID)
      }
    })()
  }

  // ------------------------------------------------------------------
  // HTTP bridge cancellation helpers
  // ------------------------------------------------------------------

  /**
   * Returns false when the HTTP client is already gone — permission is denied
   * immediately and must not be queued for UI.
   */
  private _acceptPermissionForHttpBridge(requestID: string, originator?: string): boolean {
    const decision = trackPermissionForHttpBridge(requestID, originator)
    if (decision === 'auto-deny') {
      void this._denyPermissionRequest(requestID)
      return false
    }
    return true
  }

  /**
   * Blocked apps and "Until I lock" approvals (components/permissions/requestGate.ts): false
   * when the request was answered here and must not be queued. A blocked app's request is
   * denied with its requestID, so the app's call is rejected rather than left waiting.
   */
  private _gate(kind: GateKind, request: any): boolean {
    const decision = gatePermissionRequest(kind, request)
    const draft = draftFromRequest(kind, request)
    if (decision === 'deny') {
      recordRequestNow(draft, 'blocked')
      void this._denyPermissionRequest(request.requestID)
      return false
    }
    if (decision === 'grant-trusted') {
      const trust = siteTrust.get(currentBlockScope(), request.originator)
      const pm = this._permissionsManager as any
      if (!trust || !pm) return true
      recordRequestNow(draft, 'auto')
      Promise.resolve()
        .then(() => this._grantTrusted(kind, request, trust))
        .catch((error: unknown) => console.warn('[PermissionQueue] trusted grant failed:', error))
      return false
    }
    if (decision === 'grant-session') {
      recordRequestNow(draft, 'auto')
      const pm = this._permissionsManager as any
      if (!pm) return true
      Promise.resolve()
        .then(() => kind === 'group'
          ? pm.grantGroupedPermission({ requestID: request.requestID, granted: request.permissions, sessionDurationMs: SESSION_GRANT_MS })
          : pm.grantPermission({ requestID: request.requestID, ephemeral: true }))
        .catch((error: unknown) => {
          // Answer the request anyway, so the app's call is rejected rather than left waiting.
          console.warn('[PermissionQueue] session grant failed, denying instead:', error)
          return this._denyPermissionRequest(request.requestID)
        })
      return false
    }
    if (draft && request?.requestID) {
      const session = kind === 'protocol' || kind === 'basket' || kind === 'certificate'
        ? sessionKey(kind as SessionKind, request, currentBlockScope())
        : null
      this._logPending.delete(request.requestID)
      this._logPending.set(request.requestID, { draft, sessionKey: session })
      if (this._logPending.size > MAX_LOG_PENDING) this._logPending.delete(this._logPending.keys().next().value as string)
    }
    return true
  }

  /** A request "All from this site" answers, granted as its prompt would for that duration. */
  private _grantTrusted(kind: GateKind, request: any, trust: SiteTrust): Promise<unknown> {
    const pm = this._permissionsManager as any
    if (kind === 'group') {
      return pm.grantGroupedPermission({
        requestID: request.requestID,
        granted: request.permissions,
        ...(trust.duration === 'session' ? { sessionDurationMs: SESSION_GRANT_MS } : { expiry: trust.duration === 'days30' ? Math.floor(trust.until / 1000) : 0 }),
      })
    }
    return pm.grantPermission({ requestID: request.requestID, ...trustGrantArgs(trust) })
  }

  /**
   * "All from this site" was just ticked: the site's other waiting requests it covers (keys and
   * saved data; never payments, protected keys or the request on screen, `except`) are granted
   * the same way and leave the queue.
   */
  grantTrustedWaiting(originator: string, except?: string): number {
    const host = blockHost(normalizeOrigin(originator))
    const trust = siteTrust.get(currentBlockScope(), originator)
    if (!host || !trust || !this._permissionsManager) return 0
    const same = (r: { requestID: string; originator?: string }) => r.requestID !== except && blockHost(normalizeOrigin(r.originator)) === host
    const picked: Array<{ kind: GateKind; request: any }> = []
    for (const r of [...this._protocolRequests, ...this._deferred.protocol]) {
      if (same(r) && !r.colorLinkage && trustCovers('protocol', r)) picked.push({ kind: 'protocol', request: r })
    }
    for (const r of [...this._basketRequests, ...this._deferred.basket]) {
      if (same(r)) picked.push({ kind: 'basket', request: r })
    }
    if (!picked.length) return 0
    const ids = new Set(picked.map(p => p.request.requestID))
    for (const id of ids) this._logAs(id, 'auto')
    for (const p of picked) {
      void Promise.resolve()
        .then(() => this._grantTrusted(p.kind, p.request, trust))
        .catch((error: unknown) => console.warn('[PermissionQueue] trusted grant failed:', error))
    }
    this._removeRequestIdsFromQueues(ids)
    this._emitSnapshot()
    if (this._allQueuesEmpty()) this.emit('focusReleasable', this._wasOriginallyFocused)
    return ids.size
  }

  /**
   * Auto-pay (services/autoPay): a small payment that passes every check goes out without a
   * prompt, granted exactly as "Just this payment" is (ephemeral, so no monthly limit is set or
   * raised). Logged as auto-paid. True when it was answered here and must not be queued.
   */
  private _autoPay(args: PermissionRequest & { requestID: string }): boolean {
    const pm = this._permissionsManager as any
    if (!pm) return false
    const { requestID, spending } = args
    const satoshis = Number((spending as any)?.satoshis)
    // Packaged TTN transfer screens always review costs. The token module
    // separately confirms the funded recipient, even with a spending grant.
    if (isTrialTransferHost(args.originator)) return false
    if (!tryAutoPay(args as any).pay) return false
    this._logAs(requestID, 'autopaid')
    Promise.resolve()
      .then(() => pm.grantPermission({ requestID, ephemeral: true, amount: satoshis }))
      .catch((error: unknown) => {
        // Answer the request anyway, so the app's call is rejected rather than left waiting.
        // The ledger keeps the payment: it may count a little more than was paid, never less.
        console.warn('[PermissionQueue] auto-pay grant failed, denying instead:', error)
        return this._denyPermissionRequest(requestID)
      })
    return true
  }

  /**
   * Request log: how a request still waiting will read once it is answered, whatever the answer
   * call says (`skip`: not logged, e.g. a repeat dismissed during a cooldown).
   */
  private _logAs(requestID: string, outcome: RequestOutcome | 'skip'): void {
    const pending = this._logPending.get(requestID)
    if (!pending) return
    if (outcome === 'skip') this._logPending.delete(requestID)
    else pending.override = outcome
  }

  /** Request log: the permissions manager was told the answer to `requestID`. Logged once per request. */
  private _logAnswer(requestID: string | undefined, method: AnswerMethod, params: any): void {
    if (!requestID) return
    const pending = this._logPending.get(requestID)
    if (!pending) return
    this._logPending.delete(requestID)
    if (pending.override === 'skip') return
    if (pending.override) {
      recordRequestNow(pending.draft, pending.override)
      return
    }
    const session = method === 'grant' && !!params?.ephemeral && sessionGrants.has(pending.sessionKey)
    const { outcome, duration } = grantOutcome(method, params, { session })
    recordRequestNow(pending.draft, outcome, duration)
  }

  /**
   * "Deny and block": denies every waiting request from `originator` (on screen, queued, or held
   * back behind a grouped request) and takes them out of the queues. Matched by host, as blocks are.
   */
  async denyAllFromOrigin(originator: string): Promise<void> {
    const host = blockHost(originator)
    if (!host) return
    const match = (o?: string) => blockHost(normalizeOrigin(o)) === host
    const ids = new Set<string>()
    const lists: Array<Array<{ requestID: string; originator?: string }>> = [
      this._basketRequests, this._certificateRequests, this._protocolRequests, this._spendingRequests,
      this._groupRequests, this._counterpartyRequests,
      this._deferred.basket, this._deferred.certificate, this._deferred.protocol, this._deferred.spending, this._deferred.counterparty,
    ]
    for (const list of lists) for (const r of list) if (match(r.originator)) ids.add(r.requestID)
    if (ids.size === 0) return
    for (const requestID of ids) this._logAs(requestID, 'blocked')
    for (const requestID of ids) await this._denyPermissionRequest(requestID)
    this._removeRequestIdsFromQueues(ids)
    this._emitSnapshot()
    if (this._allQueuesEmpty()) {
      this.emit('focusReleasable', this._wasOriginallyFocused)
    }
  }

  private async _denyPermissionRequest(requestID: string): Promise<void> {
    const pm = this._permissionsManager as any
    if (!pm) return

    const attempts = [
      () => pm.denyPermission?.(requestID),
      () => pm.denyGroupedPermission?.(requestID),
      () => pm.denyCounterpartyPermission?.(requestID),
    ]

    for (const attempt of attempts) {
      try {
        await attempt()
        return
      } catch {
        // Try next API shape; request may already be settled.
      }
    }
  }

  private _collectRequestIdsForOrigin(normalizedOrigin: string): string[] {
    const match = (originator?: string) =>
      normalizeBridgeOrigin(originator || '') === normalizedOrigin

    const ids: string[] = []
    for (const r of this._basketRequests) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._certificateRequests) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._protocolRequests) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._spendingRequests) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._groupRequests) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._counterpartyRequests) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._deferred.basket) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._deferred.certificate) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._deferred.protocol) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._deferred.spending) if (match(r.originator)) ids.push(r.requestID)
    for (const r of this._deferred.counterparty) if (match(r.originator)) ids.push(r.requestID)
    return ids
  }

  private _removeRequestIdsFromQueues(ids: Set<string>): void {
    const keep = <T extends { requestID: string }>(list: T[]) =>
      list.filter((r) => !ids.has(r.requestID))

    this._basketRequests = keep(this._basketRequests)
    this._certificateRequests = keep(this._certificateRequests)
    this._protocolRequests = keep(this._protocolRequests)
    this._spendingRequests = keep(this._spendingRequests)
    this._groupRequests = keep(this._groupRequests)
    this._counterpartyRequests = keep(this._counterpartyRequests)
    this._deferred = {
      basket: keep(this._deferred.basket),
      certificate: keep(this._deferred.certificate),
      protocol: keep(this._deferred.protocol),
      spending: keep(this._deferred.spending),
      counterparty: keep(this._deferred.counterparty),
    }

    for (const id of ids) {
      this._groupRequestCooldownKeyById.delete(id)
      this._colorLinkageRequests.delete(id)
    }

    // If group queue drained mid-pending, release deferred items.
    if (this._groupPhase === 'pending' && this._groupRequests.length === 0) {
      void this._releaseDeferredAfterGroup(null)
    }
  }

  private _allQueuesEmpty(): boolean {
    return (
      this._basketRequests.length === 0 &&
      this._certificateRequests.length === 0 &&
      this._protocolRequests.length === 0 &&
      this._spendingRequests.length === 0 &&
      this._groupRequests.length === 0 &&
      this._counterpartyRequests.length === 0
    )
  }

  // ------------------------------------------------------------------
  // Permission callbacks (bound to WalletPermissionsManager)
  // ------------------------------------------------------------------

  /** Basket access callback — bound by createPermissionsManager. */
  readonly basketAccessCallback = (incomingRequest: PermissionRequest & {
    requestID: string
    basket?: string
    originator: string
    reason?: string
    renewal?: boolean
  }) => {
    if (!incomingRequest?.requestID) return
    if (!this._acceptPermissionForHttpBridge(incomingRequest.requestID, incomingRequest.originator)) {
      return
    }
    if (!this._gate('basket', incomingRequest)) return

    if (this._groupPhase === 'pending') {
      this._deferred.basket.push({
        requestID: incomingRequest.requestID,
        basket: incomingRequest.basket,
        originator: incomingRequest.originator,
        reason: incomingRequest.reason,
        renewal: incomingRequest.renewal,
      })
      return
    }

    const wasEmpty = this._basketRequests.length === 0
    this._basketRequests = [
      ...this._basketRequests,
      {
        requestID: incomingRequest.requestID,
        basket: incomingRequest.basket,
        originator: incomingRequest.originator,
        reason: incomingRequest.reason,
        renewal: incomingRequest.renewal,
      },
    ]

    if (wasEmpty) this.emit('focusNeeded')
    this._emitSnapshot()
  }

  /** Certificate access callback — bound by createPermissionsManager. */
  readonly certificateAccessCallback = (incomingRequest: PermissionRequest & {
    requestID: string
    certificate?: { certType?: string; fields?: Record<string, any>; verifier?: string }
    originator: string
    reason?: string
    renewal?: boolean
  }) => {
    if (!incomingRequest?.requestID) return
    if (!this._acceptPermissionForHttpBridge(incomingRequest.requestID, incomingRequest.originator)) {
      return
    }
    if (!this._gate('certificate', incomingRequest)) return

    if (this._groupPhase === 'pending') {
      const certificate = incomingRequest.certificate as any
      this._deferred.certificate.push({
        requestID: incomingRequest.requestID,
        originator: incomingRequest.originator,
        verifierPublicKey: certificate?.verifier || '',
        certificateType: certificate?.certType || '',
        fieldsArray: Object.keys(certificate?.fields || {}),
        description: incomingRequest.reason,
        renewal: incomingRequest.renewal,
      } as any)
      return
    }

    const certificate = incomingRequest.certificate as any
    const wasEmpty = this._certificateRequests.length === 0
    this._certificateRequests = [
      ...this._certificateRequests,
      {
        requestID: incomingRequest.requestID,
        originator: incomingRequest.originator,
        verifierPublicKey: certificate?.verifier || '',
        certificateType: certificate?.certType || '',
        fieldsArray: Object.keys(certificate?.fields || {}),
        description: incomingRequest.reason,
        renewal: incomingRequest.renewal,
      } as any,
    ]

    if (wasEmpty) this.emit('focusNeeded')
    this._emitSnapshot()
  }

  /** Protocol permission callback — bound by createPermissionsManager. */
  readonly protocolPermissionCallback = (args: PermissionRequest & { requestID: string }): Promise<void> => {
    const { requestID, counterparty, originator, reason, renewal, protocolID } = args

    if (!requestID || !protocolID) return Promise.resolve()
    if (!this._acceptPermissionForHttpBridge(requestID, originator)) {
      return Promise.resolve()
    }
    if (!this._gate('protocol', args)) return Promise.resolve()

    // Holder-send linkage toward a configured Mandala overlay (D20).
    const linkage: LinkageRequest = { originator, protocolID: protocolID as [number, string], counterparty }
    if (this._linkagePolicy.matches(linkage)) {
      const pm = this._permissionsManager
      if (pm && this._linkagePolicy.live(linkage)) {
        this._logAs(requestID, 'auto')
        return Promise.resolve()
          .then(() => pm.grantPermission({ requestID, ephemeral: true }))
          .then(
            () => undefined,
            (error: unknown) => {
              // Not this manager's request (a rebuild raced it): let the user answer it.
              const pending = this._logPending.get(requestID)
              if (pending) delete pending.override
              console.warn('[PermissionQueue] linkage grant failed, prompting instead:', error)
              this._queueProtocolRequest(args, linkage)
            }
          )
      }
      this._queueProtocolRequest(args, linkage)
      return Promise.resolve()
    }

    this._queueProtocolRequest(args)
    return Promise.resolve()
  }

  private _queueProtocolRequest(args: PermissionRequest & { requestID: string }, linkage?: LinkageRequest): void {
    const { requestID, counterparty, originator, reason, renewal, protocolID } = args
    const [protocolSecurityLevel, protocolNameString] = protocolID as any

    let permissionType: PermissionType = 'protocol'
    if (protocolNameString === 'identity resolution') {
      permissionType = 'identity'
    } else if (renewal) {
      permissionType = 'renewal'
    } else if (protocolNameString.includes('basket')) {
      permissionType = 'basket'
    }

    const newItem: ProtocolAccessRequest = {
      requestID,
      protocolSecurityLevel,
      protocolID: protocolNameString,
      counterparty,
      originator,
      usageType: args.usageType,
      privileged: args.privileged,
      actionLabel: args.actionLabel,
      description: reason,
      renewal,
      type: permissionType,
    }
    if (linkage) {
      newItem.colorLinkage = true
      newItem.description = linkagePromptDescription(linkage)
      this._colorLinkageRequests.set(requestID, linkage)
    }

    if (this._groupPhase === 'pending') {
      this._deferred.protocol.push(newItem)
      return
    }

    const wasEmpty = this._protocolRequests.length === 0
    this._protocolRequests = [...this._protocolRequests, newItem]
    if (wasEmpty) this.emit('focusNeeded')
    this._emitSnapshot()
  }

  /** Spending authorization callback — bound by createPermissionsManager. */
  readonly spendingAuthorizationCallback = async (args: PermissionRequest & { requestID: string }): Promise<void> => {
    const { requestID, originator, reason, renewal, spending } = args

    if (!requestID || !spending) return
    if (!this._acceptPermissionForHttpBridge(requestID, originator)) {
      return
    }
    if (!this._gate('spending', args)) return
    if (this._autoPay(args)) return

    let { satoshis, lineItems } = spending as any
    if (!lineItems) lineItems = []

    const newItem: SpendingRequest = {
      requestID,
      originator,
      description: reason,
      transactionAmount: 0,
      totalPastSpending: 0,
      amountPreviouslyAuthorized: 0,
      authorizationAmount: satoshis,
      renewal,
      lineItems,
    }

    if (this._groupPhase === 'pending') {
      this._deferred.spending.push(newItem)
      return
    }

    return new Promise<void>(resolve => {
      const wasEmpty = this._spendingRequests.length === 0
      this._spendingRequests = [...this._spendingRequests, newItem]
      if (wasEmpty) this.emit('focusNeeded')
      this._emitSnapshot()
      resolve()
    })
  }

  /** Group permission callback — bound by createPermissionsManager. */
  readonly groupPermissionCallback = async (args: {
    requestID: string
    permissions: GroupedPermissions
    originator: string
    reason?: string
  }): Promise<void> => {
    const { requestID, originator, permissions } = args

    if (!requestID || !permissions) return
    if (!this._acceptPermissionForHttpBridge(requestID, originator)) {
      return
    }
    if (!this._gate(requestID.startsWith('group-peer:') ? 'counterparty' : 'group', args)) return

    // Peer-group requests become counterparty permission requests
    if (requestID.startsWith('group-peer:')) {
      const parts = requestID.split(':')
      const counterparty = parts[parts.length - 1] || 'self'
      const newItem: CounterpartyPermissionRequest = {
        requestID,
        originator,
        counterparty,
        permissions: {
          protocols: (permissions?.protocolPermissions || []).map(p => ({
            protocolID: p.protocolID,
            description: p.description,
          })),
        },
      }

      const cooldownKey = `${this._normalizeOriginator(originator)}|${counterparty}`
      if (this._isPactCooldownActive(cooldownKey)) {
        this._logAs(requestID, 'skip')
        try {
          await (this._permissionsManager as any)?.dismissGroupedPermission?.(requestID)
        } catch (error) {
          console.debug('Failed to dismiss peer-grouped permission during cooldown:', error)
        }
        return
      }

      if (this._groupPhase === 'pending') {
        this._deferred.counterparty.push(newItem)
        return
      }

      return new Promise<void>(resolve => {
        const wasEmpty = this._counterpartyRequests.length === 0
        this._counterpartyRequests = [...this._counterpartyRequests, newItem]
        this._hadCounterpartyRequest = true
        if (wasEmpty) this.emit('focusNeeded')
        this._emitSnapshot()
        resolve()
      })
    }

    // Standard group permission request
    const newItem: GroupPermissionRequest = { requestID, originator, permissions }
    const cooldownKey = this._getGroupCooldownKey(originator, permissions)
    this._groupRequestCooldownKeyById.set(requestID, cooldownKey)

    if (this._isGroupCooldownActive(cooldownKey)) {
      this._logAs(requestID, 'skip')
      try {
        await (this._permissionsManager as any)?.dismissGroupedPermission?.(requestID)
      } catch (error) {
        console.debug('Failed to dismiss grouped permission during cooldown:', error)
      }
      this._groupRequestCooldownKeyById.delete(requestID)
      return
    }

    return new Promise<void>(resolve => {
      const wasEmpty = this._groupRequests.length === 0
      this._groupRequests = [...this._groupRequests, newItem]

      if (wasEmpty) {
        this._pendingGroupFocusRequestId = requestID
        this._groupDidRequestFocus = false
        this.emit('focusNeeded')
      }

      // Enter pending mode now that group queue is non-empty
      this._enterGroupPending()
      this._emitSnapshot()
      resolve()
    })
  }

  /** Counterparty permission callback — bound by createPermissionsManager. */
  readonly counterpartyPermissionCallback = async (args: CounterpartyPermissionRequest): Promise<void> => {
    if (!args?.requestID || !args?.permissions) return
    if (!this._acceptPermissionForHttpBridge(args.requestID, args.originator)) {
      return
    }
    if (!this._gate('counterparty', args)) return

    const newItem: CounterpartyPermissionRequest = {
      requestID: args.requestID,
      originator: args.originator,
      counterparty: args.counterparty,
      counterpartyLabel: args.counterpartyLabel,
      permissions: args.permissions,
    }

    const cooldownKey = `${this._normalizeOriginator(args.originator)}|${args.counterparty}`
    if (this._isPactCooldownActive(cooldownKey)) {
      this._logAs(args.requestID, 'skip')
      try {
        await (this._permissionsManager as any)?.grantCounterpartyPermission?.({
          requestID: args.requestID,
          granted: { protocols: [] },
          expiry: 0,
        })
      } catch (error) {
        console.debug('Failed to auto-dismiss counterparty permission during cooldown:', error)
      }
      return
    }

    if (this._groupPhase === 'pending') {
      this._deferred.counterparty.push(newItem)
      return
    }

    return new Promise<void>(resolve => {
      const wasEmpty = this._counterpartyRequests.length === 0
      this._counterpartyRequests = [...this._counterpartyRequests, newItem]
      this._hadCounterpartyRequest = true
      if (wasEmpty) this.emit('focusNeeded')
      this._emitSnapshot()
      resolve()
    })
  }

  // ------------------------------------------------------------------
  // Permissions manager factory
  // ------------------------------------------------------------------

  /**
   * Creates a WalletPermissionsManager with all callbacks bound to this queue.
   * Also monkey-patches grant/deny/dismiss to auto-release the group gate.
   */
  createPermissionsManager(wallet: WalletInterface, context?: PermissionModuleContext): WalletPermissionsManager {
    // A rebuild (network/profile switch) never leaves the previous wallet's
    // modules running: their timers, listeners and grants go first.
    this.disposePermissionModules()
    if (context) setRequestLogScope({ identityKey: context.identityKey, chain: context.chain })
    // The overlay keys the color module of this build accepted (validated, and
    // none while it refuses requests or once it is disposed), not raw settings.
    const built = (): Array<{ module: unknown }> => this._permissionModuleInstances
    this._linkagePolicy = createColorLinkageGrantPolicy({
      overlayKeys: () => built().flatMap(i => colorLinkageOverlayKeys(i.module))
    })

    const permissionModulesMap: Record<string, any> = {}
    let pm: WalletPermissionsManager
    // Modules get the manager of this build lazily (it is built after them),
    // bound to the admin originator, never one from another build.
    let managed: WalletInterface | undefined
    const moduleContext: PermissionModuleContext | undefined = context
      ? { ...context, managedWallet: () => managed }
      : undefined
    try {
      for (const moduleId of this.enabledPermissionModules) {
        const descriptor = this._getPermissionModuleById?.(moduleId) as PermissionModuleDefinition | undefined
        if (!descriptor) continue
        const module = descriptor.createModule({
          wallet,
          adminOriginator: this.adminOriginator,
          // Prompts may register after wallet construction or remount on a
          // theme change. Resolve the current handler at the time of the call.
          promptHandler: (app, message, signal) => this._promptHandlers.get(moduleId)?.(app, message, signal) ?? Promise.resolve(false),
          context: moduleContext,
        })
        this._permissionModuleInstances.push({ definition: descriptor, module })
        permissionModulesMap[moduleId] = module
      }

      // The whole config, including the split linkage flags, is what
      // WalletPermissionsManager reads. The installed toolbox ignores the
      // unknown split keys and uses seekPermissionsForKeyLinkageRevelation.
      const configWithModules = {
        ...this.permissionsConfig,
        permissionModules: { ...permissionModulesMap, ecpm: this.ecpmSession.replace(wallet as unknown as EcpmWallet) },
      }

      pm = new WalletPermissionsManager(wallet, this.adminOriginator, configWithModules as any)
      reviewRevocations(pm, manager => manager === this._permissionsManager)
      managed = bindOriginator(pm as unknown as WalletInterface, this.adminOriginator)
    } catch (error) {
      // Nothing half-built keeps running without a manager.
      this.disposePermissionModules()
      throw error
    }

    pm.bindCallback('onProtocolPermissionRequested', this.protocolPermissionCallback)
    pm.bindCallback('onBasketAccessRequested', this.basketAccessCallback)
    pm.bindCallback('onSpendingAuthorizationRequested', this.spendingAuthorizationCallback)
    pm.bindCallback('onCertificateAccessRequested', this.certificateAccessCallback)
    pm.bindCallback('onGroupedPermissionRequested', this.groupPermissionCallback)
    try {
      ;(pm as any).bindCallback('onCounterpartyPermissionRequested', this.counterpartyPermissionCallback)
    } catch (e) {
      console.warn('[PermissionQueueManager] onCounterpartyPermissionRequested not supported:', e)
    }

    // Monkey-patch grant/deny/dismiss to auto-release the group gate
    const originalGrant = (pm as any).grantGroupedPermission?.bind(pm)
    const originalDeny = (pm as any).denyGroupedPermission?.bind(pm)
    const originalDismiss = (pm as any).dismissGroupedPermission?.bind(pm)

    if (originalGrant) {
      // Same single-object signature as WalletPermissionsManager.grantGroupedPermission.
      ;(pm as any).grantGroupedPermission = async (params: { requestID: string; granted: any; expiry?: number }) => {
        const { requestID, granted } = params
        const res = await originalGrant(params)
        try { await this._releaseDeferredAfterGroup(this._decisionFromGranted(granted)) } catch { }
        const key = this._groupRequestCooldownKeyById.get(requestID)
        if (key) {
          this._startGroupCooldown(key)
          this._groupRequestCooldownKeyById.delete(requestID)
        }
        return res
      }
    }
    if (originalDeny) {
      ;(pm as any).denyGroupedPermission = async (requestID: string) => {
        const res = await originalDeny(requestID)
        try { await this._releaseDeferredAfterGroup(null) } catch { }
        const key = this._groupRequestCooldownKeyById.get(requestID)
        if (key) {
          this._startGroupCooldown(key)
          this._groupRequestCooldownKeyById.delete(requestID)
        }
        return res
      }
    }
    if (originalDismiss) {
      ;(pm as any).dismissGroupedPermission = async (requestID: string) => {
        const res = await originalDismiss(requestID)
        try { await this._releaseDeferredAfterGroup(null) } catch { }
        const key = this._groupRequestCooldownKeyById.get(requestID)
        if (key) {
          this._startGroupCooldown(key)
          this._groupRequestCooldownKeyById.delete(requestID)
        }
        return res
      }
    }

    // Request log: every answer the prompts (or this queue) give passes through these.
    const logged = (name: string, method: AnswerMethod, idOf: (arg: any) => string | undefined) => {
      const original = (pm as any)[name]
      if (typeof original !== 'function') return
      const call = original.bind(pm)
      ;(pm as any)[name] = async (arg: any) => {
        try {
          const res = await call(arg)
          this._logAnswer(idOf(arg), method, arg)
          return res
        } catch (error) {
          // An unknown request was not answered here (another API shape may own it).
          if (!/request id not found/i.test(String((error as Error)?.message ?? error))) this._logAnswer(idOf(arg), method, arg)
          throw error
        }
      }
    }
    const byParams = (arg: any) => arg?.requestID
    const byId = (arg: any) => (typeof arg === 'string' ? arg : undefined)
    logged('grantPermission', 'grant', byParams)
    logged('denyPermission', 'deny', byId)
    logged('grantGroupedPermission', 'grantGrouped', byParams)
    logged('denyGroupedPermission', 'denyGrouped', byId)
    logged('dismissGroupedPermission', 'dismissGrouped', byId)
    logged('grantCounterpartyPermission', 'grantCounterparty', byParams)
    logged('denyCounterpartyPermission', 'denyCounterparty', byId)

    this._permissionsManager = pm
    ;(window as any).permissionsManager = pm
    return pm
  }

  // ------------------------------------------------------------------
  // Private helpers
  // ------------------------------------------------------------------

  private _emitSnapshot() {
    this.emit('snapshot', this.getSnapshot())
  }
}
