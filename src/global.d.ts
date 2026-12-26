// Global type declarations for Electron IPC API

export interface FeeSettingsView {
  chain: 'main' | 'test' | 'ttn' | 'tstn';
  customRate: number | null;
  effectiveRate: number;
  floorRate: number | null;
  policyUrl: string;
  policyError?: string;
  restartRequired: boolean;
}

/** A transaction status change seen by the monitor worker (e.g. an Arcade SSE event). */
export interface TxStatusChangedEvent {
  identityKey: string;
  chain: 'main' | 'test' | 'ttn' | 'tstn';
  txid: string;
  status: string;
}

/** What the tray menu shows of the open wallet (electron/tray.ts). */
export interface TrayWalletState {
  unlocked: boolean
  walletName?: string
  network?: string
  balance?: string
  balanceOther?: string
  hidden?: boolean
  requests?: number
  approvals?: number
  people?: { name: string; recipient: string }[]
  identityKey?: string
  /** navigator.onLine */
  online?: boolean
  /** the last successful read of balance and activity (ms) */
  checkedAt?: number
  /** the last read failed for lack of a network */
  errorKind?: 'offline' | 'unreachable'
  /** when the idle timer locks the wallet (ms); none when it's off */
  autoLockAt?: number
  /** up to 5 things waiting, named; amounts formatted, left out while the balance is hidden */
  waiting?: { kind: 'spend' | 'access' | 'request'; who: string; amount?: string }[]
  /** the latest actions (up to 5) */
  recent?: { txid: string; amount?: string; who?: string; at?: number; pending?: boolean }[]
  /** the link Get paid shows (peerpay:…) */
  paymentLink?: string
  /** profiles, when there is more than one (id: the profile id joined with commas) */
  profiles?: { id: string; name: string; active: boolean }[]
  /** recent apps to open in the browser (http(s) only) */
  apps?: { name: string; url: string }[]
  /** notifications muted until (ms) */
  mutedUntil?: number
}

/** What the tray menu asks the page to change (electron/tray.ts TRAY_ACTIONS). */
export type TrayActionRequest =
  | { action: 'hide-balance'; value: boolean }
  | { action: 'switch-profile'; value: string }
  | { action: 'mute'; value: '1h' | 'tomorrow' | 'off' }

export interface TraySettings { openAtLogin: boolean; keepInDock: boolean; approvalPopup: boolean; approvalPopupAvailable: boolean; platform: string }

/** Mirrors electron/globalHotkey.ts. */
export type HotkeyId = 'off' | 'letter-b' | 'letter-w' | 'extra-b';
export interface HotkeyState {
  choice: HotkeyId;
  /** each choice's keys as written on this platform ('' for off) */
  choices: { id: HotkeyId; accelerator: string | null; label: string }[];
  /** 'taken': another app has the keys */
  error: 'taken' | null;
}

export interface ElectronAPI {
  walletData: {
    call: (action: string, data: Record<string, unknown>) => Promise<any>;
    onProgress: (callback: (message: string) => void) => () => void;
  };

