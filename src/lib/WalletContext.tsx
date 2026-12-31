import { DebitReview } from './components/DebitReview'
/**
 * WalletContext — thin React provider wrapping WalletService.
 *
 * All business logic lives in:
 *   src/lib/services/WalletService.ts        — lifecycle state machine
 *   src/lib/services/PermissionQueueManager.ts — permission queues + group gating
 *   src/lib/services/PeerPayManager.ts        — PeerPay client lifecycle
 *   src/lib/services/DirectPayManager.ts      — direct (peer-to-peer) payment client
 *
 * This file is intentionally minimal: context type definitions, default context
 * value, the provider component, and permission-module prompt rendering.
 */

import { EcpmPrompt } from './ecpm/EcpmPrompt'
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react'
import { useMediaQuery } from '@mui/material'
import { WalletSettings } from '@bsv/wallet-toolbox-client'
import { WalletPermissionsManager, PrivilegedKeyManager, WalletStorageManager, WalletAuthenticationManager } from '@bsv/wallet-toolbox-client'
import { WalletInterface, Utils } from '@bsv/sdk'
import { PeerPayClient, AdvertisementToken } from '@bsv/message-box-client'
import type { DirectPaySnapshot } from './services/DirectPayManager'
import type { ReceivedRecord } from './services/MessageBoxAutoReceiver'
import type { DirectPaySettings } from './utils/directPaySettings'

import { ADMIN_ORIGINATOR, DEFAULT_SETTINGS, MESSAGEBOX_HOST } from './config'
import { UserContext } from './UserContext'
import { releaseApprovalFocus, requestApprovalFocus } from './components/permissions/approvalSurface'
import { useWalletService, getWalletService } from './hooks/useWalletService'
import { buildPermissionModuleRegistry } from './permissionModules/registry'
import type { PermissionModuleDefinition, PermissionPromptHandler } from './permissionModules/types'
import type { GroupPermissionRequest, CounterpartyPermissionRequest } from './types/GroupedPermissions'
import type { WalletProfile } from './types/WalletProfile'
import { clearWalletForHttpRoute, type HttpWalletSessionContext } from '../onWalletReady'
import { WalletSessionError } from '@bsv/sdk'
import { getReadyAppWalletSnapshot, isAppWalletSnapshotCurrent } from './services/appWalletBridge'
import { RequestInterceptorWallet } from './RequestInterceptorWallet'
import { COLOR_TTN_BRIDGE, colorTrial, isTtnColorBridgeEnabled } from '../../integrations/color-ttn/bridge'
import { createColorProvider } from '../../integrations/color-ttn/provider'
import { updateRecentApp } from './pages/Dashboard/Apps/getApps'
import { defaultNetworkSettingsMap, type NetworkSettings, type NetworkSettingsMap, type WalletNetwork } from './networkConfig'
import { isBlockedNow, setBlockedAppsScope } from './components/permissions/blockedApps'
import { ensureSessionGrantClearing } from './components/permissions/sessionGrants'
import { setAutoPayProfile } from './services/autoPay/autoPayStore'

// Blocked apps are kept per profile: checks read the open profile's identity key when they run.
setBlockedAppsScope(() => getWalletService().activeProfile?.identityKey)
// Auto-pay and its ledger are kept per profile too (services/autoPay/autoPayStore.ts).
setAutoPayProfile(() => getWalletService().activeProfile)

// -----
// Permission Configuration Types (preserved for backward compatibility)
// -----

