import { contextBridge, ipcRenderer } from 'electron';
import type { FeeSettingsView } from './feeSettings.js';

/** Mirrors TxStatusChangedEvent in storage.ts (not imported: preload must not pull in storage). */
export interface TxStatusChangedEvent {
  identityKey: string;
  chain: 'main' | 'test' | 'ttn' | 'tstn';
  txid: string;
  status: string;
}

/** Mirrors the colorStore entry in src/global.d.ts. */
export interface ColorStoreAPI {
  get: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string) => Promise<string | undefined>;
  set: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string, value: string) => Promise<void>;
  delete: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string) => Promise<void>;
  keys: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', prefix: string) => Promise<string[]>;
}

/** Mirrors the colorGuard entry in src/global.d.ts (electron/colorBroadcastGuard.ts). */
export interface ColorGuardAPI {
  held: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<string[]>;
  release: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', txid: string) => Promise<void>;
  /** Returns an unsubscribe function. */
  onHeld: (cb: (txid: string) => void) => () => void;
}

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Focus management
  isFocused: () => ipcRenderer.invoke('is-focused'),
  requestFocus: () => ipcRenderer.invoke('request-focus'),
  relinquishFocus: () => ipcRenderer.invoke('relinquish-focus'),
  clearClipboardIf: (expected: string) => ipcRenderer.invoke('clipboard:clear-if', expected),
  setContentProtection: (enabled: boolean) => ipcRenderer.invoke('window:set-content-protection', enabled),

  // File operations
  downloadFile: (fileName: string, content: number[]) =>
    ipcRenderer.invoke('download-file', fileName, content),
  saveFile: (defaultPath: string, content: number[]) =>
    ipcRenderer.invoke('save-file', defaultPath, content),

  // Manifest proxy
  proxyFetchManifest: (url: string) =>
    ipcRenderer.invoke('proxy-fetch-manifest', url),

  // Network proxy settings
  network: {
    getProxySettings: () => ipcRenderer.invoke('network:get-proxy-settings'),
    setProxySettings: (settings: { mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string }) =>
      ipcRenderer.invoke('network:set-proxy-settings', settings),
    onOpenSettings: (callback: () => void) => {
      ipcRenderer.on('network-settings:open', callback);
    },
    removeOpenSettingsListener: (callback: () => void) => {
      ipcRenderer.removeListener('network-settings:open', callback);
    }
  },

  // The tray (menu bar / notification area): the wallet state its menu shows, its route requests,
  // and the "start with your computer" / "keep in Dock" settings.
  tray: {
    update: (state: unknown) => ipcRenderer.send('tray:update', state),
    setBusy: (busy: boolean) => ipcRenderer.send('tray:busy', busy),
    setLabels: (labels: Record<string, string>) => ipcRenderer.send('tray:labels', labels),
    onNavigate: (callback: (route: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, route: string) => callback(route);
      ipcRenderer.on('tray:navigate', listener);
      return () => { ipcRenderer.removeListener('tray:navigate', listener); };
    },
    // What the menu asks the page to change (hide-balance, switch-profile, mute); main sends only those.
    onAction: (callback: (request: { action: string; value: unknown }) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, request: { action: string; value: unknown }) => callback(request);
      ipcRenderer.on('tray:action', listener);
      return () => { ipcRenderer.removeListener('tray:action', listener); };
    },
    getSettings: () => ipcRenderer.invoke('tray:get-settings'),
    setSettings: (next: { openAtLogin?: boolean; keepInDock?: boolean; approvalPopup?: boolean }) => ipcRenderer.invoke('tray:set-settings', next),
  },

  // The approval popup by the tray icon (electron/approvalPanel.ts). The page draws it itself, in a
  // window it opens; these place it, show it and answer what main asks of it.
  approvals: {
    route: (kind: 'permission' | 'typing') => ipcRenderer.invoke('approvals:route', kind),
    panelSize: (size: { height: number; background?: string }) => ipcRenderer.send('approvals:panel-size', size),
    hidePanel: () => ipcRenderer.send('approvals:panel-hide'),
    closePanel: () => ipcRenderer.send('approvals:panel-close'),
    openApp: () => ipcRenderer.send('approvals:open-app'),
    unlock: () => ipcRenderer.invoke('approvals:unlock'),
    bridgeReady: () => ipcRenderer.send('approvals:bridge-ready'),
    onUseSheet: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('approvals:use-sheet', listener);
      return () => { ipcRenderer.removeListener('approvals:use-sheet', listener); };
    },
    onLocked: (callback: (request: { site: string } | null) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, request: { site: string } | null) => callback(request);
      ipcRenderer.on('approvals:locked', listener);
      return () => { ipcRenderer.removeListener('approvals:locked', listener); };
    },
  },

  // Pause apps (electron/bridgeControl.ts): while paused, the local bridge refuses every app.
  bridge: {
    getPaused: (): Promise<boolean> => ipcRenderer.invoke('bridge:get-paused'),
    setPaused: (paused: boolean): Promise<boolean> => ipcRenderer.invoke('bridge:set-paused', paused),
    onPausedChange: (callback: (paused: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, paused: boolean) => callback(paused === true);
      ipcRenderer.on('bridge:paused-changed', listener);
      return () => { ipcRenderer.removeListener('bridge:paused-changed', listener); };
    },
  },

  // The device's own permission settings, opened from where a permission is missing (electron/systemSettings.ts).
  system: {
    openSettings: (pane: 'local-network' | 'firewall' | 'camera' | 'notifications'): Promise<boolean> => ipcRenderer.invoke('system:open-settings', pane),
    cameraAccess: (): Promise<'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'> => ipcRenderer.invoke('system:camera-access'),
  },

  openFeedbackDraft: (url: string): Promise<boolean> => ipcRenderer.invoke('github-feedback:open', url),

  // A star on GitHub, given in a GitHub window over the app (electron/githubStar.ts).
  githubStar: {
    open: (): Promise<'starred' | 'closed' | 'browser' | 'failed'> => ipcRenderer.invoke('github-star:open'),
    browser: (): Promise<void> => ipcRenderer.invoke('github-star:browser'),
  },

  // Trusting the local HTTPS bridge's certificate (electron/sslCert.ts): the page explains it in a
  // sheet (CertTrustSheet), then macOS asks for the password.
  certTrust: {
    ready: (): Promise<boolean> => ipcRenderer.invoke('cert-ui:ready'),
    answer: (id: number, yes: boolean): Promise<boolean> => ipcRenderer.invoke('cert-ui:answer', { id, yes }),
    onAsk: (callback: (ask: { id: number; kind: 'account' | 'admin' }) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, ask: { id: number; kind: 'account' | 'admin' }) => callback(ask);
      ipcRenderer.on('cert-ui:ask', listener);
      return () => { ipcRenderer.removeListener('cert-ui:ask', listener); };
    },
  },

  // Copy to phone (electron/walletCopy/listener.ts): a pipe for encrypted frames; the page runs the protocol.
  walletCopy: {
    start: (instance: string) => ipcRenderer.invoke('walletCopy:start', { instance }),
    send: (conn: number, data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('walletCopy:send', { conn, data }),
    accepted: (conn: number): Promise<boolean> => ipcRenderer.invoke('walletCopy:accepted', conn),
    reject: (conn: number): Promise<void> => ipcRenderer.invoke('walletCopy:reject', conn),
    stop: (): Promise<void> => ipcRenderer.invoke('walletCopy:stop'),
    protect: (on: boolean): Promise<boolean> => ipcRenderer.invoke('walletCopy:protect', on),
    deviceName: (): Promise<string> => ipcRenderer.invoke('walletCopy:device-name'),
    saveFile: (name: string, data: Uint8Array): Promise<{ ok: true, fileName: string } | { ok: false, error: string }> => ipcRenderer.invoke('walletCopy:save-file', { name, data }),
    revealFile: (): Promise<boolean> => ipcRenderer.invoke('walletCopy:reveal-file'),
    deleteFile: (): Promise<boolean> => ipcRenderer.invoke('walletCopy:delete-file'),
    on: (channel: 'connection' | 'frame' | 'closed' | 'window-closed', callback: (payload: any) => void) => {
      const name = `walletCopy:${channel}`
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
      ipcRenderer.on(name, listener);
      return () => { ipcRenderer.removeListener(name, listener); };
    },
  },

  // The shortcut that opens the tray menu from any app (electron/globalHotkey.ts).
  hotkey: {
    get: () => ipcRenderer.invoke('hotkey:get'),
    set: (choice: string) => ipcRenderer.invoke('hotkey:set', choice),
  },

  // The computer going to sleep or locking its screen ('system-lock'), and waking or unlocking
  // ('system-resume'): the wallet locks on the first (if the setting is on), the lock screen
  // opens biometrics on the second. Each returns an unsubscribe function.
  power: {
    onSystemLock: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('system-lock', listener);
      return () => { ipcRenderer.removeListener('system-lock', listener); };
    },
    onSystemResume: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('system-resume', listener);
      return () => { ipcRenderer.removeListener('system-resume', listener); };
    },
  },

  // Commands from the native app menu (Go, View → Command palette and Refresh, Help → Keyboard shortcuts).
  appCommands: {
    onCommand: (callback: (payload: { command: string; viaAccelerator?: boolean; fromTray?: boolean }) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: { command: string; viaAccelerator?: boolean; fromTray?: boolean }) => callback(payload);
      ipcRenderer.on('app-command', listener);
      return () => { ipcRenderer.removeListener('app-command', listener); };
    }
  },

  // Transaction fee settings
  fees: {
    get: (chain: 'main' | 'test' | 'ttn' | 'tstn') =>
      ipcRenderer.invoke('fees:get', chain),
    set: (chain: 'main' | 'test' | 'ttn' | 'tstn', rate: number | null) =>
      ipcRenderer.invoke('fees:set', chain, rate)
  },

  // Durable color-module store (electron/colorStore.ts): main process is the single writer
  colorStore: {
    get: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string): Promise<string | undefined> =>
      ipcRenderer.invoke('color-store:get', identityKey, chain, key),
    set: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string, value: string): Promise<void> =>
      ipcRenderer.invoke('color-store:set', identityKey, chain, key, value),
    delete: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string): Promise<void> =>
      ipcRenderer.invoke('color-store:delete', identityKey, chain, key),
    keys: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', prefix: string): Promise<string[]> =>
      ipcRenderer.invoke('color-store:keys', identityKey, chain, prefix)
  },

  // Mandala host store (electron/colorStore.ts, MANDALA_STORE_CHANNELS): host
  // ledger and @bsv/mandala journals; keys start with `mandala.`
  mandalaStore: {
    get: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string): Promise<string | undefined> =>
      ipcRenderer.invoke('mandala-store:get', identityKey, chain, key),
    set: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string, value: string): Promise<void> =>
      ipcRenderer.invoke('mandala-store:set', identityKey, chain, key, value),
    delete: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', key: string): Promise<void> =>
      ipcRenderer.invoke('mandala-store:delete', identityKey, chain, key),
    keys: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', prefix: string): Promise<string[]> =>
      ipcRenderer.invoke('mandala-store:keys', identityKey, chain, prefix)
  },

  // 1Color broadcast guard (electron/colorBroadcastGuard.ts): the renderer releases a
  // held txid only after the color module reports it settled
  colorGuard: {
    held: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn'): Promise<string[]> =>
      ipcRenderer.invoke('color-guard:list', identityKey, chain),
    release: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', txid: string): Promise<void> =>
      ipcRenderer.invoke('color-guard:release', identityKey, chain, txid),
    onHeld: (cb: (txid: string) => void): (() => void) => {
      const listener = (_event: unknown, txid: unknown) => { if (typeof txid === 'string') cb(txid); };
      ipcRenderer.on('color-guard:held', listener);
      return () => { ipcRenderer.removeListener('color-guard:held', listener); };
    }
  },

  app: {
    restart: () => ipcRenderer.invoke('app:restart')
  },

  // Direct payments: offer this device's local addresses to wallets on the same network
  webrtc: {
    shareLocalAddress: (share: boolean): Promise<void> => ipcRenderer.invoke('webrtc:share-local-address', share)
  },

  // Troubleshoot: re-run the HTTPS bridge certificate trust flow
  cert: {
    checkAndRepair: () => ipcRenderer.invoke('cert:check-and-repair')
  },

  // HTTP request/response handling
  onHttpRequest: (callback: (event: any) => void) => {
    ipcRenderer.on('http-request', (_event, request) => callback(request));
  },
  onHttpRequestCancelled: (callback: (event: { request_id: number; reason?: string }) => void) => {
    ipcRenderer.on('http-request-cancelled', (_event, payload) => callback(payload));
  },
  sendHttpResponse: (response: any) => {
    ipcRenderer.send('http-response', response);
  },

  // Transaction status changes seen by the monitor (Arcade SSE events among them)
  onTxStatusChanged: (callback: (event: TxStatusChangedEvent) => void) => {
    const listener = (_event: unknown, payload: TxStatusChangedEvent) => callback(payload);
    ipcRenderer.on('wallet:tx-status-changed', listener);
    return () => { ipcRenderer.removeListener('wallet:tx-status-changed', listener); };
  },
  removeHttpRequestListener: () => {
    ipcRenderer.removeAllListeners('http-request');
    ipcRenderer.removeAllListeners('http-request-cancelled');
  },

  walletData: {
    call: (action: string, data: Record<string, unknown>) => ipcRenderer.invoke('wallet-data:call', action, data),
    onProgress: (callback: (message: string) => void) => {
      const listener = (_event: unknown, message: string) => callback(message);
      ipcRenderer.on('wallet-data:progress', listener);
      return () => ipcRenderer.removeListener('wallet-data:progress', listener);
    }
  },

  // Storage operations
  storage: {
    releaseNetwork: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') =>
      ipcRenderer.invoke('storage:release-network', identityKey, chain),
    isAvailable: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') =>
      ipcRenderer.invoke('storage:is-available', identityKey, chain),
    makeAvailable: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') =>
      ipcRenderer.invoke('storage:make-available', identityKey, chain),
    initializeServices: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', settings: import('./networkConfig.js').NetworkSettings | undefined, callbackToken: string) =>
      ipcRenderer.invoke('storage:initialize-services', identityKey, chain, settings, callbackToken),
    callMethod: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', method: string, args: any[]) =>
      ipcRenderer.invoke('storage:call-method', identityKey, chain, method, args)
  },

  // Secret store (vault-backed; requires unlock)
  secrets: {
    getAll: (): Promise<Record<string, string>> =>
      ipcRenderer.invoke('secrets:get-all'),
    set: (name: string, value: string): Promise<void> =>
      ipcRenderer.invoke('secrets:set', name, value),
    delete: (name: string): Promise<void> =>
      ipcRenderer.invoke('secrets:delete', name),
  },

  // Vault unlock / enroll (cold-start gate)
  vault: {
    status: (): Promise<{
      locked: boolean
      hasVault: boolean
      methods: Array<'se' | 'passphrase'>
      biometricsAvailable: boolean
      needsMigration: boolean
    }> => ipcRenderer.invoke('vault:status'),
    unlockWithPassphrase: (passphrase: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:unlock-passphrase', passphrase),
    unlockWithBiometrics: (): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:unlock-biometrics'),
    enroll: (options: {
      passphrase: string
      enableBiometrics: boolean
      initialSecrets?: Record<string, string>
    }): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:enroll', options),
    // Re-authentication before secrets: checks only, the vault stays as it is.
    verifyPassphrase: (passphrase: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:verify-passphrase', passphrase),
    verifyBiometrics: (): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:verify-biometrics'),
    // Touch ID after setup (Settings).
    enableBiometrics: (passphrase: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:enable-biometrics', passphrase),
    disableBiometrics: (): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('vault:disable-biometrics'),
    lock: (): Promise<void> => ipcRenderer.invoke('vault:lock'),
    endSession: (): Promise<void> => ipcRenderer.invoke('vault:end-session'),
    destroy: (): Promise<void> => ipcRenderer.invoke('vault:destroy'),
    // Unlocked from the tray with Touch ID (electron/trayUnlock.ts). Returns the unsubscribe.
    onUnlockedExternally: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('vault:unlocked-externally', listener);
      return () => { ipcRenderer.removeListener('vault:unlocked-externally', listener); };
    },
  },

  bootConfig: {
    get: (): Promise<any> => ipcRenderer.invoke('boot-config:get'),
    set: (config: any): Promise<void> => ipcRenderer.invoke('boot-config:set', config),
  },

  // Auto-update operations
  updates: {
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    getState: () => ipcRenderer.invoke('update:get-state'),
    onUpdateAvailable: (callback: (info: any) => void) => {
      ipcRenderer.on('update-available', (_event, info) => callback(info));
    },
    onDownloadProgress: (callback: (progress: any) => void) => {
      ipcRenderer.on('update-download-progress', (_event, progress) => callback(progress));
    },
    onUpdateDownloaded: (callback: (info: any) => void) => {
      ipcRenderer.on('update-downloaded', (_event, info) => callback(info));
    },
    onUpdateError: (callback: (error: string) => void) => {
      ipcRenderer.on('update-error', (_event, error) => callback(error));
    },
    removeAllListeners: () => {
      ipcRenderer.removeAllListeners('update-available');
      ipcRenderer.removeAllListeners('update-download-progress');
      ipcRenderer.removeAllListeners('update-downloaded');
      ipcRenderer.removeAllListeners('update-error');
    }
  }
});

