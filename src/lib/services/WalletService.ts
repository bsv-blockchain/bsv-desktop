/**
 * WalletService — wallet lifecycle state machine.
 *
 * Extracted from WalletContext to eliminate:
 *  - 12-dependency wallet manager init useEffect (now: explicit initialize() call)
 *  - 3 competing paths to 'configured' state (now: single configure() method)
 *  - walletManagerInitInFlightRef escape hatch (now: this._initInFlight)
 *  - Snapshot management scattered across multiple effects and callbacks
 *
 * Lifecycle:
 *   'unconfigured' → configure() → 'configured'
 *   'configured' → initialize() → 'initializing' → 'authenticated' → 'ready'
 *   any → logout() → 'unconfigured'
 *   any → error → 'error'
 *
 * React integration: subscribe to 'stateChanged' events to drive re-renders.
 */

import {
  WalletAuthenticationManager,
  CWIStyleWalletManager,
  SimpleWalletManager,
  WalletPermissionsManager,
  WalletStorageManager,
  OverlayUMPTokenInteractor,
  WalletSigner,
  StorageClient,
  TwilioPhoneInteractor,
  DevConsoleInteractor,
  WABClient,
  Wallet,
  PrivilegedKeyManager,
  WalletSettingsManager,
  type WalletSettings,
} from '@bsv/wallet-toolbox-client'
import { createServices, deriveArcadeCallbackToken } from './createServices'
import { setTxStatusScope } from '../txStatusScope'
import {
  PrivateKey,
  SHIPBroadcaster,
  Utils,
  LookupResolver,
  WalletInterface,
  CachedKeyDeriver,
} from '@bsv/sdk'
import { toast } from '../utils/toast'
import { EventEmittable } from './EventEmittable'
import { PermissionQueueManager } from './PermissionQueueManager'
import { PeerPayManager } from './PeerPayManager'
import { MessageBoxAutoReceiver, RECEIVED_RECORDS_PREFIX } from './MessageBoxAutoReceiver'
import { DirectPayManager } from './DirectPayManager'
import { WalletBackup, canBackUp } from './backupCache/walletBackup'
import { restoreOnFirstOpen } from './backupCache/firstOpen'
import { BACKUP_LOCAL_KEY_PREFIXES } from './backupCache/constants'
import { StorageElectronIPC } from '../StorageElectronIPC'
import { WalletDataStorageManager } from '../walletPortability/WalletDataStorageManager'
import { BackupUnavailableError, checkBackupCoverage } from './backupStorage'
import { isLocalStoreActive } from './localStoreActive'
import { WalletDataSession, walletDataCall } from '../walletPortability/session'
import * as secrets from './secrets'
import { deriveMnemonicWallet, verifyMnemonicWallet } from '../utils/mnemonicRecovery'
import { profileLabel } from './profileLabel'
import { MnemonicProfileWalletManager, defaultMnemonicProfiles, parseMnemonicProfiles, type MnemonicProfilesState } from './MnemonicProfileWalletManager'
import { ttnStudioOrigin } from '../../../electron/ttnPackage'
import { DEFAULT_CHAIN, ADMIN_ORIGINATOR, DEFAULT_SETTINGS, MESSAGEBOX_HOST } from '../config'
import {
  type DisplayPreferences,
  loadDisplayPreferences,
  saveDisplayPreferences,
  seedDisplayPreferences,
  withDisplayPreferences,
} from '../utils/displayPreferences'
import { ALL_DIRECT_PAY_SETTINGS_KEYS, loadDirectPaySettings } from '../utils/directPaySettings'
import { KEPT_DIRECT_PAYMENTS_PREFIX } from '../pages/Dashboard/Payments/directPayments'
import type { LoginType, WABConfig } from '../WalletContext'
import type { WalletProfile } from '../types/WalletProfile'
import { defaultNetworkSettingsMap, isTtnMessageBox, isWalletNetwork, overlayPreset, normalizeMessageBoxUrl, normalizeNetworkSettings, restoreNetworkSettings, type NetworkSettings, type NetworkSettingsMap, type WalletNetwork } from '../networkConfig'
import { setWocEndpoints } from '../utils/woc'
import { isHttpBridgePaused, setHttpBridgePaused, walletChangeBlocker } from './httpBridgeSession'
import { clearWalletForHttpRoute } from '../../onWalletReady'
import { readWalletLabel } from './walletLabels'
import { SKIP_BACKUP_CHECK_KEY } from '../utils/devSettings'
import { trayWork } from './trayActivity'

// Device-local payment state a logout must not drop: the MessageBox and nearby outboxes,
// the direct-pay settings plus its retry and idempotency lists, and the record of message
// box payments received automatically. Removing the wallet
// from the device wipes them with everything else, except the keys below.
const PAYMENT_STATE_KEY_PREFIXES = ['epic-unsafe/', 'peerpay-outbox-v1:', 'nearby-payment-v1:', 'direct-pay-', RECEIVED_RECORDS_PREFIX]

function isPaymentStateKey(key: string): boolean {
  return (ALL_DIRECT_PAY_SETTINGS_KEYS as readonly string[]).includes(key) || PAYMENT_STATE_KEY_PREFIXES.some(prefix => key.startsWith(prefix))
}

// Kept even when the wallet is removed: payment requests, and direct payments this device
// acknowledged as received but has not added to the wallet yet. Their payers will not resend
// them and only this device has their derivation (Ruling 36); the lists are keyed by identity
// and network, so the same wallet opened here again adds them, and no other wallet sees them.
// Also kept: the device's auto-lock choice (a preference of this computer, not of a wallet).
// Not kept, on purpose: address contacts (`contacts-addresses-v1:`) and private transaction notes
// (`activity-notes-v1:`, activity/actionNotes.ts) are the wallet's own data on this computer and
// go with the rest of it.
// Also kept: the encrypted history backup's device id, cursors, restore state and opt-out (backupCache/constants.ts).
const ALWAYS_KEPT_KEY_PREFIXES = ['payReq_', KEPT_DIRECT_PAYMENTS_PREFIX, 'autoLockMinutes', 'lockOnSystemSleep', SKIP_BACKUP_CHECK_KEY, ...BACKUP_LOCAL_KEY_PREFIXES]

/**
 * Forget this computer's wallet state in local storage. Payment requests and kept direct
 * payments are always kept; with `preservePayments`, so are the payment outboxes and the rest
 * of the direct-pay state, which a payment still in flight depends on. Shared by logout,
 * remove-wallet and the forgotten-device-password reset, so they clear exactly the same keys.
 */
export function clearLocalWalletStorage({ preservePayments }: { preservePayments: boolean }, storage: Storage = localStorage): void {
  const preservedKeys: Record<string, string> = {}
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && (ALWAYS_KEPT_KEY_PREFIXES.some(prefix => key.startsWith(prefix)) || (preservePayments && isPaymentStateKey(key)))) {
      preservedKeys[key] = storage.getItem(key) ?? ''
    }
  }

  storage.clear()

  for (const [key, value] of Object.entries(preservedKeys)) {
    storage.setItem(key, value)
  }
}

export type WalletLifecycle =
  | 'unconfigured'
  | 'configured'
  | 'initializing'
  | 'authenticated'
  | 'ready'
  | 'error'

// State exposed to React via snapshot
export type WalletServiceSnapshot = {
  lifecycle: WalletLifecycle
  // Config
  loginType: LoginType
  wabUrl: string
  wabInfo: any
  selectedAuthMethod: string
  selectedNetwork: WalletNetwork
  networkSettings: NetworkSettingsMap
  switchingNetwork: boolean
  /** while switching networks: where from, and where to (for the "Opening your wallet on…" screen) */
  switchingFrom?: WalletNetwork
  switchingTo?: WalletNetwork
  selectedStorageUrl: string
  messageBoxUrl: string
  useRemoteStorage: boolean
  useMessageBox: boolean
  backupStorageUrls: string[]
  adminOriginator: string
  // Runtime
  managers: {
    walletManager?: any
    permissionsManager?: WalletPermissionsManager
    settingsManager?: WalletSettingsManager
    storageManager?: WalletStorageManager
  }
  /**
   * Raw, unwrapped `Wallet` from `@bsv/wallet-toolbox`. Standalone — deliberately
   * kept out of `managers` so it's never confused with the permission-aware
   * `permissionsManager`. Used for internal wallet-toolbox plumbing that calls
   * wallet methods without an originator (e.g. `StorageClient`'s BRC-103
   * handshake calls `wallet.createHmac` directly). Routing those through
   * `permissionsManager` throws "Originator is required for permission checks".
   *
   * App-originated requests (anything carrying an originator from a third
   * party) must go through `managers.permissionsManager`, not this field.
   */
  wallet?: WalletInterface
  settings: WalletSettings
  activeProfile: WalletProfile | null
  snapshotLoaded: boolean
  initializingBackendServices: boolean
}

type WalletServiceEvents = {
  stateChanged: WalletServiceSnapshot
}

export class WalletService extends EventEmittable<WalletServiceEvents> {
  // ---- Service composition ----
  readonly permissionQueue: PermissionQueueManager
  readonly peerPay: PeerPayManager
  readonly directPay: DirectPayManager
  /** Takes message box payments into the open wallet without a click. */
  readonly messageBoxReceiver: MessageBoxAutoReceiver

  // ---- Lifecycle ----
  private _lifecycle: WalletLifecycle = 'unconfigured'
  private _initInFlight = false
  /** Set while the wallet is being removed, so nothing reopens it from the old snapshot. */
  private _removingWallet = false
  private _startupError = ''