export interface PermissionsConfig {
  differentiateActionLabelOperations?: boolean
  preferAppPermissionGroups?: boolean
  differentiatePrivilegedOperations: boolean;
  seekBasketInsertionPermissions: boolean;
  seekBasketListingPermissions: boolean;
  seekBasketRemovalPermissions: boolean;
  seekCertificateAcquisitionPermissions: boolean;
  seekCertificateDisclosurePermissions: boolean;
  seekCertificateRelinquishmentPermissions: boolean;
  seekCertificateListingPermissions: boolean;
  seekGroupedPermission: boolean;
  seekPermissionsForIdentityKeyRevelation: boolean;
  seekPermissionsForIdentityResolution: boolean;
  seekPermissionsForKeyLinkageRevelation: boolean;
  /**
   * `revealCounterpartyKeyLinkage`. Optional on the installed toolbox, which
   * ignores unknown keys and still reads `seekPermissionsForKeyLinkageRevelation`.
   * A toolbox that knows this flag uses it, and falls back to the legacy flag
   * when it is undefined.
   */
  seekPermissionsForCounterpartyKeyLinkageRevelation: boolean;
  /**
   * `revealSpecificKeyLinkage`. Same fallback as the counterparty flag.
   */
  seekPermissionsForSpecificKeyLinkageRevelation: boolean;
  seekPermissionsForPublicKeyRevelation: boolean;
  seekPermissionWhenApplyingActionLabels: boolean;
  seekPermissionWhenListingActionsByLabel: boolean;
  seekProtocolPermissionsForEncrypting: boolean;
  seekProtocolPermissionsForHMAC: boolean;
  seekProtocolPermissionsForSigning: boolean;
  seekSpendingPermissions: boolean;
}

export const DEFAULT_PERMISSIONS_CONFIG: PermissionsConfig = {
  differentiatePrivilegedOperations: true,
  seekBasketInsertionPermissions: false,
  seekBasketListingPermissions: false,
  seekBasketRemovalPermissions: false,
  seekCertificateAcquisitionPermissions: false,
  seekCertificateDisclosurePermissions: false,
  seekCertificateRelinquishmentPermissions: false,
  seekCertificateListingPermissions: false,
  seekGroupedPermission: true,
  seekPermissionsForIdentityKeyRevelation: false,
  seekPermissionsForIdentityResolution: false,
  // Counterparty linkage reveals the root ECDH shared secret for that pair,
  // so it is gated. The installed toolbox ignores the two keys below and reads
  // only this legacy flag, which therefore defaults to true so counterparty
  // linkage is gated now. Once a toolbox that honors the split flags is
  // installed, specific linkage (false below) is permission-free on its own
  // and this flag is only the fallback for an undefined split flag.
  seekPermissionsForKeyLinkageRevelation: true,
  seekPermissionsForCounterpartyKeyLinkageRevelation: true,
  seekPermissionsForSpecificKeyLinkageRevelation: false,
  seekPermissionsForPublicKeyRevelation: false,
  differentiateActionLabelOperations: true,
  preferAppPermissionGroups: true,
  seekPermissionWhenApplyingActionLabels: true,
  seekPermissionWhenListingActionsByLabel: true,
  seekProtocolPermissionsForEncrypting: false,
  seekProtocolPermissionsForHMAC: false,
  // Signatures can authorise actions outside the wallet, so apps must ask first.
  seekProtocolPermissionsForSigning: true,
  seekSpendingPermissions: true,
}

/**
 * Merge a permissions config saved in localStorage over the defaults.
 *
 * A config saved before the split linkage flags has no
 * `seekPermissionsForCounterpartyKeyLinkageRevelation`. That missing choice
 * is the security default (true). Every stored boolean is kept, including an
 * explicit false for the legacy combined flag or for the specific-linkage flag.
 */
export function mergeStoredPermissionsConfig(stored: unknown): PermissionsConfig {
  const source = stored !== null && typeof stored === 'object' && !Array.isArray(stored)
    ? stored as Partial<PermissionsConfig>
    : {}
  const merged: PermissionsConfig = { ...DEFAULT_PERMISSIONS_CONFIG, ...source }
  if (typeof source.seekPermissionsForCounterpartyKeyLinkageRevelation !== 'boolean') {
    merged.seekPermissionsForCounterpartyKeyLinkageRevelation = true
  }
  if (typeof source.seekPermissionsForSpecificKeyLinkageRevelation !== 'boolean') {
    merged.seekPermissionsForSpecificKeyLinkageRevelation = DEFAULT_PERMISSIONS_CONFIG.seekPermissionsForSpecificKeyLinkageRevelation
  }
  return merged
}