// Type definitions for window.electronAPI
export interface ElectronAPI {
  walletData: {
    call: (action: string, data: Record<string, unknown>) => Promise<any>;
    onProgress: (callback: (message: string) => void) => () => void;
  };

  isFocused: () => Promise<boolean>;
  requestFocus: () => Promise<void>;
  relinquishFocus: () => Promise<void>;
  downloadFile: (fileName: string, content: number[]) => Promise<{ success: boolean; path?: string; error?: string }>;
  saveFile: (defaultPath: string, content: number[]) => Promise<{ success: boolean; path?: string; canceled?: boolean; error?: string }>;
  proxyFetchManifest: (url: string) => Promise<{ status: number; headers: [string, string][]; body: string }>;
  network: {
    getProxySettings: () => Promise<{ mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string; restartRequired?: boolean }>;
    setProxySettings: (settings: { mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string }) => Promise<{ success: boolean; settings?: { mode: 'direct' | 'fixed_servers'; proxyRules: string; lastProxyRules?: string }; restartRequired?: boolean; error?: string }>;
    onOpenSettings: (callback: () => void) => void;
    removeOpenSettingsListener: (callback: () => void) => void;
  };
  /** Commands from the native app menu; `viaAccelerator` when its keyboard shortcut chose it. Returns the unsubscribe. */
  appCommands: {
    onCommand: (callback: (payload: { command: string; viaAccelerator?: boolean; fromTray?: boolean }) => void) => () => void;
  };
  fees: {
    get: (chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<FeeSettingsView>;
    set: (chain: 'main' | 'test' | 'ttn' | 'tstn', rate: number | null) => Promise<{
      success: boolean;
      settings?: FeeSettingsView;
      error?: string;
    }>;
  };
  /** Durable color-module store, namespaced per identity and chain (electron/colorStore.ts). */
  colorStore: ColorStoreAPI;
  /** Mandala host store (host ledger + @bsv/mandala journals); keys start with `mandala.`. */
  mandalaStore: ColorStoreAPI;
  /** 1Color broadcast guard: held txids and their release (electron/colorBroadcastGuard.ts). */
  colorGuard: ColorGuardAPI;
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
  /** Returns an unsubscribe function. */
  onTxStatusChanged: (callback: (event: TxStatusChangedEvent) => void) => () => void;
  storage: {
    releaseNetwork: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<{ success: boolean; error?: string }>;
    isAvailable: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<boolean>;
    makeAvailable: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => Promise<{ success: boolean; settings?: any; error?: string }>;
    initializeServices: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', settings: import('./networkConfig.js').NetworkSettings | undefined, callbackToken: string) => Promise<{ success: boolean; error?: string }>;
    callMethod: (identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', method: string, args: any[]) => Promise<{ success: boolean; result?: any; error?: string; walletError?: string }>;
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