  // ---- Config state (previously multiple useState hooks) ----
  private _loginType: LoginType = 'mnemonic'
  private _wabUrl = ''
  private _wabInfo: any = null
  private _selectedAuthMethod = ''
  private _selectedNetwork: WalletNetwork = DEFAULT_CHAIN
  private _networkSettings = defaultNetworkSettingsMap()
  private _switchingNetwork = false
  private _switchingFrom: WalletNetwork | undefined
  private _switchingTo: WalletNetwork | undefined
  private _selectedStorageUrl = ''
  private _messageBoxUrl = MESSAGEBOX_HOST
  private _useRemoteStorage = false
  private _useMessageBox = DEFAULT_CHAIN !== 'ttn'
  private _backupStorageUrls: string[] = []
  private _adminOriginator = ADMIN_ORIGINATOR
  /** Profiles of a modern recovery-phrase wallet (m/0'/n'). Saved in the snapshot config. */
  private _mnemonicProfiles: MnemonicProfilesState = defaultMnemonicProfiles()

  // ---- Runtime state ----
  walletData?: WalletDataSession
  private _walletDataGeneration = 0
  private _managers: WalletServiceSnapshot['managers'] = {}
  private _wallet?: WalletInterface
  /** Settings as stored on chain by WalletSettingsManager (trust network only). */
  private _settings: WalletSettings = DEFAULT_SETTINGS
  /**
   * Appearance and display currency live on this device, like language, so
   * switching them is free and works in an empty wallet. They are never
   * written to the wallet settings token.
   */
  private _displayPrefs: DisplayPreferences = loadDisplayPreferences()
  private _effectiveSettings: WalletSettings = withDisplayPreferences(DEFAULT_SETTINGS, this._displayPrefs)
  private _activeProfile: WalletProfile | null = null
  private _snapshotLoaded = false
  private _initializingBackendServices = false
  /** The open profile's encrypted backup (services/backupCache); undefined when it cannot back up. */
  private _backup?: WalletBackup

  // ---- Callbacks provided by React UI ----
  private _passwordRetriever?: (reason: string, test: (pw: string) => boolean) => Promise<string>
  private _recoveryKeySaver?: (key: number[]) => Promise<true>
  private _walletFunder?: (presentationKey: number[], wallet: WalletInterface, adminOriginator: string) => Promise<void>

  constructor() {
    super()
    this.permissionQueue = new PermissionQueueManager()
    this.peerPay = new PeerPayManager(() => this._selectedNetwork)
    this.directPay = new DirectPayManager()
    this.messageBoxReceiver = new MessageBoxAutoReceiver()

    // Propagate sub-service changes as stateChanged
    this.permissionQueue.on('snapshot', () => this._emitState())
    this.peerPay.on('changed', () => this._emitState())
    this.directPay.on('changed', () => this._emitState())
  }

  // ------------------------------------------------------------------
  // Public read-only accessors
  // ------------------------------------------------------------------

  get loginType() { return this._loginType }
  get wabUrl() { return this._wabUrl }
  get selectedNetwork() { return this._selectedNetwork }
  get selectedStorageUrl() { return this._selectedStorageUrl }
  get messageBoxUrl() { return this._messageBoxUrl }
  get useRemoteStorage() { return this._useRemoteStorage }
  get useMessageBox() { return this._useMessageBox }
  get backupStorageUrls() { return this._backupStorageUrls }
  get adminOriginator() { return this._adminOriginator }
  get managers() { return this._managers }
  /** The open profile's backup, or undefined (not a recovery-phrase wallet, remote storage, or no backup network). */
  get backup() { return this._backup }
  get wallet() { return this._wallet }
  get settings() { return this._effectiveSettings }
  get displayPreferences() { return this._displayPrefs }
  get activeProfile() { return this._activeProfile }
  get snapshotLoaded() { return this._snapshotLoaded }
  get initializingBackendServices() { return this._initializingBackendServices }
  get lifecycle() { return this._lifecycle }
  get startupError() { return this._startupError }

  getSnapshot(): WalletServiceSnapshot {
    return {
      lifecycle: this._lifecycle,
      loginType: this._loginType,
      wabUrl: this._wabUrl,
      wabInfo: this._wabInfo,
      selectedAuthMethod: this._selectedAuthMethod,
      selectedNetwork: this._selectedNetwork,
      networkSettings: this._networkSettings,
      switchingNetwork: this._switchingNetwork,
      switchingFrom: this._switchingFrom,
      switchingTo: this._switchingTo,
      selectedStorageUrl: this._selectedStorageUrl,
      messageBoxUrl: this._messageBoxUrl,
      useRemoteStorage: this._useRemoteStorage,
      useMessageBox: this._useMessageBox,
      backupStorageUrls: this._backupStorageUrls,
      adminOriginator: this._adminOriginator,
      managers: this._managers,
      wallet: this._wallet,
      settings: this._effectiveSettings,
      activeProfile: this._activeProfile,
      snapshotLoaded: this._snapshotLoaded,
      initializingBackendServices: this._initializingBackendServices,
    }
  }

  // ------------------------------------------------------------------
  // React UI callbacks registration
  // ------------------------------------------------------------------

  setPasswordRetriever(fn: (reason: string, test: (pw: string) => boolean) => Promise<string>) {
    this._passwordRetriever = fn
    this._tryAutoInitialize()
  }

  setRecoveryKeySaver(fn: (key: number[]) => Promise<true>) {
    this._recoveryKeySaver = fn
    this._tryAutoInitialize()
  }

  setWalletFunder(fn: (presentationKey: number[], wallet: WalletInterface, adminOriginator: string) => Promise<void>) {
    this._walletFunder = fn
  }

  // ------------------------------------------------------------------
  // Configuration
  // ------------------------------------------------------------------

  /**
   * Called by WalletConfig UI when user submits the config form.
   * Single entry point replacing 3 competing paths to 'configured' status.
   */
  configure(wabConfig: WABConfig): boolean {
    const {
      wabUrl,
      wabInfo,
      method,
      network,
      storageUrl,
      useWab: useWabSetting,
      loginType: loginTypeSetting,
      messageBoxUrl,
      useRemoteStorage,
      useMessageBox,
    } = wabConfig

    const effectiveLoginType: LoginType = loginTypeSetting || (useWabSetting !== false ? 'wab' : 'mnemonic-advanced')

    try {
      if (effectiveLoginType === 'wab') {
        if (!wabUrl) { toast.error('Enter a WAB server URL.'); return false }
        if (!wabInfo || !method) { toast.error('Choose a sign-in method.'); return false }
      }
      if (ttnStudioOrigin && network !== 'ttn') { toast.error('This test wallet requires TTN.'); return false }
      if (!isWalletNetwork(network)) { toast.error('Choose a supported BSV network.'); return false }
      if (useRemoteStorage && !storageUrl) {
        toast.error('Enter a remote storage URL.')
        return false
      }

      const trimmedWabUrl = (wabUrl || '').replace(/\/+$/, '')
      const trimmedStorageUrl = (storageUrl || '').replace(/\/+$/, '')
      const trimmedMessageBoxUrl = normalizeMessageBoxUrl(messageBoxUrl)

      // Clear an existing wallet manager so initialize() rebuilds it for this configuration: when the
      // login type changes, and also when no wallet has been opened with it yet (onboarding calls
      // configure on every Create / Try out / Restore, and a leftover manager would leave the
      // service at 'configured' forever, since _tryAutoInitialize only builds when there is none).
      const unopenedManager = !!this._managers.walletManager && !this._managers.walletManager.authenticated
      if ((effectiveLoginType !== this._loginType || unopenedManager) && this._managers.walletManager) {
        console.log(`[WalletService] reconfiguring, rebuilding the wallet manager`)
        const { walletManager, permissionsManager, settingsManager, ...rest } = this._managers
        this._managers = rest
        this._wallet = undefined
        this._initInFlight = false
      }

      this._loginType = effectiveLoginType
      this._wabUrl = trimmedWabUrl
      this._wabInfo = wabInfo
      this._selectedAuthMethod = method
      this._selectedNetwork = network
      this._selectedStorageUrl = trimmedStorageUrl
      this._messageBoxUrl = trimmedMessageBoxUrl
      this._useRemoteStorage = useRemoteStorage || false
      this._useMessageBox = useMessageBox !== false && (network !== 'ttn' || isTtnMessageBox(trimmedMessageBoxUrl))
      this._captureSelectedNetworkSettings()
      setWocEndpoints(this._networkSettings)

      // Sync to permissionQueue
      this.permissionQueue.adminOriginator = this._adminOriginator

      this._lifecycle = 'configured'
      this._emitState()
      // No toast: this runs as onboarding starts (Create / Restore), where there's nothing to confirm yet.
      this._tryAutoInitialize()
      return true
    } catch (error: any) {
      console.error('[WalletService] configure error:', error)
      toast.error("Couldn't apply settings")
      return false
    }
  }