  fees: {
    get: (chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<FeeSettingsView>;
    set: (chain: 'main' | 'test' | 'ttn' | 'tstn', rate: number | null) => Promise<{ success: boolean; settings?: FeeSettingsView; error?: string }>;
  };
  /**
   * Durable color-module store in the main process (electron/colorStore.ts),
   * namespaced per identity and chain. Keys must start with `color.v1.`.
   */
  colorStore: {
    get: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string) => Promise<string | undefined>;
    set: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string, value: string) => Promise<void>;
    delete: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string) => Promise<void>;
    keys: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', prefix: string) => Promise<string[]>;
  };
  /**
   * Mandala host store in the main process (electron/colorStore.ts,
   * design §9 B7): the host ledger and the @bsv/mandala journals, namespaced
   * per identity and chain. Keys must start with `mandala.`.
   */
  mandalaStore: {
    get: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string) => Promise<string | undefined>;
    set: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string, value: string) => Promise<void>;
    delete: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string) => Promise<void>;
    keys: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', prefix: string) => Promise<string[]>;
  };
  /**
   * 1Color broadcast guard (electron/colorBroadcastGuard.ts, contract §8.2): the
   * main process and the monitor worker hold every unreleased tx with a BRC-162
   * output; the renderer releases a txid once the color module reports it settled.
   */
  colorGuard: {
    held: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<string[]>;
    release: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', txid: string) => Promise<void>;
    /** Fired on every park; returns an unsubscribe function. */
    onHeld: (cb: (txid: string) => void) => () => void;
  };
  isFocused: () => Promise<boolean>;
  requestFocus: () => Promise<void>;
  relinquishFocus: () => Promise<void>;
  /** Keep the window out of screenshots and screen recordings (macOS, Windows). */
  /** The tray icon's menu (see electron/tray.ts). */
  tray?: {
    update: (state: TrayWalletState) => void;
    /** the wallet is working (opening, fetching transactions): the tray icon turns */
    setBusy: (busy: boolean) => void;
    /** the menu's words in the app's language (keys tray_*) */
    setLabels?: (labels: Record<string, string>) => void;
    onNavigate: (callback: (route: string) => void) => () => void;
    /** Hide balance, switch profile, mute: from the menu (validate before applying) */
    onAction?: (callback: (request: { action: string; value: unknown }) => void) => () => void;
    getSettings: () => Promise<TraySettings>;
    setSettings: (next: { openAtLogin?: boolean; keepInDock?: boolean; approvalPopup?: boolean }) => Promise<TraySettings>;
  };
  /** The approval popup by the tray icon (electron/approvalPanel.ts; the page side is permissions/approvalSurface.ts). */
  approvals?: {
    /** where a new request is answered: the popup ('panel') or the window's bottom sheet */
    route: (kind: 'permission' | 'typing') => Promise<'sheet' | 'panel'>;
    /** the popup's content height (and background colour): main sizes it, and shows it the first time */
    panelSize: (size: { height: number; background?: string }) => void;
    hidePanel: () => void;
    /** nothing left to show: main fades the popup out, then closes it */
    closePanel?: () => void;
    /** bring the app's window forward (the request moves to its bottom sheet) */
    openApp: () => void;
    /** Touch ID for a request waiting while locked; false when it opened the lock screen instead */
    unlock: () => Promise<boolean>;
    /** the app bridge listens again (the wallet opened): a request that waited can go through */
    bridgeReady: () => void;
    onUseSheet: (callback: () => void) => () => void;
    onLocked: (callback: (request: { site: string } | null) => void) => () => void;
  };
  /** The device's own permission settings (electron/systemSettings.ts). */
  system?: {
    openSettings(pane: 'local-network' | 'firewall' | 'camera' | 'notifications'): Promise<boolean>
    cameraAccess(): Promise<'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'>
  }
  openFeedbackDraft?(url: string): Promise<boolean>
  /** A star on GitHub, given in a GitHub window over the app (electron/githubStar.ts). */
  githubStar?: {
    open(): Promise<'starred' | 'closed' | 'browser' | 'failed'>
    browser(): Promise<void>
  }
  /** Trusting the local HTTPS bridge's certificate: the in-app explanation (electron/sslCert.ts). */
  certTrust?: {
    ready(): Promise<boolean>
    answer(id: number, yes: boolean): Promise<boolean>
    onAsk(callback: (ask: { id: number; kind: 'account' | 'admin' }) => void): () => void
  }
  /** Copy to phone: a pipe for encrypted frames on the local network (electron/walletCopy/listener.ts). */
  walletCopy?: {
    start(instance: string): Promise<{ ok: true, port: number } | { ok: false, error: 'no-network' | 'announce' }>
    send(conn: number, data: Uint8Array): Promise<boolean>
    accepted(conn: number): Promise<boolean>
    reject(conn: number): Promise<void>
    stop(): Promise<void>
    /** hide the window from screenshots and screen sharing; false where the OS can't (Linux) */
    protect(on: boolean): Promise<boolean>
    deviceName(): Promise<string>
    /** save a sealed copy file (Save dialog, .bsvcopy), then show it in the folder or delete it */
    saveFile(name: string, data: Uint8Array): Promise<{ ok: true, fileName: string } | { ok: false, error: string }>
    revealFile(): Promise<boolean>
    deleteFile(): Promise<boolean>
    on(channel: 'connection' | 'frame' | 'closed' | 'window-closed', callback: (payload: any) => void): () => void
  }
  /** Pause apps: while paused the local bridge refuses every app (see electron/bridgeControl.ts). */
  bridge?: {
    getPaused: () => Promise<boolean>;
    setPaused: (paused: boolean) => Promise<boolean>;
    /** Returns an unsubscribe function. */
    onPausedChange: (callback: (paused: boolean) => void) => () => void;
  };
  /** The shortcut that opens the tray menu from any app (see electron/globalHotkey.ts). */
  hotkey?: {
    get: () => Promise<HotkeyState>;
    set: (choice: HotkeyId) => Promise<HotkeyState & { ok: boolean }>;
  };
  /** Clear the clipboard if it still holds exactly this text. */
  clearClipboardIf?: (expected: string) => Promise<void>;
  setContentProtection?: (enabled: boolean) => Promise<void>;
  downloadFile: (fileName: string, content: number[]) => Promise<{ success: boolean; path?: string; error?: string }>;
  saveFile: (defaultPath: string, content: number[]) => Promise<{ success: boolean; path?: string; canceled?: boolean; error?: string }>;
  proxyFetchManifest: (url: string) => Promise<{ status: number; headers: [string, string][]; body: string }>;
  network: {
    getProxySettings: () => Promise<{ mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string; restartRequired?: boolean }>;
    setProxySettings: (settings: { mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string }) => Promise<{ success: boolean; settings?: { mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string }; restartRequired?: boolean; error?: string }>;
    onOpenSettings: (callback: () => void) => void;
    removeOpenSettingsListener: (callback: () => void) => void;
  };
  app: {
    /** Relaunches the app; the process exits and the Promise does not resolve. */
    restart: () => Promise<void>;
  };
  /** Direct payments: whether WebRTC offers this device's LAN and IPv6 addresses (see electron/webrtcPrivacy.ts). */
  webrtc: {
    shareLocalAddress: (share: boolean) => Promise<void>;
  };
  cert: {
    checkAndRepair: () => Promise<{ trusted: boolean | null; repaired: boolean }>;
  };
  onHttpRequest: (callback: (event: any) => void) => void;
  onHttpRequestCancelled: (callback: (event: { request_id: number; reason?: string }) => void) => void;
  sendHttpResponse: (response: any) => void;
  removeHttpRequestListener: () => void;
  /**
   * The computer sleeping or locking its screen (onSystemLock) and waking or unlocking
   * (onSystemResume), from Electron's powerMonitor. Each returns an unsubscribe function.
   */
  power?: {
    onSystemLock: (callback: () => void) => () => void;
    onSystemResume: (callback: () => void) => () => void;
  };
  /** Transaction status changes seen by the monitor worker. Returns an unsubscribe function. */
  onTxStatusChanged?: (callback: (event: TxStatusChangedEvent) => void) => () => void;
  storage: {
    releaseNetwork: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<{ success: boolean; error?: string }>;
    isAvailable: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<boolean>;
    makeAvailable: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<{ success: boolean; settings?: any; error?: string }>;
    callMethod: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', method: string, args: any[]) => Promise<{ success: boolean; result?: any; error?: string; walletError?: string }>;
    initializeServices: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', settings: import('./lib/networkConfig').NetworkSettings | undefined, callbackToken: string) => Promise<{ success: boolean; error?: string }>;
  };
  secrets: {
    getAll: () => Promise<Record<string, string>>;
    set: (name: string, value: string) => Promise<void>;
    delete: (name: string) => Promise<void>;
  };
  vault: {
    status: () => Promise<{
      locked: boolean;
      hasVault: boolean;
      methods: Array<'se' | 'passphrase'>;
      biometricsAvailable: boolean;
      needsMigration: boolean;
    }>;
    unlockWithPassphrase: (passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    unlockWithBiometrics: () => Promise<{ ok: true } | { ok: false; error: string }>;
    enroll: (options: {
      passphrase: string;
      enableBiometrics: boolean;
      initialSecrets?: Record<string, string>;
    }) => Promise<{ ok: true } | { ok: false; error: string }>;
    verifyPassphrase: (passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    verifyBiometrics: () => Promise<{ ok: true } | { ok: false; error: string }>;
    enableBiometrics: (passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    disableBiometrics: () => Promise<{ ok: true } | { ok: false; error: string }>;
    lock: () => Promise<void>;
    endSession: () => Promise<void>;
    destroy: () => Promise<void>;
    /** Unlocked from the tray with Touch ID. Returns an unsubscribe function. */
    onUnlockedExternally?: (callback: () => void) => () => void;
  };
  bootConfig: {
    get: () => Promise<any>;
    set: (config: any) => Promise<void>;
  };
  updates: {
    check: () => Promise<{ success: boolean; updateInfo?: any; error?: string }>;
    download: () => Promise<{ success: boolean; error?: string }>;
    install: () => Promise<{ success: boolean; error?: string }>;
    getState: () => Promise<{ success: boolean; state?: any; error?: string }>;
    onUpdateAvailable: (callback: (info: any) => void) => void;
    onDownloadProgress: (callback: (progress: any) => void) => void;
    onUpdateDownloaded: (callback: (info: any) => void) => void;
    onUpdateError: (callback: (error: string) => void) => void;
    removeAllListeners: () => void;
  };
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
