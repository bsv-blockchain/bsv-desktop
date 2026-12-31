/**
 * The BRC-207 1Color module as a desktop permission module (contract §8.2,
 * Revision 3 / design §9 B7).
 *
 * `createHostColorModule` builds `@bsv/color-permission-module` for one open
 * wallet (identity + chain) with the Mandala issuer-v1 profile, and the host
 * pieces around it: the durable module store, the host ledger (Mandala host
 * store), the SHIP default provider, the consent gate with exact-amount
 * display, the host Mandala runtime and its scheduler. The permissions manager
 * registers it under the scheme id `color`.
 *
 * Host ledger: `createHostLedger` over the main-process Mandala store, one
 * object shared by `createMandalaProfile({ ledger })` (whose `admitReceipt`
 * credits only what it records) and the runtime. It and `markSettled` are
 * in-process only, never reachable over BRC-100.
 *
 * Fail closed (S5): only Mandala overlays the user configured for this
 * network are passed to the Mandala profile. An invalid or duplicate row is
 * logged and skipped (one bad settings row must not stop the wallet from
 * opening); none configured means Mandala assets are refused. The
 * @bsv/mandala lib is single-overlay (module-global URL and K), so the
 * runtime receives and settles against the FIRST usable overlay only; with
 * more configured it logs that once. A hand-over for another overlay's asset
 * fails σ verification under K and is refused by the lib.
 *
 * Runtime (contract §8.2 Revision 3): every scheduler tick (shortly after
 * the wallet opens, every 5 minutes, on `online`, and on a held broadcast)
 * receives v4 hand-overs on MessageBox `mandala-color`, runs `settleReceipts`
 * (→ `markSettled`), then drains the broadcast guard.
 *
 * Broadcast guard (contract §8.2): the main process and the monitor worker
 * hold every unreleased transaction with a BRC-162 output. The drain releases
 * a held txid only once the host ledger records it `settled` (a σ by K this
 * host verified). It never keys on `color.v1.*` store keys. Profile-free
 * (SHIP) assets have no ledger record, so they stay held (known gap).
 *
 * Storage mode: the guard is installed only on the main-process storage. With
 * remote active storage the remote server would run `internalizeAction` /
 * `createAction` / `sendWith` and broadcast with its own services, so nothing
 * would be held. So:
 * - remote selected at build (`context.localStorageSelected` not true): a
 *   refusing module (no capability, no store, ledger, runtime or drain); every
 *   `p color` request fails with `ColorLocalStorageRequiredError`. It is never
 *   thrown from the factory, so the wallet still opens. Switching to local
 *   later takes effect when the wallet is next opened.
 * - local selected: every `p color` request first awaits
 *   `context.isLocalStorageActive()` (live) and fails with the same error
 *   unless it resolves true; runtime ticks skip likewise. The capability and
 *   the linkage overlay keys are synchronous, so they follow the last answer
 *   (initially local). A missing, rejecting or non-true predicate counts as
 *   remote (fail closed).
 *
 * Lifecycle: the wallet build disposes the previous module before building
 * the next (PermissionQueueManager). `dispose(module)` stops the scheduler
 * (timers and the `online` listener), unsubscribes the held event, drops the
 * host read grants, points the lib's journals away from this identity and
 * disposes the module, once.
 */

import {
  createColorModule,
  type ColorOverlayProvider,
  type ColorPermissionModule
} from '@bsv/color-permission-module'
import {
  configureMandala,
  createHostLedger,
  memoryStorage,
  type HostLedger
} from '@bsv/mandala'
import {
  MANDALA_PROFILE_ID,
  createMandalaOverlayProvider,
  createMandalaProfile
} from '@bsv/mandala/profile'
import type { PermissionsModule } from '@bsv/wallet-toolbox-client'
import type { PermissionModuleContext, PermissionModuleDefinition, PermissionModuleFactoryArgs } from './types'
import type { MandalaOverlaySetting } from '../networkConfig'
import { createIpcColorModuleStore } from './color/store'
import { createColorConsentGate } from './color/consentGate'
import { createAssetDisplayResolver, enrichConsentMessage } from './color/assetDisplay'
import { bindIssuances, issuanceProvider } from '../../../integrations/color-ttn/deployments'
import { studioTransfers } from '../../../integrations/color-ttn/studioTransfer'
import { studioHost, nativeTransferHost, COLOR_TTN_BRIDGE, colorTrial, isTtnColorBridgeEnabled } from '../../../integrations/color-ttn/bridge'
import { createColorProvider } from '../../../integrations/color-ttn/provider'
import { createShipColorProvider } from './color/defaultProvider'
import { startColorSettleScheduler } from './color/settleScheduler'
import { createColorReleaseDrain, type ColorGuardBridge } from './color/releaseDrain'
import { ColorPermissionPrompt } from './color/Prompt'
import { setColorLinkageOverlayKeys } from './color/overlayKeys'
import { createIpcMandalaStorage } from './color/mandalaStorage'
import { createMandalaHostRuntime } from './color/mandalaRuntime'