  /**
   * Restore config from an existing V3 snapshot.
   * Replaces the early config-restoration useEffect in WalletContext.
   * Call this once on app startup before calling initialize().
   */
  restoreConfigFromSnapshot() {
    const snap = secrets.getSnapshot()
    if (!snap || this._lifecycle !== 'unconfigured') return

    try {
      const snapArr = Utils.toArray(snap, 'base64')
      const { config } = this._loadEnhancedSnapshot(snapArr)
      if (!config) {
        this._startupError = 'This saved wallet needs its original settings. Its snapshot is kept safe. Recover it from a wallet data file, or open it with the BSV Browser version that created it.'
        return
      }

      console.log('[WalletService] Restoring config from V3 snapshot')
      this._wabUrl = config.wabUrl || ''
      if (ttnStudioOrigin && config.network !== 'ttn') throw Error('This test wallet requires TTN.')
      this._selectedNetwork = isWalletNetwork(config.network) ? config.network : DEFAULT_CHAIN
      this._networkSettings = restoreNetworkSettings(config.networkSettings)
      this._selectedStorageUrl = config.storageUrl || ''
      this._messageBoxUrl = normalizeMessageBoxUrl(config.messageBoxUrl?.trim() || this._networkSettings[this._selectedNetwork].messageBoxUrl)
      this._selectedAuthMethod = config.authMethod || ''
      this._loginType = config.loginType
        ? config.loginType
        : (config.useWab !== false ? 'wab' : 'mnemonic-advanced')
      this._useRemoteStorage = config.useRemoteStorage !== undefined
        ? config.useRemoteStorage
        : !!config.storageUrl
      const enabled = config.useMessageBox ?? config.networkSettings?.[this._selectedNetwork]?.useMessageBox ?? true
      this._useMessageBox = enabled && (this._selectedNetwork !== 'ttn' || isTtnMessageBox(this._messageBoxUrl))
      this._backupStorageUrls = config.backupStorageUrls || []
      // Profiles saved before each had its own network run on the wallet's network. The open
      // profile always runs on the network the snapshot opens (config.network), as older versions expect.
      const profiles = parseMnemonicProfiles(config.mnemonicProfiles, this._selectedNetwork)
      this._mnemonicProfiles = { ...profiles, profiles: profiles.profiles.map(p => p.index === profiles.active ? { ...p, network: this._selectedNetwork } : p) }
      this._captureSelectedNetworkSettings()
      setWocEndpoints(this._networkSettings)

      this.permissionQueue.adminOriginator = this._adminOriginator
      this._lifecycle = 'configured'
      this._emitState()
      console.log('[WalletService] Config restored, ready to initialize')
    } catch (err) {
      this._startupError = "Couldn't read the saved wallet settings. Your snapshot and keys are kept safe. Open your wallet data files to recover."
      console.error('[WalletService] Failed to restore config from snapshot:', err)
    }
  }

  /**
   * Fetch WAB server info. For new users with WAB auto-config.
   */
  async fetchAndAutoConfig(): Promise<void> {
    if (!secrets.getSnapshot() && this._lifecycle === 'unconfigured' && this._loginType === 'wab' && this._wabUrl) {
      try {
        const response = await fetch(`${this._wabUrl}/info`)
        if (!response.ok) throw new Error(`Server responded with ${response.status}`)
        const info = await response.json()
        this._wabInfo = info
        if (info.supportedAuthMethods?.length === 1) {
          this._selectedAuthMethod = info.supportedAuthMethods[0]
        }
        if (info.supportedAuthMethods?.length > 0) {
          this._selectedAuthMethod = this._selectedAuthMethod || info.supportedAuthMethods[0]
          this._lifecycle = 'configured'
          this._emitState()
          this._tryAutoInitialize()
        }
      } catch (error: any) {
        console.error('[WalletService] Error fetching WAB info:', error)
        toast.error("Couldn't reach the WAB server")
      }
    }
  }

  // ------------------------------------------------------------------
  // Wallet manager initialization
  // ------------------------------------------------------------------

  /** Save each network independently, including its optional remote storage. */
  private _captureSelectedNetworkSettings(overrides?: { backupStorageUrls?: string[]; messageBoxUrl?: string; useMessageBox?: boolean }) {
    const useMessageBox = overrides?.useMessageBox ?? this._useMessageBox
    this._networkSettings = {
      ...this._networkSettings,
      [this._selectedNetwork]: {
        ...this._networkSettings[this._selectedNetwork],
        storageUrl: this._useRemoteStorage ? this._selectedStorageUrl : '',
        messageBoxUrl: normalizeMessageBoxUrl(overrides?.messageBoxUrl ?? this._messageBoxUrl),
        useMessageBox,
        backupStorageUrls: [...(overrides?.backupStorageUrls ?? this._backupStorageUrls)],
      },
    }
  }

  /**
   * Rebuild from the same authenticated snapshot against another chain's data.
   * App requests and pending permission decisions must finish before switching.
   * If a service cannot open, restore the previous configuration and wallet.
   */
  async applyNetworkSettings(network: WalletNetwork, settings: NetworkSettings): Promise<void> {
    const resolved = normalizeNetworkSettings(network, settings)
    if (network === 'ttn' && settings.useMessageBox && !resolved.useMessageBox) {
      throw new Error('Enter the HTTPS address of your TeraTestNet Message Box or turn it off.')
    }
    if (isHttpBridgePaused() || this._switchingNetwork || this._initInFlight || this._lifecycle !== 'ready' || !this._wallet) {
      throw new Error('Wait for the wallet to finish opening before changing networks.')
    }
    const identityWallet = this._wallet
    const identityKey = (await identityWallet.getPublicKey({ identityKey: true })).publicKey
    if (isHttpBridgePaused() || this._switchingNetwork || this._lifecycle !== 'ready' || this._wallet !== identityWallet) throw new Error('The wallet is already changing. Try again when it is ready.')
    const pending = this._pendingWalletWork('changing networks')
    if (pending) throw new Error(pending)
    await this._reopenOnNetwork({
      network,
      settings: { ...this._networkSettings, [network]: resolved },
      identityKey,
      previousIdentity: identityKey,
      // A recovery-phrase wallet: only the open profile moves to the new network.
      prepare: manager => { if (manager instanceof MnemonicProfileWalletManager) manager.setActiveProfileNetwork(network) },
    })
  }

  /**
   * Open another recovery-phrase profile. A profile on the wallet's network opens in place; one
   * on another network reopens the wallet on that network, as a network change does, and a
   * failure reopens the previous profile on the previous network. The caller (the profile
   * sheet) has checked that the wallet is idle, holds a user operation and pauses apps.
   */
  async switchMnemonicProfile(profileId: number[]): Promise<void> {
    const manager = this._managers.walletManager
    if (!(manager instanceof MnemonicProfileWalletManager)) {
      await manager?.switchProfile(profileId)
      return
    }
    const network = manager.networkOf(profileId)
    if (network === this._selectedNetwork) {
      await manager.switchProfile(profileId)
      return
    }
    if (this._switchingNetwork || this._initInFlight || this._lifecycle !== 'ready' || !this._wallet) {
      throw new Error('Wait for the wallet to finish opening before changing profiles.')
    }
    if (this._pendingDecisions()) throw new Error('Finish the current app request or payment approval before changing profiles.')
    const openKey = manager.openPrimaryKey
    if (!openKey) throw new Error('Wait for the wallet to finish opening before changing profiles.')
    await this._reopenOnNetwork({
      network,
      settings: this._networkSettings,
      identityKey: Utils.toHex(profileId),
      previousIdentity: new PrivateKey(openKey).toPublicKey().toString(),
      prepare: current => { if (current instanceof MnemonicProfileWalletManager) current.selectProfile(profileId) },
    })
  }

  /**
   * Rebuild from the same authenticated snapshot against another chain's data: select `network`
   * with `settings`, let `prepare` change the profile list, save, reopen and check that
   * `identityKey` opened. If anything fails, restore the previous configuration and wallet.
   * App requests and pending permission decisions must finish before this runs.
   */
  private async _reopenOnNetwork({ network, settings, identityKey, previousIdentity, prepare }: {
    network: WalletNetwork
    settings: NetworkSettingsMap
    identityKey: string
    /** The identity open now: a failure reopens it. */
    previousIdentity: string
    prepare?: (manager: any) => void
  }): Promise<void> {
    if (ttnStudioOrigin && network !== 'ttn') throw Error('This test wallet requires TTN.')
    // Pause synchronously so another app cannot start between the guard and
    // snapshot capture. Storage close drains already-running in-app operations.
    const previousNetwork = this._selectedNetwork
    const previousSnapshot = this.saveEnhancedSnapshot()
    const previousSettings = this._networkSettings
    // A profile switch arrives with apps already paused by its caller: leave them as found.
    const wasPaused = isHttpBridgePaused()
    this._switchingNetwork = true
    this._switchingFrom = previousNetwork
    this._switchingTo = network
    setHttpBridgePaused(true)
    this._emitState()

    const closeCurrentWallet = () => this._closeOpenWallet()
    const reopen = async (expected: string) => {
      await closeCurrentWallet()
      await this.initialize()
      if (this.getSnapshot().lifecycle !== 'ready' || !this._wallet) {
        throw new Error(this._startupError || "The wallet couldn't connect to this network's services. Check the service URLs and try again.")
      }
      const reopenedIdentity = (await this._wallet.getPublicKey({ identityKey: true })).publicKey
      if (reopenedIdentity !== expected) throw new Error("The wallet identity changed unexpectedly, so you're still on the previous network.")
    }
    const select = (chain: WalletNetwork, map: NetworkSettingsMap) => {
      this._selectedNetwork = chain
      this._networkSettings = map
      const current = map[chain]
      this._selectedStorageUrl = current.storageUrl
      this._useRemoteStorage = Boolean(current.storageUrl)
      this._messageBoxUrl = current.messageBoxUrl
      this._useMessageBox = current.useMessageBox !== false
      this._backupStorageUrls = [...current.backupStorageUrls]
    }

    try {
      select(network, settings)
      prepare?.(this._managers.walletManager)
      // Persist the target configuration with the current identity snapshot
      // before the old manager is detached. Secrets stay inside the vault.
      await secrets.persistSnapshot(this.saveEnhancedSnapshot())
      await reopen(identityKey)
      await secrets.persistSnapshot(this.saveEnhancedSnapshot())
      window.dispatchEvent(new CustomEvent('balance-changed'))
      window.dispatchEvent(new CustomEvent('wallet-network-changed', { detail: { chain: network } }))
    } catch (error) {
      select(previousNetwork, previousSettings)
      try {
        await secrets.persistSnapshot(previousSnapshot)
        await reopen(previousIdentity)
        // Also restore the nonsecret boot configuration after a failed switch.
        await secrets.persistSnapshot(this.saveEnhancedSnapshot())
      } catch (restoreError) {
        console.error('[WalletService] Previous network could not reopen:', restoreError)
        // A vault failure can happen after the target wallet opened. Never
        // expose that wallet under the restored chain's configuration.
        await closeCurrentWallet().catch(cleanupError => console.warn('[WalletService] Failed network cleanup:', cleanupError))
        this._startupError = "The network change couldn't be saved or undone. Your wallet keys are safe. Restart BSV Browser before you continue."
        this._lifecycle = 'error'
      }
      throw error
    } finally {
      this._switchingNetwork = false
      this._switchingFrom = undefined
      this._switchingTo = undefined
      setHttpBridgePaused(wasPaused)
      this._emitState()
    }
  }