// -----
// Context Types
// -----

export type LoginType = 'wab' | 'direct-key' | 'mnemonic-advanced' | 'mnemonic'
type ConfigStatus = 'editing' | 'configured' | 'initial'

interface ManagerState {
  walletManager?: WalletAuthenticationManager;
  permissionsManager?: WalletPermissionsManager;
  settingsManager?: any;
  storageManager?: WalletStorageManager;
}

export interface WABConfig {
  wabUrl: string;
  wabInfo: any;
  method: string;
  network: WalletNetwork;
  storageUrl: string;
  messageBoxUrl: string;
  loginType?: LoginType;
  useWab?: boolean;
  useRemoteStorage?: boolean;
  useMessageBox?: boolean;
}

export interface WalletContextValue {
  managers: ManagerState;
  updateManagers: (newManagers: ManagerState) => void;
  /**
   * Raw, unwrapped `Wallet` from `@bsv/wallet-toolbox`. Standalone — kept
   * outside `managers` so it is never confused with `permissionsManager`.
   * Internal/first-party use only (e.g. diagnostic UI, BRC-103 handshake
   * plumbing). App-originated requests must go through `managers.permissionsManager`.
   */
  wallet?: WalletInterface;
  settings: WalletSettings;
  updateSettings: (newSettings: WalletSettings) => Promise<void>;
  /** Appearance / display currency. Saved on this device only; free, no transaction. */
  updateDisplayPreferences: (change: { theme?: string; currency?: string }) => void;
  network: 'mainnet' | 'testnet';
  /** Raw selected chain. Distinguishes TeraTestNet ('ttn') from plain testnet,
   *  which `network` collapses to 'testnet'. Use for picking service endpoints. */
  chain: WalletNetwork;
  networkSettings: NetworkSettingsMap;
  switchingNetwork: boolean;
  /** while switching networks: where from and where to */
  switchingFrom?: WalletNetwork;
  switchingTo?: WalletNetwork;
  applyNetworkSettings: (network: WalletNetwork, settings: NetworkSettings) => Promise<void>;
  activeProfile: WalletProfile | null;
  setActiveProfile: (profile: WalletProfile | null) => void;
  logout: () => void;
  adminOriginator: string;
  setPasswordRetriever: (retriever: (reason: string, test: (passwordCandidate: string) => boolean) => Promise<string>) => void;
  setRecoveryKeySaver: (saver: (key: number[]) => Promise<true>) => void;
  snapshotLoaded: boolean;
  basketRequests: any[];
  certificateRequests: any[];
  protocolRequests: any[];
  spendingRequests: any[];
  groupPermissionRequests: GroupPermissionRequest[];
  counterpartyPermissionRequests: CounterpartyPermissionRequest[];
  startPactCooldownForCounterparty: (originator: string, counterparty: string) => void;
  /** Drops the request answered (`requestID`), or the front one when no id is given. */
  advanceBasketQueue: (requestID?: string) => void;
  advanceCertificateQueue: (requestID?: string) => void;
  advanceProtocolQueue: (requestID?: string) => void;
  advanceSpendingQueue: (requestID?: string) => void;
  setWalletFunder: (funder: (presentationKey: number[], wallet: WalletInterface, adminOriginator: string) => Promise<void>) => void;
  setUseWab: (use: boolean) => void;
  useWab: boolean;
  loginType: LoginType;
  setLoginType: (type: LoginType) => void;
  advanceGroupQueue: (requestID?: string) => void;
  advanceCounterpartyPermissionQueue: (requestID?: string) => void;
  recentApps: any[];
  /** Refresh the HTTP bridge from the current service snapshot after a profile change. */
  refreshAppWallet: () => Promise<void>;
  finalizeConfig: (wabConfig: WABConfig) => boolean;
  setConfigStatus: (status: ConfigStatus) => void;
  configStatus: ConfigStatus;
  wabUrl: string;
  setWabUrl: (url: string) => void;
  storageUrl: string;
  messageBoxUrl: string;
  useRemoteStorage: boolean;
  useMessageBox: boolean;
  saveEnhancedSnapshot: (configOverrides?: { backupStorageUrls?: string[]; messageBoxUrl?: string; useMessageBox?: boolean }) => string;
  backupStorageUrls: string[];
  addBackupStorageUrl: (url: string) => Promise<void>;
  removeBackupStorageUrl: (url: string) => Promise<void>;
  syncBackupStorage: (progressCallback?: (message: string) => void) => Promise<void>;
  setPrimaryStorage: (target: string, progressCallback?: (message: string) => void) => Promise<void>;
  updateMessageBoxUrl: (url: string) => Promise<void>;
  removeMessageBoxUrl: () => Promise<void>;
  initializingBackendServices: boolean;
  /** Wallet built and backend services started: app requests can be served. */
  appWalletReady: boolean;
  permissionsConfig: PermissionsConfig;
  updatePermissionsConfig: (config: PermissionsConfig) => Promise<void>;
  peerPayClient: PeerPayClient | null;
  isHostAnointed: boolean;
  registrationPending: boolean;
  anointedHosts: AdvertisementToken[];
  anointmentLoading: boolean;
  anointCurrentHost: () => Promise<void>;
  revokeHostAnointment: (token: AdvertisementToken) => Promise<void>;
  checkAnointmentStatus: () => Promise<void>;
  /** Direct (peer-to-peer) payments of the open wallet. */
  directPay: DirectPaySnapshot;
  /** Use saved direct-pay settings now (they also apply on the next unlock). */
  applyDirectPaySettings: (settings: DirectPaySettings) => Promise<void>;
  /**
   * The Receive tab is showing: live payments are answered only while it is (see
   * DirectPayManager.openReceiveScreen). Returns the function to call when it stops showing.
   */
  openLiveReceiving: () => () => void;
  /** Message box payments the open wallet took automatically (and failures to retry), newest first. */
  messageBoxReceived: ReceivedRecord[];
  retryMessageBoxPayment: (messageId: string) => Promise<void>;
}