export interface HostColorModuleDeps {
  createColorModule: typeof createColorModule
  createMandalaProfile: typeof createMandalaProfile
  createMandalaOverlayProvider: typeof createMandalaOverlayProvider
  createStore: typeof createIpcColorModuleStore
  /** The Mandala host store (ledger + lib journals) for one identity and chain. */
  createMandalaStorage: typeof createIpcMandalaStorage
  createHostLedger: typeof createHostLedger
  /** The lib's module-global endpoints and journal storage. */
  configureMandala: typeof configureMandala
  createRuntime: typeof createMandalaHostRuntime
  createDefaultProvider: typeof createShipColorProvider
  startScheduler: typeof startColorSettleScheduler
  /** The main-process broadcast guard over IPC; undefined outside Electron. */
  guardBridge: () => ColorGuardBridge | undefined
  createReleaseDrain: typeof createColorReleaseDrain
}

const defaultDeps: HostColorModuleDeps = {
  createColorModule,
  createMandalaProfile,
  createMandalaOverlayProvider,
  createStore: createIpcColorModuleStore,
  createMandalaStorage: createIpcMandalaStorage,
  createHostLedger,
  configureMandala,
  createRuntime: createMandalaHostRuntime,
  createDefaultProvider: createShipColorProvider,
  startScheduler: startColorSettleScheduler,
  guardBridge: () => (globalThis as { window?: Window }).window?.electronAPI?.colorGuard,
  createReleaseDrain: createColorReleaseDrain
}

/** module -> its host cleanup; an entry is removed when it runs (once). */
const cleanups = new WeakMap<object, () => void>()

export const COLOR_LOCAL_STORAGE_REQUIRED = 'ERR_COLOR_LOCAL_STORAGE_REQUIRED'

/**
 * A `p color` request while the wallet's active storage is not the local one
 * (contract §8.2: the broadcast guard covers local storage only). The HTTP
 * bridge forwards `name`, `code` and `retryable`.
 */
export class ColorLocalStorageRequiredError extends Error {
  readonly code = COLOR_LOCAL_STORAGE_REQUIRED
  readonly retryable = false
  constructor () {
    super('Colored Tokens need local wallet storage')
    this.name = 'ColorLocalStorageRequiredError'
  }
}

/** The host's view of either module shape: the toolbox hooks plus what the host drives. */
export type HostColorModule = PermissionsModule & {
  markSettled: ColorPermissionModule['markSettled']
  dispose: () => void
}

/**
 * The live storage check, remembering its last answer for the synchronous
 * readers (capability, linkage keys). Never rejects: a missing predicate or a
 * fault means "not local" (fail closed).
 */
function localStorageCheck (context: PermissionModuleContext): { check: () => Promise<boolean>, last: () => boolean } {
  const predicate = (context as Partial<PermissionModuleContext>).isLocalStorageActive
  let last = true
  const check = async (): Promise<boolean> => {
    let local = false
    if (typeof predicate === 'function') {
      try {
        local = (await predicate()) === true
      } catch {
        local = false
      }
    }
    last = local
    return local
  }
  return { check, last: () => last }
}

/** The module built while remote storage is active: it refuses every `p color` request. */
function refusingColorModule (): HostColorModule {
  const refuse = async (): Promise<never> => { throw new ColorLocalStorageRequiredError() }
  const module: HostColorModule = {
    handleRequest: refuse,
    onRequest: refuse,
    onResponse: refuse,
    markSettled: async () => {},
    dispose: () => {}
  }
  cleanups.set(module, () => {})
  return module
}

/**
 * The real module, refusing `p color` requests (and advertising no
 * capability) while local storage is not active. `onResponse` passes through:
 * it only finishes a request that `onRequest` already let in. Everything else
 * reaches the module itself.
 */