  /** Detach and close the open wallet: app route, payment clients, manager and storage. */
  private async _closeOpenWallet(): Promise<void> {
    clearWalletForHttpRoute()
    this._walletDataGeneration++
    const previousSession = this.walletData
    const previousManager = this._managers.walletManager
    this.walletData = undefined
    this.permissionQueue.setPermissionsManager(null)
    this._managers = {}
    this._wallet = undefined
    this._activeProfile = null
    this._snapshotLoaded = false
    this._lifecycle = 'configured'
    setWocEndpoints(this._networkSettings)
    setTxStatusScope(undefined)
    // Detach old balances/managers before sub-services emit the new chain.
    this._emitState()
    const cleanup = await Promise.allSettled([
      // First: it stops at once, before suspendClient() closes the websocket it listens on.
      this.messageBoxReceiver.stop(),
      this.peerPay.suspendClient(),
      this.directPay.stop(),
      Promise.resolve().then(() => previousManager?.destroy?.()),
      (async () => {
        try { await previousSession?.close() }
        finally {
          if (previousSession && window.electronAPI?.storage?.releaseNetwork) {
            const released = await window.electronAPI.storage.releaseNetwork(previousSession.identityKey, previousSession.chain)
            if (!released.success) throw new Error(released.error || "The previous network couldn't close safely. Try again.")
          }
        }
      })(),
    ])
    const failed = cleanup.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failed) throw failed.reason
  }

  /**
   * Why a wallet change (`action`) must wait: an app request, payment or permission decision it
   * would cut off, or the background retry of kept direct payments (which is asked to stop);
   * '' when nothing holds the wallet.
   */
  private _pendingWalletWork(action: string): string {
    return walletChangeBlocker(`Finish the current app request or payment approval before ${action}.`, this._pendingDecisions())
  }

  /** An app request or permission decision is waiting. */
  private _pendingDecisions(): boolean {
    const queues = this.permissionQueue.getSnapshot()
    return queues.groupPhase === 'pending' || Object.entries(queues).some(([key, value]) => key.endsWith('Requests') && Array.isArray(value) && value.length > 0)
  }

  /**
   * Create the wallet manager and load snapshot.
   * Replaces the massive 12-dependency useEffect in WalletContext.
   * Called explicitly when all prerequisites are met.
   */
  async initialize(): Promise<void> {
    const directKeyMode = this._loginType === 'direct-key' || this._loginType === 'mnemonic'
    const hasCredentials = directKeyMode || (this._passwordRetriever && this._recoveryKeySaver)

    if (
      !hasCredentials ||
      this._lifecycle !== 'configured' ||
      this._managers.walletManager ||
      this._initInFlight
    ) {
      return
    }

    this._initInFlight = true
    this._startupError = ''
    this._lifecycle = 'initializing'
    this._emitState()

    try {
      const networkPreset = overlayPreset(this._selectedNetwork, 'testnet')
      const resolver = new LookupResolver({ networkPreset })
      const broadcaster = new SHIPBroadcaster(['tm_users'], { networkPreset })

      let walletManager: any

      if (this._loginType === 'wab') {
        const wabClient = new WABClient(this._wabUrl)
        const phoneInteractor = this._selectedAuthMethod === 'DevConsole'
          ? new DevConsoleInteractor()
          : new TwilioPhoneInteractor()
        walletManager = new WalletAuthenticationManager(
          this._adminOriginator,
          this._buildWallet.bind(this),
          new OverlayUMPTokenInteractor(resolver, broadcaster),
          this._recoveryKeySaver,
          this._passwordRetriever,
          wabClient,
          phoneInteractor
        )
      } else if (this._loginType === 'mnemonic') {
        walletManager = new MnemonicProfileWalletManager(
          this._adminOriginator,
          this._buildWallet.bind(this),
          () => secrets.getMnemonic(),
          this._mnemonicProfiles,
          () => this._selectedNetwork
        )
      } else if (directKeyMode) {
        walletManager = new SimpleWalletManager(
          this._adminOriginator,
          this._buildWallet.bind(this)
        )
      } else {
        walletManager = new CWIStyleWalletManager(
          this._adminOriginator,
          this._buildWallet.bind(this),
          new OverlayUMPTokenInteractor(resolver, broadcaster),
          this._recoveryKeySaver,
          this._passwordRetriever,
          this._walletFunder
        )
      }

      ;(window as any).walletManager = walletManager

      // Add walletManager to managers NOW so _buildWallet (called inside
      // providePrimaryKey below) can reference it when setting _snapshotLoaded.
      this._managers = { ...this._managers, walletManager }

      // Load snapshot before calling providePrimaryKey
      await this._loadWalletSnapshot(walletManager)

      // For direct-key returning users, auto-provide stored key.
      // NOTE: providePrimaryKey calls _buildWallet internally, which will advance
      // lifecycle to 'ready'. We must NOT overwrite that afterwards.
      if (this._loginType === 'mnemonic' && secrets.getSnapshot() && secrets.getMnemonic()) {
        try {
          // The saved key is always profile 0's: it anchors the phrase to this wallet.
          const anchor = deriveMnemonicWallet(secrets.getMnemonic()!)
          const storedHex = secrets.getKeyHex()?.trim().toLowerCase()
          if (storedHex && storedHex !== anchor.keyHex) {
            throw new Error("The saved recovery phrase doesn't match this wallet. Your saved wallet is unchanged.")
          }
          const profiles = walletManager as MnemonicProfileWalletManager
          const material = profiles.activeProfileIndex === 0 ? anchor : profiles.deriveProfile(profiles.activeProfileIndex)
          // The snapshot holds the key of the profile that was open when it was saved. A switch to a
          // profile on another network saves the new open profile before it reopens, so the key can
          // be another profile's of this phrase: still this wallet. It must derive from this phrase.
          if (walletManager.primaryKey) {
            const snapshotHex = Utils.toHex(walletManager.primaryKey)
            const savedIndex = profiles.profileIndexOfKey(snapshotHex)
            verifyMnemonicWallet(material.mnemonic, snapshotHex, undefined, savedIndex ?? material.profileIndex)
          }
          if (!storedHex) secrets.setKeyHex(anchor.keyHex)
          await profiles.unlockActiveProfile(material)
        } catch (err: any) {
          // A failed service build has already reported its own error.
          if ((this._lifecycle as WalletLifecycle) !== 'error') {
            this._startupError = err.message || "Couldn't unlock the saved wallet."
            console.error('[WalletService] Mnemonic unlock failed:', err)
            toast.error(err.message || "Couldn't unlock the saved wallet.")
          }
        }
      } else if (this._loginType === 'mnemonic' && secrets.getSnapshot()) {
        this._startupError = 'The recovery phrase is missing from this device. Your wallet snapshot is kept safe. Recover with your recovery phrase, backup shares or a wallet data file.'
      } else if (this._loginType === 'direct-key' && secrets.getSnapshot()) {
        const storedHex = secrets.getKeyHex()?.trim().toLowerCase() || (walletManager.primaryKey ? Utils.toHex(walletManager.primaryKey) : '')
        if (storedHex) {
          try {
            if (walletManager.primaryKey && Utils.toHex(walletManager.primaryKey) !== storedHex) {
              throw new Error("The saved key doesn't match this wallet snapshot. Your saved wallet is unchanged.")
            }
            const keyBytes = Utils.toArray(storedHex, 'hex')
            if (!secrets.getKeyHex()) secrets.setKeyHex(storedHex)
            await (walletManager as any).providePrimaryKey(keyBytes)
            await (walletManager as any).providePrivilegedKeyManager(this._createDisabledPrivilegedManager())
          } catch (err) {
            this._startupError = (err as any)?.message || "Couldn't unlock the saved wallet."
            console.warn('[WalletService] Auto-key provision failed:', err)
          }
        } else {
          this._startupError = "The saved wallet key isn't available. Your wallet snapshot is kept safe. Open your wallet data files to recover."
        }
      }

      // Only set 'authenticated' if _buildWallet hasn't already advanced us to 'ready'.
      // For WAB/CWI modes, _buildWallet hasn't run yet (user auth is still pending).
      // For direct-key auto-login, _buildWallet already ran and set 'ready'.
      if (this._lifecycle === 'initializing') {
        this._lifecycle = 'authenticated'
      }
      this._emitState()
    } catch (err: any) {
      this._startupError = err.message || "Couldn't open the saved wallet."
      console.error('[WalletService] Initialization failed:', err)
      toast.error("Couldn't open your wallet")
      this._lifecycle = 'error'
      this._emitState()
    } finally {
      this._initInFlight = false
    }
  }

  /** Retry a failed startup without deleting or rewriting any saved wallet material. */
  async retrySavedWallet(): Promise<void> {
    if (this._initInFlight || this._initializingBackendServices || this._switchingNetwork || this._wallet) return
    if (this._managers.walletManager instanceof MnemonicProfileWalletManager) {
      this._mnemonicProfiles = this._managers.walletManager.profileState
    }
    this._managers.walletManager?.destroy?.()
    this._managers = {}
    this._startupError = ''
    this._lifecycle = 'configured'
    this._emitState()
    await this.initialize()
  }

  /** Internal: called by manager when user authenticates and provides primary key. */
  private async _buildWallet(
    primaryKey: number[],
    privilegedKeyManager: any
  ): Promise<any> {
    const generation = ++this._walletDataGeneration
    let candidate: WalletDataSession | undefined
    let openedLocal: { identityKey: string; chain: WalletNetwork } | undefined
    const previousSession = this.walletData
    const walletManager = this._managers.walletManager
    // The old storage session is about to close. Its wallet and app reference
    // must stop being usable even if the replacement cannot be constructed.
    clearWalletForHttpRoute()
    this.permissionQueue.setPermissionsManager(null)
    this.walletData = undefined
    this._managers = walletManager ? { walletManager } : {}
    this._wallet = undefined
    this._activeProfile = null
    this._snapshotLoaded = false
    setTxStatusScope(undefined)
    console.log('[WalletService] Building wallet...')
    this._initializingBackendServices = true
    this._startupError = ''
    this._lifecycle = 'initializing'
    this._emitState()

    try {
      const cleanup = await Promise.allSettled([
        // First: it stops at once, before suspendClient() closes the websocket it listens on.
        this.messageBoxReceiver.stop(),
        this.peerPay.suspendClient(),
        this.directPay.stop(),
        (async () => {
          try { await previousSession?.close() }
          finally {
            if (previousSession && window.electronAPI?.storage?.releaseNetwork) {
              const released = await window.electronAPI.storage.releaseNetwork(previousSession.identityKey, previousSession.chain)
              if (!released.success) throw new Error(released.error || "The previous wallet couldn't close safely. Try again.")
            }
          }
        })(),
      ])
      const failedCleanup = cleanup.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failedCleanup) throw failedCleanup.reason
      if (generation !== this._walletDataGeneration) throw new Error('Wallet profile changed while closing storage')
      const chain = this._selectedNetwork
      const keyDeriver = new CachedKeyDeriver(new PrivateKey(primaryKey))
      const callbackToken = deriveArcadeCallbackToken(keyDeriver)
      const serviceSettings = this._networkSettings[chain]
      const services = createServices(chain, callbackToken, serviceSettings)

      let binding: { preferLocal: boolean } | undefined
      try {
        binding = await walletDataCall('binding', { identity: keyDeriver.identityKey, chain })
      } catch (error) {
        // Local storage cannot open without its binding, but a remote wallet can.
        if (!this._useRemoteStorage) throw error
        console.warn('[WalletService] Wallet data binding unavailable; continuing with remote storage:', error)
        toast.warning('Using remote storage as fallback')
      }
      if (generation !== this._walletDataGeneration) throw new Error('Wallet profile changed while opening storage')
      if (binding?.preferLocal) {
        this._useRemoteStorage = false
        this._backupStorageUrls = this._backupStorageUrls.filter(url => url !== 'LOCAL_STORAGE')
      }
      let activeStorage: any

      if (this._useRemoteStorage) {
        activeStorage = null // Created after wallet
      } else {
        // History from the backup service, for a profile this install has not opened before.
        // Before the storage services start, so the monitor never sees a replayed request.
        if (canBackUp(this._loginType, this._useRemoteStorage, chain)) {
          await this._restoreBackupOnFirstOpen(keyDeriver.identityKey, primaryKey, chain)
          if (generation !== this._walletDataGeneration) throw new Error('Wallet profile changed while restoring backup')
        }
        const electronStorage = new StorageElectronIPC(keyDeriver.identityKey, chain, serviceSettings, callbackToken)
        electronStorage.setServices(services as any)
        openedLocal = { identityKey: keyDeriver.identityKey, chain }
        await electronStorage.initializeBackendServices()
        await electronStorage.makeAvailable()
        activeStorage = electronStorage
      }

      const storageManager = new WalletDataStorageManager(keyDeriver.identityKey, activeStorage, [])
      candidate = new WalletDataSession(keyDeriver.identityKey, chain, storageManager, !this._useRemoteStorage)
      const signer = new WalletSigner(chain, keyDeriver as any, storageManager)
      const wallet = new Wallet(signer, services, undefined, privilegedKeyManager)
      // Set default settings including "Who I Am" certifier before first get().
      // config is private in the type declarations but settable at runtime.
      ;(wallet.settingsManager as any).config = { defaultSettings: DEFAULT_SETTINGS }

      if (this._useRemoteStorage) {
        const client = new StorageClient(wallet, this._selectedStorageUrl)
        await client.makeAvailable()
        await storageManager.addWalletStorageProvider(client)
      }

      // Add backup providers
      for (const backupUrl of this._backupStorageUrls) {
        try {
          if (backupUrl === 'LOCAL_STORAGE') {
            const electronStorage = new StorageElectronIPC(keyDeriver.identityKey, chain, serviceSettings)
            electronStorage.setServices(services as any)
            await electronStorage.makeAvailable()
            await storageManager.addWalletStorageProvider(electronStorage as any)
          } else {
            const backupClient = new StorageClient(wallet, backupUrl)
            await backupClient.makeAvailable()
            await storageManager.addWalletStorageProvider(backupClient)
          }
        } catch (error: any) {
          console.error('[WalletService] Failed to add backup storage:', backupUrl, error)
          toast.error("Couldn't reach backup storage")
        }
      }

      // Opening a wallet is not permission to choose a primary. Toolbox may
      // surface a disabled local store while the real primary is offline, or
      // conflicting choices from multiple devices. Only an explicit user
      // action may change that selection or copy records between stores.
      if (generation !== this._walletDataGeneration) throw new Error('Wallet profile changed while opening storage')
      this.walletData = candidate
      this._startBackup(candidate, keyDeriver.identityKey, primaryKey, chain)
      const permissionsManager = this.permissionQueue.createPermissionsManager(wallet, {
        identityKey: keyDeriver.identityKey,
        chain,
        settings: serviceSettings,
        // Remote selected at build: the color module refuses p color for this build.
        localStorageSelected: !this._useRemoteStorage,
        // Per request: setPrimaryStorage switches the active store without a
        // rebuild, and before the manager's first use its active store is only
        // known after makeAvailable (user.activeStorage may name a backup).
        isLocalStorageActive: async () => {
          if (this._useRemoteStorage) return false
          if (!storageManager.isAvailable()) await storageManager.makeAvailable()
          return isLocalStoreActive(storageManager)
        },
        // Read per use: the client is built below and replaced on a URL change.
        messageBox: () => (this._useMessageBox ? this.peerPay.getSnapshot().peerPayClient ?? undefined : undefined),
      })
      this.permissionQueue.setPermissionsManager(permissionsManager)

      this._managers = {
        ...this._managers,
        permissionsManager,
        settingsManager: (wallet as any).settingsManager,
        storageManager,
      }
      this._wallet = wallet
      // Publish only the newly constructed wallet, with no previous profile's
      // permissions manager or payment client surviving the transition.
      setTxStatusScope({ identityKey: keyDeriver.identityKey, chain })

      // Load settings
      try {
        const userSettings = await (wallet as any).settingsManager?.get()
        if (generation === this._walletDataGeneration && userSettings) {
          this._settings = userSettings
          // One-time carry-over of older on-chain display choices to this device.
          this._displayPrefs = seedDisplayPreferences(this._displayPrefs, userSettings)
          this._effectiveSettings = withDisplayPreferences(userSettings, this._displayPrefs)
        }
      } catch { }

      if (generation !== this._walletDataGeneration) throw new Error('Wallet profile changed while loading settings')
      // Update active profile
      await this._updateActiveProfile()

      // Create PeerPay client if configured
      if (this._messageBoxUrl && this._useMessageBox) {
        await this.peerPay.createClient(permissionsManager, this._messageBoxUrl, this._adminOriginator)
      }

      if (generation !== this._walletDataGeneration) throw new Error('Wallet profile changed while starting services')
      // After the check above (a superseded build's failure path does not stop it), and not
      // awaited: receiving through a relay can take seconds to connect and the wallet is
      // usable without it. Failures show in the direct-pay status.
      this._startDirectPay()
      this._startMessageBoxReceiver()
      // Clear the initializing flag BEFORE the ready emit so React (e.g. Greeter)
      // does not stay stuck on the non-interactive initializingBackendServices screen.
      // Previously this was only cleared in `finally` without an emit, so the UI
      // never learned the flag was false and hung forever after password login.
      this._initializingBackendServices = false
      this._lifecycle = 'ready'
      this._snapshotLoaded = !!secrets.getSnapshot() && !!this._managers.walletManager

      this._emitState()
      return permissionsManager
    } catch (error: any) {
      await candidate?.close().catch(() => {})
      if (generation !== this._walletDataGeneration) return null
      if (openedLocal && window.electronAPI?.storage?.releaseNetwork) {
        await window.electronAPI.storage.releaseNetwork(openedLocal.identityKey, openedLocal.chain)
          .catch(error => console.warn('[WalletService] Failed network storage cleanup:', error))
      }
      if (this.walletData === candidate) this.walletData = undefined
      console.error('[WalletService] _buildWallet failed:', error)
      clearWalletForHttpRoute()
      this.permissionQueue.setPermissionsManager(null)
      await this.messageBoxReceiver.stop()
      await this.peerPay.suspendClient().catch(() => {})
      await this.directPay.stop()
      this._managers = walletManager ? { walletManager } : {}
      this._startupError = error.message || "Couldn't start the wallet services."
      this._wallet = undefined
      this._activeProfile = null
      console.error('[WalletService] Wallet services failed to start:', error)
      toast.error("Couldn't open your wallet")
      this._initializingBackendServices = false
      this._lifecycle = 'error'
      this._emitState()
      return null
    }
  }

  /**
   * Restore this profile's history from its backup the first time it opens here. An unreachable
   * service, or no backup, never keeps the wallet from opening. A restore that began and failed
   * does: the wallet must not run its monitor on a half-replayed database (backupCache/firstOpen.ts).
   */
  private async _restoreBackupOnFirstOpen(identityKey: string, primaryKey: number[], chain: WalletNetwork): Promise<void> {
    let notice: ReturnType<typeof toast.loading> | undefined
    let outcome: Awaited<ReturnType<typeof restoreOnFirstOpen>>
    try {
      outcome = await restoreOnFirstOpen({
        identityKey,
        primaryKey,
        network: chain,
        onRestoreStart: () => { notice = toast.loading('Restoring your wallet history from its backup…') }
      })
    } catch (error) {
      // Not a restore failure: something unexpected before or after it. Open the wallet.
      console.warn('[WalletService] Backup restore error:', error)
      return
    } finally {
      if (notice !== undefined) toast.dismiss(notice)
    }
    if (outcome.outcome === 'restored') toast.success('Your wallet history is restored.')
    else if (outcome.outcome === 'unreachable') console.warn('[WalletService] Backup service not reached:', outcome.error)
    else if (outcome.outcome === 'gave-up') {
      console.warn('[WalletService] Backup restore gave up:', outcome.error)
      toast.warning("Couldn't restore the wallet history from its backup. This wallet opens without it.")
    } else if (outcome.outcome === 'failed') {
      console.warn('[WalletService] Backup restore failed:', outcome.error)
      throw new Error("Couldn't restore your wallet history from its backup. Check your connection and try again.")
    }
  }

  /** Start the encrypted backup of the profile just opened; it ends with the session. */
  private _startBackup(session: WalletDataSession, identityKey: string, primaryKey: number[], chain: WalletNetwork): void {
    this._backup = undefined
    if (!canBackUp(this._loginType, this._useRemoteStorage, chain)) return
    try {
      const backup = new WalletBackup({ identityKey, primaryKey, network: chain })
      this._backup = backup
      session.onClose(async () => {
        await backup.stop()
        if (this._backup === backup) this._backup = undefined
      })
      backup.start()
    } catch (error) {
      console.warn('[WalletService] Backup could not start:', error)
    }
  }

  private async _updateActiveProfile() {
    const { walletManager } = this._managers
    const wallet = this._wallet

    // Use wallet existence (set by _buildWallet) as ready signal.
    // walletManager.authenticated is unreliable for SimpleWalletManager (direct-key).
    if (!wallet && !walletManager?.authenticated) {
      this._activeProfile = null
      return
    }

    if (walletManager instanceof MnemonicProfileWalletManager && walletManager.openPrimaryKey) {
      // The key being built, not the saved key: profile n is not profile 0.
      const identityKey = new PrivateKey(walletManager.openPrimaryKey).toPublicKey().toString()
      // The manager marks the target profile active before building it.
      const record = walletManager.activeProfileRecord
      this._activeProfile = {
        id: Utils.toArray(identityKey, 'hex'),
        name: record.identityKey === identityKey ? profileLabel(record) : profileLabel({ index: 0 }),
        createdAt: null,
        active: true,
        identityKey,
      }
      return
    }

    if (this._loginType === 'direct-key' || this._loginType === 'mnemonic') {
      const storedHex = secrets.getKeyHex()
      if (storedHex) {
        try {
          const keyDeriver = new CachedKeyDeriver(new PrivateKey(Utils.toArray(storedHex.trim(), 'hex')))
          this._activeProfile = {
            id: Utils.toArray(keyDeriver.identityKey, 'hex'),
            name: readWalletLabel(keyDeriver.identityKey) || 'Default',
            createdAt: null,
            active: true,
            identityKey: keyDeriver.identityKey,
          }
        } catch (err) {
          console.error('[WalletService] Failed to create synthetic profile:', err)
        }
      }
    }

    // For WAB/mnemonic modes, try listProfiles regardless of loginType
    // (loginType in snapshot may not match actual manager type)
    if (!this._activeProfile && walletManager?.listProfiles) {
      const profiles = walletManager.listProfiles()
      const profileToSet = profiles.find((p: any) => p.active) || profiles[0]
      if (profileToSet?.id) {
        const label = readWalletLabel(profileToSet.identityKey)
        this._activeProfile = label ? { ...profileToSet, name: label } : profileToSet
      }
    }
  }

  // ------------------------------------------------------------------
  // Snapshot management (previously useCallback + useEffect in WalletContext)
  // ------------------------------------------------------------------

  saveEnhancedSnapshot(configOverrides?: { backupStorageUrls?: string[]; messageBoxUrl?: string; useMessageBox?: boolean }): string {
    if (!this._managers.walletManager) {
      throw new Error('Wallet manager not available for snapshot')
    }

    const walletSnapshot = this._managers.walletManager.saveSnapshot()
    if (this._managers.walletManager instanceof MnemonicProfileWalletManager) {
      this._mnemonicProfiles = this._managers.walletManager.profileState
    }

    this._captureSelectedNetworkSettings(configOverrides)
    const config = {
      network: this._selectedNetwork,
      networkSettings: this._networkSettings,
      useWab: this._loginType === 'wab',
      loginType: this._loginType,
      wabUrl: this._wabUrl,
      authMethod: this._selectedAuthMethod,
      useRemoteStorage: this._useRemoteStorage,
      storageUrl: this._selectedStorageUrl,
      backupStorageUrls: configOverrides?.backupStorageUrls ?? this._backupStorageUrls,
      useMessageBox: configOverrides?.useMessageBox ?? this._useMessageBox,
      messageBoxUrl: normalizeMessageBoxUrl(configOverrides?.messageBoxUrl ?? this._messageBoxUrl),
      ...(this._loginType === 'mnemonic' ? { mnemonicProfiles: this._mnemonicProfiles } : {}),
    }

    // Dual-write non-secret boot config for pre-unlock routing after restart.
    // Do not overwrite unlockMethods (set at vault enroll).
    void window.electronAPI?.bootConfig?.set({
      version: 1,
      hasVault: true,
      network: config.network,
      networkSettings: config.networkSettings,
      loginType: config.loginType,
      wabUrl: config.wabUrl,
      storageUrl: config.storageUrl,
      messageBoxUrl: config.messageBoxUrl,
      authMethod: config.authMethod,
      useRemoteStorage: config.useRemoteStorage,
      useMessageBox: config.useMessageBox,
      backupStorageUrls: config.backupStorageUrls,
    }).catch((err: any) => console.warn('[WalletService] bootConfig set failed:', err))

    const configJson = JSON.stringify(config)
    const configBytes = Array.from(new TextEncoder().encode(configJson))

    const varintBytes: number[] = []
    let len = configBytes.length
    while (len >= 0x80) {
      varintBytes.push((len & 0x7f) | 0x80)
      len >>>= 7
    }
    varintBytes.push(len & 0x7f)

    const enhancedSnapshot = [3, ...varintBytes, ...configBytes, ...walletSnapshot]
    return Utils.toBase64(enhancedSnapshot)
  }

  private _loadEnhancedSnapshot(snapArr: number[]): { walletSnapshot: number[]; config?: any } {
    if (!snapArr || snapArr.length === 0) throw new Error('Empty snapshot')

    const version = snapArr[0]

    if (version === 1 || version === 2) {
      return { walletSnapshot: snapArr }
    }

    if (version === 3) {
      let offset = 1
      let configLength = 0
      let shift = 0
      while (offset < snapArr.length) {
        const byte = snapArr[offset++]
        configLength |= (byte & 0x7f) << shift
        if ((byte & 0x80) === 0) break
        shift += 7
      }
      const configBytes = snapArr.slice(offset, offset + configLength)
      const configJson = new TextDecoder().decode(new Uint8Array(configBytes))
      const config = JSON.parse(configJson)
      const walletSnapshot = snapArr.slice(offset + configLength)
      return { walletSnapshot, config }
    }

    throw new Error(`Unsupported snapshot version: ${version}`)
  }

  private async _loadWalletSnapshot(walletManager: any) {
    const snap = secrets.getSnapshot()
    if (!snap) return
    try {
      const snapArr = Utils.toArray(snap, 'base64')
      const { walletSnapshot } = this._loadEnhancedSnapshot(snapArr)
      await walletManager.loadSnapshot(walletSnapshot)
    } catch (err: any) {
      console.error('[WalletService] Error loading snapshot:', err)
      toast.error("Couldn't load saved data")
    }
  }

  // ------------------------------------------------------------------
  // Storage management (previously useCallback in WalletContext)
  // ------------------------------------------------------------------

  async addBackupStorageUrl(url: string): Promise<void> {
    if (!this._managers.walletManager) throw new Error('Wallet manager not available')
    url = url.trim().replace(/\/+$/, '')
    if (this._backupStorageUrls.includes(url)) throw new Error('This backup storage is already added.')

    const isLocalStorage = url === 'LOCAL_STORAGE'
    if (!isLocalStorage && !url.startsWith('http://') && !url.startsWith('https://')) {
      throw new Error('The backup storage URL must start with http:// or https://')
    }
    if (!isLocalStorage && this._useRemoteStorage && this._selectedStorageUrl === url) {
      throw new Error("This URL is already your primary storage, so it can't be a backup too.")
    }
    if (isLocalStorage && !this._useRemoteStorage) {
      throw new Error("Local storage is already your primary storage, so it can't be a backup too.")
    }

    const wallet = this._wallet
    const { storageManager } = this._managers
    if (!wallet || !storageManager) throw new Error('Wallet not available')

    const primary = this._useRemoteStorage ? this._selectedStorageUrl : 'LOCAL_STORAGE'
    // Adding a backup must not resolve an existing primary conflict.
    if (!storageManager.isAvailable()) await storageManager.makeAvailable()
    const before = storageManager.getStores()
    const source = before.find(store => store.isActive && store.isEnabled)
    if (!source || (source.endpointURL ?? 'LOCAL_STORAGE') !== primary ||
        before.some(store => store.isBackup && !this._backupStorageUrls.includes(store.endpointURL ?? 'LOCAL_STORAGE'))) {
      throw new BackupUnavailableError()
    }

    let backupProvider: any
    if (isLocalStorage) {
      const identityKey = (storageManager as any)?._authId?.identityKey
      if (!identityKey) throw new Error('Could not get identity key from wallet')
      const electronStorage = new StorageElectronIPC(identityKey, this._selectedNetwork, this._networkSettings[this._selectedNetwork])
      // The wallet's own Services, which carry its callback token. A backup
      // never starts backend services, so a fresh instance needs none.
      const services = (wallet as any).services ?? createServices(this._selectedNetwork, undefined, this._networkSettings[this._selectedNetwork])
      electronStorage.setServices(services as any)
      await electronStorage.makeAvailable()
      backupProvider = electronStorage
    } else {
      // Use the raw `wallet` (not `permissionsManager`) — StorageClient's BRC-103
      // handshake calls wallet.createHmac without an originator, which the
      // permissionsManager wrapper rejects with "Originator is required".
      backupProvider = new StorageClient(wallet, url)
      await backupProvider.makeAvailable()
    }

    if (this._managers.storageManager !== storageManager) throw new BackupUnavailableError()
    await storageManager.addWalletStorageProvider(backupProvider)

    const newBackupUrls = [...this._backupStorageUrls, url]
    // A fresh provider may initially name itself as primary. Only reconcile
    // that conflict to the previously verified source, never the first row.
    const attached = storageManager.getStores()
    if (!attached.some(store => store.storageIdentityKey === source.storageIdentityKey && store.isEnabled)) {
      await this._sweepColorGuardBeforeSync()
      if (this._managers.storageManager !== storageManager) throw new BackupUnavailableError()
      await storageManager.setActive(source.storageIdentityKey)
    }
    const stores = storageManager.getStores()
    if (this._managers.storageManager !== storageManager ||
        !stores.some(store => store.isBackup && (store.endpointURL ?? 'LOCAL_STORAGE') === url)) throw new BackupUnavailableError()
    checkBackupCoverage(stores, primary, newBackupUrls)
    const snapshot = this.saveEnhancedSnapshot({ backupStorageUrls: newBackupUrls })
    secrets.setSnapshot(snapshot)
    this._backupStorageUrls = newBackupUrls
    this._emitState()
    toast.success('Backup storage added.')
  }

  async removeBackupStorageUrl(url: string): Promise<void> {
    if (!this._backupStorageUrls.includes(url)) return

    const newBackupUrls = this._backupStorageUrls.filter(u => u !== url)

    // Persist before reload so the rebuilt wallet sees the updated snapshot.
    // If the snapshot fails to save we abort — leaving the live storageManager
    // attached to a backup the user thinks is gone is worse than a visible error.
    let snapshot: string
    try {
      snapshot = this.saveEnhancedSnapshot({ backupStorageUrls: newBackupUrls })
    } catch (err: any) {
      console.error('[WalletService] Failed to save snapshot:', err)
      toast.error("Couldn't remove backup storage")
      throw err
    }
    secrets.setSnapshot(snapshot)
    this._backupStorageUrls = newBackupUrls
    this._emitState()

    // wallet-toolbox has no runtime API to detach a storage provider, so the
    // live storageManager keeps writing to the just-removed URL until the wallet
    // is rebuilt. Without this reload, syncBackupStorage and setPrimaryStorage
    // would still iterate the removed provider — which can fail mid-flight (e.g.,
    // a flaky removed backup) and, worse, could leave a user-removed store as a
    // sync target. A renderer reload triggers the standard auto-init path, which
    // reads the just-persisted snapshot and rebuilds the wallet cleanly with no
    // bespoke teardown logic for us to maintain.
    toast.info('Backup removed. Reloading wallet…')
    setTimeout(() => window.location.reload(), 600)
  }

  /**
   * Runs main's 1Color re-park sweep (contract §8.2) before a backup sync. A
   * req the guard withheld waits at `sending` until the sweep parks it at
   * `nosend`; a backup server's monitor would post it if it were synced in
   * that state. Best effort: a failure is logged and the sync goes ahead.
   */
  private async _sweepColorGuardBeforeSync(): Promise<void> {
    const session = this.walletData
    const colorGuard = typeof window !== 'undefined' ? window.electronAPI?.colorGuard : undefined
    if (!session || !colorGuard) return
    try {
      await colorGuard.held(session.identityKey, session.chain)
    } catch (error) {
      console.warn('[WalletService] color guard sweep before backup sync failed:', error)
    }
  }

  async syncBackupStorage(progressCallback?: (message: string) => void): Promise<void> {
    const { storageManager } = this._managers
    if (!storageManager || typeof storageManager.updateBackups !== 'function') throw new BackupUnavailableError()
    const generation = this._walletDataGeneration
    const configured = this._backupStorageUrls
    const primary = this._useRemoteStorage ? this._selectedStorageUrl : 'LOCAL_STORAGE'
    const complete = () => {
      if (generation !== this._walletDataGeneration || this._managers.storageManager !== storageManager ||
          configured !== this._backupStorageUrls) throw new BackupUnavailableError()
      return checkBackupCoverage(storageManager.getStores(), primary, configured)
    }

    await this._sweepColorGuardBeforeSync()
    const allAttached = complete()
    await storageManager.updateBackups(undefined, progressCallback && (line => {
      progressCallback(line)
      return line
    }))
    if (!complete() || !allAttached) throw new BackupUnavailableError()
  }

  /**
   * Switch the active (primary) storage to one of the currently-configured backups.
   *
   * - `target` is a storage URL (`http://...` / `https://...`) or the `'LOCAL_STORAGE'`
   *   sentinel for the local Electron-IPC backend.
   * - Underneath this calls `WalletStorageManager.setActive`, which syncs pending writes
   *   to the target backup before atomically flipping the active pointer. The wallet
   *   object is not rebuilt; subsequent reads/writes route through the new active store.
   * - Persist the verified selection without dropping any offline backups.
   */
  async setPrimaryStorage(target: string, progressCallback?: (message: string) => void): Promise<void> {
    const { storageManager } = this._managers
    if (!storageManager) throw new Error('Storage manager not available')

    const isLocal = target === 'LOCAL_STORAGE'
    const normalizedTarget = isLocal ? target : target.trim().replace(/\/+$/, '')
    if (!isLocal && !normalizedTarget.startsWith('http://') && !normalizedTarget.startsWith('https://')) {
      throw new Error('Storage target must be a URL or LOCAL_STORAGE')
    }

    const primary = this._useRemoteStorage ? this._selectedStorageUrl : 'LOCAL_STORAGE'
    const configured = new Set([primary, ...this._backupStorageUrls])
    const session = this.walletData
    const verifiedStores = () => {
      const stores = storageManager.getStores()
      if (this._managers.storageManager !== storageManager || this.walletData !== session ||
          stores.some(store => !configured.has(store.endpointURL ?? 'LOCAL_STORAGE')) ||
          new Set(stores.map(store => store.storageIdentityKey)).size !== stores.length) {
        throw new BackupUnavailableError()
      }
      return stores
    }
    const targetStore = verifiedStores().find(store => (store.endpointURL ?? 'LOCAL_STORAGE') === normalizedTarget)
    if (!targetStore) throw new BackupUnavailableError()

    // Conflicting stores are also marked isActive, but are not enabled.
    if (!targetStore.isEnabled) {
      await this._sweepColorGuardBeforeSync()
      verifiedStores()
      await storageManager.setActive(targetStore.storageIdentityKey, progressCallback && (line => {
        progressCallback(line)
        return line
      }))
    }

    // A resolved transition is insufficient: verify the requested destination
    // before changing the boot preference, recovery session or saved snapshot.
    const stores = verifiedStores()
    const active = stores.find(store => store.isActive && store.isEnabled)
    if (!active || active.storageIdentityKey !== targetStore.storageIdentityKey ||
        (active.endpointURL ?? 'LOCAL_STORAGE') !== normalizedTarget || stores.some(store => store.isConflicting)) {
      throw new BackupUnavailableError()
    }
    if (session) {
      await walletDataCall('preference', { identity: session.identityKey, chain: session.chain, preferLocal: isLocal })
      verifiedStores()
      this.walletData = new WalletDataSession(session.identityKey, session.chain, storageManager as WalletDataStorageManager, isLocal)
    }

    // getStores() omits a backup that was offline at startup. Keep its saved
    // destination across a switch so reopening can reconnect it.
    this._useRemoteStorage = !isLocal
    this._selectedStorageUrl = active.endpointURL ?? ''
    configured.delete(normalizedTarget)
    this._backupStorageUrls = [...configured]
    secrets.setSnapshot(this.saveEnhancedSnapshot())
    this._emitState()
  }

  async updateMessageBoxUrl(url: string): Promise<void> {
    const trimmedUrl = normalizeMessageBoxUrl(url)
    if (this._selectedNetwork === 'ttn' && !isTtnMessageBox(trimmedUrl)) {
      throw new Error('Enter the HTTPS address of your TeraTestNet Message Box.')
    }

    this._messageBoxUrl = trimmedUrl
    this._useMessageBox = true

    const walletForPeerPay = this.permissionQueue['_permissionsManager'] || this._managers.permissionsManager
    if (walletForPeerPay) {
      await this.peerPay.replaceClient(walletForPeerPay, trimmedUrl, this._adminOriginator)
    }
    // Direct payments signal through the message box client, so they follow it.
    this._startDirectPay()
    this._startMessageBoxReceiver()

    const snapshot = this.saveEnhancedSnapshot({ messageBoxUrl: trimmedUrl, useMessageBox: true })
    secrets.setSnapshot(snapshot)
    this._emitState()
    toast.success('Message Box URL saved.')
  }

  async removeMessageBoxUrl(): Promise<void> {
    await this.messageBoxReceiver.stop()
    await this.peerPay.destroyClient(this._messageBoxUrl)
    this._messageBoxUrl = MESSAGEBOX_HOST
    this._useMessageBox = false
    this._startDirectPay()
    this._startMessageBoxReceiver()

    const snapshot = this.saveEnhancedSnapshot()
    secrets.setSnapshot(snapshot)
    this._emitState()
    toast.success('Message Box URL removed.')
  }

  /**
   * Saves wallet settings that belong on chain (the trust network). Theme and
   * display currency are ignored here; use updateDisplayPreferences for them.
   * A save that changes nothing does not create a transaction.
   */
  async updateSettings(newSettings: WalletSettings): Promise<void> {
    if (!this._managers.settingsManager) throw new Error('Sign in to change settings.')
    const { theme: _theme, currency: _currency, ...rest } = newSettings
    const next: WalletSettings = { ...this._settings, ...rest }
    if (JSON.stringify(next) !== JSON.stringify(this._settings)) {
      await this._managers.settingsManager.set(next)
      this._settings = next
    }
    this._effectiveSettings = withDisplayPreferences(this._settings, this._displayPrefs)
    this._emitState()
  }

  /** Changes appearance or display currency on this device. Free, no wallet needed. */
  updateDisplayPreferences(change: Partial<DisplayPreferences>): void {
    this._displayPrefs = saveDisplayPreferences({ ...this._displayPrefs, ...change })
    this._effectiveSettings = withDisplayPreferences(this._settings, this._displayPrefs)
    this._emitState()
  }

  // ------------------------------------------------------------------
  // Logout
  // ------------------------------------------------------------------

  logout() {
    setTxStatusScope(undefined)
    this._walletDataGeneration++
    void this.walletData?.close().catch(() => {})
    this.walletData = undefined
    // Clear wallet secrets and lock the vault, but KEEP enrollment (passphrase +
    // biometrics wraps). Destroying the vault forced "Create vault" on every logout.
    void secrets.endSession().catch((err) =>
      console.warn('[WalletService] endSession on logout failed:', err)
    )
    // Undelivered and unaccepted payments outlive a logout; removal scrubs all but kept direct payments.
    this._clearLocalWalletState({ preservePayments: true })
    this._lifecycle = 'configured'
    this._emitState()
  }

  /**
   * Remove this wallet from the device so another one can be created or imported.
   *
   * Closes the open wallet first (app route, payment clients, storage and its
   * monitor), then deletes the snapshot, recovery phrase and key from the vault
   * and clears per-wallet local state. The vault's passphrase and biometrics stay
   * enrolled, and the wallet's database files stay on disk: importing the same
   * phrase reconnects to its history. The caller reloads the app afterwards.
   */
  async removeWalletFromDevice(): Promise<void> {
    if (this._removingWallet || isHttpBridgePaused() || this._switchingNetwork || this._initInFlight || this._lifecycle !== 'ready' || !this._wallet) {
      throw new Error('Wait for the wallet to finish opening before removing it.')
    }
    const pending = this._pendingWalletWork('removing this wallet')
    if (pending) throw new Error(pending)

    this._removingWallet = true
    setHttpBridgePaused(true)
    try {
      try {
        await this._closeOpenWallet()
      } catch (error) {
        // The files stay on disk either way; the secrets must still go.
        console.warn('[WalletService] Wallet did not close cleanly before removal:', error)
      }
      try {
        await secrets.endSession()
      } catch (error) {
        console.error('[WalletService] Vault wipe failed:', error)
        // Nothing was deleted: reopen the same wallet from its saved snapshot.
        this._removingWallet = false
        this._emitState()
        this._tryAutoInitialize()
        throw new Error("The wallet couldn't be removed from this device. It's unchanged and will reopen.")
      }
      this._clearLocalWalletState({ preservePayments: false })
      this._lifecycle = 'unconfigured'
      this._emitState()
    } finally {
      setHttpBridgePaused(false)
    }
  }

  /**
   * Forget the wallet in this renderer: local storage, secret cache and runtime state.
   * Payment requests and kept direct payments are always kept. With `preservePayments`
   * (logout), so are the payment outboxes and the rest of the direct-pay state, which a
   * payment still in flight depends on.
   */
  private _clearLocalWalletState({ preservePayments }: { preservePayments: boolean }) {
    clearLocalWalletStorage({ preservePayments })

    secrets.clearCache()

    this._managers = {}
    this._wallet = undefined
    this._snapshotLoaded = false
    this._activeProfile = null
    this._mnemonicProfiles = defaultMnemonicProfiles()
    void this.messageBoxReceiver.stop()
    this.peerPay.reset()
    void this.directPay.stop()
  }

  // ------------------------------------------------------------------
  // Internal helpers
  // ------------------------------------------------------------------

  /**
   * Starts direct payments for the open wallet with the current message box client and
   * device settings, or restarts them when one of those changed. Never throws.
   */
  private _startDirectPay() {
    const wallet = this._managers.permissionsManager
    const session = this.walletData
    if (!wallet || !session) return
    void this.directPay.start({
      wallet,
      originator: this._adminOriginator,
      identity: session.identityKey,
      chain: session.chain,
      peerPayClient: this.peerPay.getSnapshot().peerPayClient,
      messageBoxUrl: this._useMessageBox ? this._messageBoxUrl : undefined,
      settings: loadDirectPaySettings(),
    })
  }

  /**
   * Starts taking message box payments for the open wallet with the current message box
   * client, or restarts with a new one; stops when there is no wallet or message box. Never throws.
   */
  private _startMessageBoxReceiver() {
    const session = this.walletData
    const client = this.peerPay.getSnapshot().peerPayClient
    if (!this._managers.permissionsManager || !session || !client || !this._useMessageBox || !this._messageBoxUrl) {
      void this.messageBoxReceiver.stop()
      return
    }
    const host = this._messageBoxUrl
    void this.messageBoxReceiver.start({
      client, host, identity: session.identityKey, chain: session.chain,
      creditSession: {
        wallet: this._managers.permissionsManager, storage: session.manager, originator: this._adminOriginator,
        currentChain: () => this.walletData?.manager === session.manager &&
          this.walletData.identityKey === session.identityKey && this.walletData.chain === session.chain &&
          this._useMessageBox && this._messageBoxUrl === host &&
          this.peerPay.getSnapshot().peerPayClient === client ? this._selectedNetwork : undefined
      }
    })
  }

  private _tryAutoInitialize() {
    const directKeyMode = this._loginType === 'direct-key' || this._loginType === 'mnemonic'
    if (
      this._lifecycle === 'configured' &&
      !this._managers.walletManager &&
      !this._initInFlight &&
      !this._removingWallet &&
      // Callback registration can run after the old managers are detached.
      // The network transition owns initialization until storage has closed.
      !this._switchingNetwork &&
      (directKeyMode || (this._passwordRetriever && this._recoveryKeySaver))
    ) {
      this.initialize()
    }
  }

  private _createDisabledPrivilegedManager() {
    return new PrivilegedKeyManager(async () => {
      throw new Error('Privileged operations are not available in direct-key mode')
    })
  }

  /** Ends the tray's "working" while the wallet opens (trayActivity.ts). */
  private _openingWorkEnd: (() => void) | null = null

  private _emitState() {
    // Opening the wallet turns the tray icon until it's ready (or fails).
    if (this._lifecycle === 'initializing' && !this._openingWorkEnd) this._openingWorkEnd = trayWork()
    else if (this._lifecycle !== 'initializing' && this._openingWorkEnd) { this._openingWorkEnd(); this._openingWorkEnd = null }
    this.emit('stateChanged', this.getSnapshot())
  }
}