export const WalletContext = createContext<WalletContextValue>({
  managers: {},
  updateManagers: () => {},
  settings: DEFAULT_SETTINGS,
  updateSettings: async () => {},
  updateDisplayPreferences: () => {},
  network: 'mainnet',
  chain: 'main',
  networkSettings: defaultNetworkSettingsMap(),
  switchingNetwork: false,
  applyNetworkSettings: async () => {},
  activeProfile: null,
  setActiveProfile: () => {},
  logout: () => {},
  adminOriginator: ADMIN_ORIGINATOR,
  setPasswordRetriever: () => {},
  setRecoveryKeySaver: () => {},
  snapshotLoaded: false,
  basketRequests: [],
  certificateRequests: [],
  protocolRequests: [],
  spendingRequests: [],
  groupPermissionRequests: [],
  counterpartyPermissionRequests: [],
  startPactCooldownForCounterparty: () => {},
  advanceBasketQueue: () => {},
  advanceCertificateQueue: () => {},
  advanceProtocolQueue: () => {},
  advanceSpendingQueue: () => {},
  setWalletFunder: () => {},
  setUseWab: () => {},
  useWab: false,
  loginType: 'mnemonic',
  setLoginType: () => {},
  advanceGroupQueue: () => {},
  advanceCounterpartyPermissionQueue: () => {},
  recentApps: [],
  refreshAppWallet: async () => {},
  finalizeConfig: () => false,
  setConfigStatus: () => {},
  configStatus: 'initial',
  wabUrl: '',
  setWabUrl: () => {},
  storageUrl: '',
  messageBoxUrl: MESSAGEBOX_HOST,
  useRemoteStorage: false,
  useMessageBox: true,
  saveEnhancedSnapshot: () => { throw new Error('Not initialized') },
  backupStorageUrls: [],
  addBackupStorageUrl: async () => {},
  removeBackupStorageUrl: async () => {},
  syncBackupStorage: async () => {},
  setPrimaryStorage: async () => {},
  updateMessageBoxUrl: async () => {},
  removeMessageBoxUrl: async () => {},
  initializingBackendServices: false,
  appWalletReady: false,
  permissionsConfig: DEFAULT_PERMISSIONS_CONFIG,
  updatePermissionsConfig: async () => {},
  peerPayClient: null,
  isHostAnointed: false,
  registrationPending: false,
  anointedHosts: [],
  anointmentLoading: false,
  anointCurrentHost: async () => {},
  revokeHostAnointment: async () => {},
  checkAnointmentStatus: async () => {},
  directPay: { client: null, status: 'off', via: null, relayUnreachable: false, error: '', notice: '', received: 0 },
  applyDirectPaySettings: async () => {},
  openLiveReceiving: () => () => {},
  messageBoxReceived: [],
  retryMessageBoxPayment: async () => {},
})