function storageGuardedModule (module: ColorPermissionModule, storage: ReturnType<typeof localStorageCheck>, hooks: PermissionsModule = module): HostColorModule {
  const handleRequest: PermissionsModule['handleRequest'] = async (req, next) => {
    if (!(await storage.check())) throw new ColorLocalStorageRequiredError()
    return await hooks.handleRequest!(req, next)
  }
  const onRequest: PermissionsModule['onRequest'] = async req => {
    if (!(await storage.check())) throw new ColorLocalStorageRequiredError()
    return await hooks.onRequest(req)
  }
  return new Proxy(module, {
    get (target, prop) {
      if (prop === 'handleRequest') return handleRequest
      if (prop === 'onRequest') return onRequest
      if (prop === 'onResponse' && hooks !== module) return hooks.onResponse
      // getVersion reads this per call: no BRC-207 capability while refusing.
      if (prop === 'capabilities') return storage.last() ? target.capabilities : {}
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  }) as unknown as HostColorModule
}

/**
 * The configured overlays a provider can be built for, deduplicated by
 * identity key (first row wins), with that provider. `createMandalaOverlayProvider`
 * checks the url and that K is a valid compressed point.
 */
function usableOverlays (
  rows: unknown,
  build: HostColorModuleDeps['createMandalaOverlayProvider']
): Array<{ overlay: MandalaOverlaySetting, provider: ColorOverlayProvider }> {
  if (!Array.isArray(rows)) return []
  const out: Array<{ overlay: MandalaOverlaySetting, provider: ColorOverlayProvider }> = []
  const seen = new Set<string>()
  for (const row of rows) {
    const url = (row as MandalaOverlaySetting | undefined)?.url
    const identityKey = (row as MandalaOverlaySetting | undefined)?.identityKey
    if (typeof url !== 'string' || typeof identityKey !== 'string') {
      console.warn('[color] skipping a malformed Mandala overlay setting')
      continue
    }
    const key = identityKey.toLowerCase()
    if (seen.has(key)) {
      console.warn('[color] skipping a duplicate Mandala overlay for', key)
      continue
    }
    let provider: ColorOverlayProvider
    try {
      provider = build({ url, identityKey })
    } catch (e) {
      console.warn('[color] skipping an invalid Mandala overlay setting', url, e)
      continue
    }
    seen.add(key)
    out.push({ overlay: { url, identityKey }, provider })
  }
  return out
}

export function createHostColorModule (
  args: PermissionModuleFactoryArgs,
  deps?: Partial<HostColorModuleDeps>
): HostColorModule {
  const d: HostColorModuleDeps = { ...defaultDeps, ...deps }
  const { wallet, adminOriginator, promptHandler, context } = args
  if (!context) throw new Error('The 1Color module needs the wallet identity and network')

  if (context.localStorageSelected !== true) {
    console.warn('[color] the wallet uses remote storage; Colored Tokens requests are refused')
    return refusingColorModule()
  }
  const session = new AbortController()
  const { signal } = session
  const storage = localStorageCheck(context)
  const current = async () => !signal.aborted && await storage.check() && !signal.aborted

  const configured = usableOverlays(context.settings?.mandalaOverlays, d.createMandalaOverlayProvider)
  const overlays = configured.map(c => c.overlay)
  // The holder-send linkage grant uses exactly these keys, and none while
  // requests are refused (remote storage).
  const overlayKeys = overlays.map(o => o.identityKey)

  const store = d.createStore(context.identityKey, context.chain)
  const mandalaStorage = d.createMandalaStorage(context.identityKey, context.chain)
  const ledger: HostLedger = d.createHostLedger(mandalaStorage)
  const trial = colorTrial && isTtnColorBridgeEnabled(context.chain)
  const provider = trial
    ? issuanceProvider(context.identityKey, createColorProvider(COLOR_TTN_BRIDGE), storage.check)
    : d.createDefaultProvider({ chain: context.chain })

  // The lib is single-overlay: its journals, submit URL and K are module
  // globals, set for this wallet (and cleared when none is configured, so a
  // previous wallet's overlay is never used: S5).
  const primary = overlays[0]
  if (overlays.length > 1) {
    console.warn('[color] more than one Mandala overlay is configured; hand-overs are received and settled against', primary.url)
  }
  d.configureMandala({
    storage: mandalaStorage,
    overlayUrl: primary?.url ?? '',
    overlayIdentityKey: primary?.identityKey ?? ''
  })

  // Deploy display metadata: the configured Mandala overlays first, then SHIP.
  const displayProviders: ColorOverlayProvider[] = [...configured.map(c => c.provider), provider]
  const display = createAssetDisplayResolver({ providers: () => displayProviders })

  const transfers = new Map<string, ReturnType<typeof studioTransfers>>()
  if (studioHost && isTtnColorBridgeEnabled(context.chain)) {
    for (const origin of [studioHost, nativeTransferHost]) {
      transfers.set(origin, studioTransfers(wallet, context.identityKey, origin, store, storage.check))
    }
  }
  const gate = createColorConsentGate({
    adminOriginator,
    // The React prompt host survives a wallet rebuild. A late answer must
    // neither authorize a transaction nor seed an inventory grant.
    prompt: async (app, message) => {
      if (!promptHandler || !(await current())) return false
      const approved = await promptHandler(app, message, signal)
      return approved === true && await current()
    },
    enrich: m => enrichConsentMessage(m, display)
  })

  let module: ColorPermissionModule
  let issuance: ReturnType<typeof bindIssuances> | undefined
  const confirm = (app: string, message: string) => transfers.get(app)?.confirm(app, message, gate) ?? gate(app, message)
  try {
    module = d.createColorModule({
      wallet,
      provider,
      requestTokenAccess: async (app, message) => {
        if (signal.aborted) return false
        const allowed = await (issuance?.confirm(app, message, confirm) ?? confirm(app, message))
        return allowed && !signal.aborted
      },
      store,
      profiles: {
        [MANDALA_PROFILE_ID]: d.createMandalaProfile({ overlays, ledger })
      }
    })
  } catch (e) {
    session.abort()
    gate.clear()
    resetMandala(d)
    throw e
  }
  const markSettled = (txid: string): Promise<void> => module.markSettled(txid)

  // Without the bridge (not in Electron) nothing is ever released: the guard in
  // main still holds every 1Color broadcast, so this fails closed.
  const guard = d.guardBridge()
  if (!guard) console.warn('[color] broadcast guard bridge unavailable; held 1Color transactions stay held')
  const drain = guard
    ? d.createReleaseDrain({
      // Host-owned: a σ by K this host verified (never a color.v1.* key).
      isSettled: async txid => (await ledger.get(txid))?.state === 'settled',
      api: guard,
      identityKey: context.identityKey,
      chain: context.chain
    })
    : undefined

  // No overlay configured: nothing to receive or settle (S5); the drain still runs.
  const runtime = primary
    ? d.createRuntime({
      ledger,
      markSettled,
      wallet: () => context.managedWallet?.(),
      messageBox: () => context.messageBox?.(),
      overlayIdentityKey: primary.identityKey,
      isActive: storage.check
    })
    : undefined

  let scheduler: ReturnType<HostColorModuleDeps['startScheduler']>
  let unsubscribeHeld: () => void = () => {}
  try {
    scheduler = d.startScheduler({
      settle: async () => {
        try {
          // The runtime checks local storage itself (remote: nothing to do).
          return runtime ? await runtime.tick() : { results: [] }
        } finally {
          // Ledger records written by this tick (received or settled) are
          // released in the same tick. drain() never rejects.
          if (drain) await drain.drain()
        }
      }
    })
    // A park in main runs a tick now rather than at the next interval; it joins
    // an in-flight tick, whose drain runs after its settle.
    if (guard) unsubscribeHeld = guard.onHeld(() => { void scheduler.runNow() })
  } catch (e) {
    try { scheduler?.stop() } catch { /* already failing */ }
    session.abort()
    gate.clear()
    resetMandala(d)
    try { module.dispose() } catch { /* already failing */ }
    throw e
  }

  let hooks: PermissionsModule = module
  for (const scope of transfers.values()) hooks = scope.decorate(hooks)
  issuance = trial
    ? bindIssuances(wallet, context.identityKey, module, provider, storage.check, guard)
    : undefined
  if (issuance) hooks = issuance.decorate(hooks)
  const guarded = storageGuardedModule(module, storage, hooks)
  const forget = (event: Event) => {
    const origin = (event as CustomEvent<string>).detail
    const scope = transfers.get(origin)
    if (!scope) return
    scope.revoke()
    gate.clear(origin)
  }
  if (transfers.size) window.addEventListener('studio-disconnect', forget)
  setColorLinkageOverlayKeys(guarded, () => (storage.last() ? overlayKeys : []))
  cleanups.set(guarded, () => {
    session.abort()
    if (transfers.size) window.removeEventListener('studio-disconnect', forget)
    issuance?.dispose()
    for (const scope of transfers.values()) scope.dispose()
    setColorLinkageOverlayKeys(guarded, undefined)
    try { unsubscribeHeld() } catch (e) { console.error('[color] held listener removal failed', e) }
    try { scheduler.stop() } catch (e) { console.error('[color] scheduler stop failed', e) }
    gate.clear()
    resetMandala(d)
    module.dispose()
  })
  return guarded
}

/**
 * Points the lib's module-global journals and endpoints away from the closed
 * wallet: a late write lands in a throwaway store, and any overlay call fails
 * closed until the next build configures its own.
 */
function resetMandala (d: HostColorModuleDeps): void {
  try {
    d.configureMandala({ storage: memoryStorage(), overlayUrl: '', overlayIdentityKey: '' })
  } catch (e) {
    console.error('[color] Mandala reset failed', e)
  }
}

function disposeHostColorModule (module: unknown): void {
  if (module === null || typeof module !== 'object') return
  const cleanup = cleanups.get(module)
  if (!cleanup) return
  cleanups.delete(module)
  cleanup()
}

export const colorPermissionModule: PermissionModuleDefinition = {
  id: 'color',
  label: '1Color Token Module',
  enabledByDefault: true,
  createModule: createHostColorModule,
  dispose: disposeHostColorModule,
  Prompt: ColorPermissionPrompt
}
