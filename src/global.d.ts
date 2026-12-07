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
}

export interface TraySettings { openAtLogin: boolean; keepInDock: boolean; platform: string }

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
    getSettings: () => Promise<TraySettings>;
    setSettings: (next: { openAtLogin?: boolean; keepInDock?: boolean }) => Promise<TraySettings>;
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