export const createDisabledPrivilegedManager = () =>
  new PrivilegedKeyManager(async () => {
    throw new Error('Privileged operations are not available in direct-key mode')
  })

const PermissionPromptHost: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <>{children}</>
)

// -----
// Provider
// -----

interface WalletContextProps {
  children?: React.ReactNode;
  onWalletReady: (wallet: WalletInterface, session?: HttpWalletSessionContext) => Promise<(() => void) | undefined>;
  permissionModules?: PermissionModuleDefinition[];
}

export const WalletContextProvider: React.FC<WalletContextProps> = ({
  children,
  onWalletReady,
  permissionModules = [],
}) => {
  const { isFocused, onFocusRequested, onFocusRelinquished } = useContext(UserContext)
  // "Until I lock" approvals are forgotten when the wallet locks.
  useEffect(() => { ensureSessionGrantClearing() }, [])
  const prefersDarkMode = useMediaQuery('(prefers-color-scheme: dark)')

  // ---- Permission module registry (prop-driven, stays in React) ----
  const permissionModuleRegistryState = useMemo(
    () => buildPermissionModuleRegistry(permissionModules),
    [permissionModules]
  )
  const { registry: permissionModuleRegistry, getPermissionModuleById, normalizeEnabledPermissionModules, restoreEnabledPermissionModules } = permissionModuleRegistryState

  // ---- Permission prompt handlers (registered by module Prompt components) ----
  const permissionPromptHandlersRef = useRef<Map<string, PermissionPromptHandler>>(new Map())

  // An app that fires several identical requests at once (e.g. parallel
  // listOutputs calls before the first approval lands) would otherwise stack
  // copies of the same prompt, so each approve click only revealed the next
  // copy. While a prompt is unanswered, an identical request (same module,
  // app and message) joins it and receives the same answer. Prompts that
  // differ (e.g. spends with different amounts) are never merged.
  const registerPermissionPromptHandler = useCallback((id: string, handler: PermissionPromptHandler) => {
    const pending = new Map<string, Promise<boolean>>()
    const deduped: PermissionPromptHandler = (app, message, signal) => {
      // A blocked app (Settings → Blocked apps) is refused without a prompt.
      if (isBlockedNow(app) || signal?.aborted) return Promise.resolve(false)
      // 1Color coalesces inventory reads within its own wallet. Never join
      // separate spends or prompts that belong to different wallet sessions.
      if (signal) return handler(app, message, signal)
      const key = `${app}\u0000${message}`
      let prompt = pending.get(key)
      if (prompt === undefined) {
        prompt = handler(app, message).finally(() => { pending.delete(key) })
        pending.set(key, prompt)
      }
      return prompt
    }
    permissionPromptHandlersRef.current.set(id, deduped)
  }, [])
  const unregisterPermissionPromptHandler = useCallback((id: string) => {
    permissionPromptHandlersRef.current.delete(id)
  }, [])

  // ---- Enabled permission modules (persisted to localStorage) ----
  const [enabledPermissionModules, setEnabledPermissionModules] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('enabledPermissionModules')
      const known = localStorage.getItem('knownPermissionModules')
      return restoreEnabledPermissionModules(saved ? JSON.parse(saved) : undefined, known ? JSON.parse(known) : undefined)
    } catch (error) {
      console.warn('Failed to load enabled permission modules:', error)
      return normalizeEnabledPermissionModules()
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem('enabledPermissionModules', JSON.stringify(enabledPermissionModules))
      localStorage.setItem('knownPermissionModules', JSON.stringify(permissionModuleRegistry.map(module => module.id)))
    } catch (error) {
      console.warn('Failed to persist enabled permission modules:', error)
    }
  }, [enabledPermissionModules, permissionModuleRegistry])

  useEffect(() => {
    setEnabledPermissionModules(prev => normalizeEnabledPermissionModules(prev))
  }, [normalizeEnabledPermissionModules])

  // Sync module helpers into the PermissionQueueManager
  const svc = getWalletService()
  useEffect(() => {
    svc.permissionQueue.enabledPermissionModules = enabledPermissionModules
    svc.permissionQueue.setPermissionsModuleHelpers(getPermissionModuleById as any, permissionPromptHandlersRef.current)
  }, [enabledPermissionModules, getPermissionModuleById, svc])

  // Permissions config is loaded from localStorage inside getWalletService()
  // before React mounts, so the primed _queueSnapshot already reflects the
  // saved value. Loading here in a useEffect creates a race against
  // useSyncExternalStore's subscribe phase and the snapshot update is lost.

  // ---- Dark mode for permission prompts ----
  const tokenPromptPaletteMode = useMemo<import('@mui/material').PaletteMode>(() => {
    const pref = (svc.settings as any)?.theme?.mode ?? 'system'
    if (pref === 'system') return prefersDarkMode ? 'dark' : 'light'
    return pref === 'dark' ? 'dark' : 'light'
  }, [(svc.settings as any)?.theme?.mode, prefersDarkMode])

  // ---- React adapter hook — provides all the context values ----
  const walletServiceValues = useWalletService()


  // ---- HTTP bridge integration ----
  const { managers, activeProfile, appWalletReady } = walletServiceValues
  const recentOriginsRef = useRef<Map<string, number>>(new Map())
  const profileStorageKey = activeProfile?.id ? Utils.toBase64(activeProfile.id) : ''
  const updateRecentAppWrapper = useCallback(async (profileId: string, origin: string): Promise<void> => {
    try {
      const cacheKey = `${profileId}:${origin}`
      const now = Date.now()
      const lastProcessed = recentOriginsRef.current.get(cacheKey)
      if (lastProcessed && now - lastProcessed < 5000) return
      recentOriginsRef.current.set(cacheKey, now)
      await updateRecentApp(profileId, origin)
      window.dispatchEvent(new CustomEvent('recentAppsUpdated', { detail: { profileId, origin } }))
    } catch (error) { console.debug('Error tracking recent app:', error) }
  }, [])

  // Read the imperative snapshot instead of the render closure: profile
  // transitions must update the app bridge before accepting another request.
  const appSessionRef = useRef<{
    rawWallet: WalletInterface;
    manager: WalletPermissionsManager;
    profileKey: string;
    network: string;
    wallet: RequestInterceptorWallet;
    context: HttpWalletSessionContext;
  }>()
  const refreshAppWallet = useCallback(async (): Promise<void> => {
    const initial = svc.getSnapshot()
    let interceptorWallet: RequestInterceptorWallet | undefined
    try {
      const current = await getReadyAppWalletSnapshot(svc)
      const permissionsManager = current.managers.permissionsManager
      const profile = current.activeProfile
      if (!permissionsManager || !profile?.id) throw new Error('The wallet is not ready for app requests.')
      const previous = appSessionRef.current
      const profileKey = Utils.toBase64(profile.id)
      if (previous?.rawWallet === current.wallet && previous.manager === permissionsManager &&
          previous.profileKey === profileKey && previous.network === current.selectedNetwork) {
        interceptorWallet = previous.wallet
        await onWalletReady(interceptorWallet, previous.context)
        return
      }
      const args = [permissionsManager, profileKey, updateRecentAppWrapper] as const
      if (colorTrial && isTtnColorBridgeEnabled(current.selectedNetwork) && !current.useRemoteStorage) {
        const { TtnColorAppWallet } = await import('../../integrations/color-ttn/appWallet')
        const active = () => svc.selectedNetwork === 'ttn' && !svc.useRemoteStorage && isAppWalletSnapshotCurrent(svc, current)
        if (!active()) throw new Error('The TTN profile changed while connecting apps.')
        interceptorWallet = new TtnColorAppWallet({
          identityKey: profile.identityKey,
          active,
          guard: window.electronAPI.colorGuard,
          provider: createColorProvider(COLOR_TTN_BRIDGE)
        }, ...args)
      } else {
        interceptorWallet = new RequestInterceptorWallet(...args)
      }
      const sessionContext: HttpWalletSessionContext = {
        identityKey: profile.identityKey,
        network: current.selectedNetwork === 'main' ? 'mainnet' : 'testnet',
        assertCurrent: () => {
          if (!isAppWalletSnapshotCurrent(svc, current) || svc.selectedNetwork !== current.selectedNetwork) throw new WalletSessionError();
        },
      }
      appSessionRef.current = { rawWallet: current.wallet, manager: permissionsManager, profileKey, network: current.selectedNetwork, wallet: interceptorWallet, context: sessionContext }
      await onWalletReady(interceptorWallet, sessionContext)
      if (!isAppWalletSnapshotCurrent(svc, current)) {
        throw new Error('The wallet changed while reconnecting apps. Try again when it is ready.')
      }
    } catch (error) {
      // A superseded refresh must not disconnect the newer profile's bridge.
      const latest = svc.getSnapshot()
      if (interceptorWallet) clearWalletForHttpRoute(interceptorWallet)
      else if (latest.wallet === initial.wallet && latest.managers.permissionsManager === initial.managers.permissionsManager) clearWalletForHttpRoute()
      throw error
    }
  }, [svc, onWalletReady, updateRecentAppWrapper])

  // The permissions manager exists before backend services finish starting, so
  // wait for the wallet to be ready. Until onWalletReady runs, the renderer has
  // no HTTP listener and every app request hangs.
  useEffect(() => {
    if (!appWalletReady || !managers.permissionsManager || !profileStorageKey) return
    void refreshAppWallet().catch(error => console.error('[WalletContext] App bridge refresh failed:', error))
  }, [appWalletReady, managers.permissionsManager, profileStorageKey, refreshAppWallet])

  // App requests outside the permission queue (ECPM, permission modules): the popup by the tray
  // icon while the app is in the background, as for the queue (approvalSurface.ts).
  const approvalFocusRequested = useCallback(() => requestApprovalFocus(onFocusRequested), [onFocusRequested])
  const approvalFocusRelinquished = useCallback(async () => {
    if (releaseApprovalFocus()) return
    await onFocusRelinquished()
  }, [onFocusRelinquished])

  // ---- Context value ----
  const contextValue = useMemo<WalletContextValue>(() => ({
    ...walletServiceValues,
    refreshAppWallet,
  }), [walletServiceValues, refreshAppWallet])

  return (
    <WalletContext.Provider value={contextValue}>
      {children}
      <DebitReview manager={appWalletReady && !walletServiceValues.switchingNetwork ? managers.permissionsManager : undefined} chain={walletServiceValues.chain} />
      <PermissionPromptHost>
        <EcpmPrompt session={svc.permissionQueue.ecpmSession} onFocusRequested={approvalFocusRequested} />
        {permissionModuleRegistry.map(module => {
          if (!enabledPermissionModules.includes(module.id) || !module.Prompt) return null
          const Prompt = module.Prompt
          return (
            <Prompt
              key={module.id}
              id={module.id}
              paletteMode={tokenPromptPaletteMode}
              isFocused={isFocused}
              onFocusRequested={approvalFocusRequested}
              onFocusRelinquished={approvalFocusRelinquished}
              onRegister={registerPermissionPromptHandler}
              onUnregister={unregisterPermissionPromptHandler}
            />
          )
        })}
      </PermissionPromptHost>
    </WalletContext.Provider>
  )
}
