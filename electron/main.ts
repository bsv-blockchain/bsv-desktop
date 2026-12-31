// First: fixes app.name (data folder, keychain entry) before anything reads a path.
import './appIdentity.js';
import { ttnStudioOrigin } from './ttnPackage.js';
import { app, BrowserWindow, ipcMain, dialog, shell, session, powerMonitor, screen, clipboard, globalShortcut } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import fs from 'fs';
import { startHttpServer, PortInUseError } from './httpServer.js';
import { registerBridgeControlIpc } from './bridgeControl.js';
import { registerWalletCopyIpc } from './walletCopy/listener.js';
import { canUnlockFromTray, configureTrayUnlock, sharedBiometricUnlock, unlockInBackground } from './trayUnlock.js';
import { createHotkeyController, registerHotkeyIpc } from './globalHotkey.js';
import * as trayModule from './tray.js';
import { buildApplicationMenu } from './appMenu.js';
import { createOldCopyOffer } from './oldAppCopy.js';
import { createTray, getTrayBounds, getTraySettings, handleLaunchArgs, keepRunningOnClose, launchedHidden, markQuitting, refreshTrayMenu, resetTrayState, showMainWindow } from './tray.js';
import { approvalPanel, configureApprovalPanel, PANEL_FRAME_NAME } from './approvalPanel.js';
import { applyPersistedProxySettings, registerNetworkIpc } from './networkSettings.js';
import { installSessionFetch } from './sessionFetch.js';
import { registerWalletPortabilityIpc } from './wallet-portability/ipc.js';
import type { WalletPortabilityService } from './wallet-portability/service.js';
import { integrateAppImageDesktopEntry } from './linuxDesktopIntegration.js';
import { FeeSettingsService, registerFeeSettingsIpc } from './feeSettings.js';
import { ColorStoreService, MANDALA_STORE_CHANNELS, MANDALA_STORE_KEY_PREFIX, defaultMandalaStoreRoot, registerColorStoreIpc } from './colorStore.js';
import { COLOR_GUARD_CHANNELS, createColorHeldSweeper, registerColorGuardIpc, sharedColorGuardJournal, sweepColorGuard } from './colorBroadcastGuard.js';
import { arcadeUrl } from './endpoints.js';
import { getBootConfig } from './bootConfig.js';
import { checkAndRepairCertTrust, registerCertTrustUi } from './sslCert.js';
import { applyUserDataOverride } from './userDataOverride.js';
import { hideLocalAddressesFromWebRtc, limitMediaToCamera, shareLocalAddressWithWebRtc } from './webrtcPrivacy.js';
import { registerSystemSettingsIpc } from './systemSettings.js';
import { isDevMode } from './rendererSource.js';
import { startRegtestIssuer } from './regtestIssuer.js';
import { validateManifestUrl } from './manifestSecurity.js';
import { MIN_SIZE, WINDOW_STATE_FILE, loadWindowState, resolveWindowState, trackWindowState } from './windowState.js';

const isPackaged = app.isPackaged;
const isDev = isDevMode(isPackaged);

// A paired source run uses a separate sandbox before any wallet, tray, bridge or IPC setup.
// Invalid pairing must never fall back to opening a real wallet.
if (!isPackaged && process.env.EPIC_ISSUER_PAIR_FILE !== undefined) {
  startRegtestIssuer(isDev).catch(() => {
    console.error('Unable to open the isolated EPIC regtest issuer. Check the private pairing file and local server.');
    app.exit(1);
  });
} else {

// BSV_DESKTOP_USER_DATA moves userData so a second copy of the app (a second
// test wallet) can run on one machine. This has to stay ahead of everything
// else: it must run before the app is ready, and nothing imported above reads
// userData while its module loads (they all read it inside functions).
applyUserDataOverride(app);

// One copy at a time: the app lives on in the tray, so opening it again (Dock, Start menu, a login
// item) should bring that copy forward, not start a second one that can't get the bridge's port.
// After the userData override, so test and alternate profiles each get their own lock.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  // A Windows taskbar task (`--tray-action=pay|get-paid|lock`, checked against a whitelist in
  // tray.ts) does what it says; any other launch just brings the window forward.
  app.on('second-instance', (_event, argv) => { if (!handleLaunchArgs(Array.isArray(argv) ? argv : [])) showMainWindow(); });
}

const require = createRequire(import.meta.url);

// Lazy load storage to avoid loading knex/better-sqlite3 at startup
let storageManager: any = null;
let storageCallFailure: ((error: unknown) => { success: false; error: string; walletError?: string }) | null = null;
// One load shared by concurrent callers, so the listener below is added once.
// A failed load is forgotten, so the next caller tries again.
let storageManagerLoad: Promise<any> | null = null;

/** The 1Color broadcast guard's release/sweep options (contract §8.2): every storage access inside the storage fence. */
const colorGuardIpcOptions: Parameters<typeof registerColorGuardIpc>[1] = {
  journal: sharedColorGuardJournal(),
  withStorage: async (identityKey, chain, fn) => {
    const manager = await getStorageManager();
    return await manager.withColorGuardStorage(identityKey, chain, fn);
  }
};

async function getStorageManager() {
  storageManagerLoad ??= import('./storage.js').then(module => {
    // Push monitor-observed status changes (Arcade SSE events among them) to
    // the renderer, so the UI refreshes as they happen rather than on its next poll.
    module.storageManager.onTxStatusChanged((event: unknown) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wallet:tx-status-changed', event);
    });
    // A held 1Color broadcast: every window's color module runs a settle tick,
    // which ends with a release drain (contract §8.2). Main also re-parks the
    // withheld req itself, so no window is needed to stop its attempts growing.
    const sweepHeld = createColorHeldSweeper({
      sweep: async (identityKey, chain) => await sweepColorGuard(colorGuardIpcOptions, identityKey, chain)
    });
    module.storageManager.onColorHeld((event: { identityKey: string; chain: string; txid: string }) => {
      sweepHeld(event);
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(COLOR_GUARD_CHANNELS.held, event.txid);
      }
    });
    storageManager = module.storageManager;
    storageCallFailure = module.storageCallFailure;
    return storageManager;
  }).catch(error => {
    storageManagerLoad = null;
    throw error;
  });
  return storageManagerLoad;
}

/**
 * The desktop counterpart of bsv-wallet fetching Arcade events on return to the
 * foreground: reopen any SSE stream that dropped while the user was away.
 */
function requestArcadeEvents() {
  storageManager?.requestArcadeEvents?.();
}

let walletDataService: Promise<WalletPortabilityService> | undefined;
registerWalletPortabilityIpc(() => mainWindow, () => walletDataService ??= (async () => {
  const [{ WalletArchiveRepository }, { WalletPortabilityService }, { walletDataDirectory }] = await Promise.all([
    import('./wallet-portability/repository.js'), import('./wallet-portability/service.js'), import('./wallet-portability/bindings.js')
  ]);
  const repository = new WalletArchiveRepository(walletDataDirectory()); await repository.ready();
  return new WalletPortabilityService(repository, await getStorageManager());
})().catch(error => { walletDataService = undefined; throw error; }));

// Lazy load updater to avoid loading electron-updater at startup
let updaterModule: any = null;
function getUpdaterModule() {
  if (!updaterModule) {
    updaterModule = require('./updater.cjs');
  }
  return updaterModule;
}

// Lazy load secret store (v1 migration only)
let secretStoreModule: typeof import('./secretStore.js') | null = null;
async function getSecretStore() {
  if (!secretStoreModule) {
    secretStoreModule = await import('./secretStore.js');
  }
  return secretStoreModule;
}

// Lazy load vault (biometric / passphrase sealed secrets)
let vaultModule: typeof import('./vault.js') | null = null;
async function getVault() {
  if (!vaultModule) {
    vaultModule = await import('./vault.js');
  }
  return vaultModule;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: BrowserWindow | null = null;
let httpServerCleanup: (() => Promise<void>) | null = null;
let cleanupStarted = false;

async function cleanupBeforeExit(): Promise<void> {
  if (cleanupStarted) return;
  cleanupStarted = true;

  if (walletDataService) await (await walletDataService).close();
  if (storageManager) {
    try {
      await storageManager.cleanup();
    } catch (error) {
      console.error('Failed to clean up storage manager before exit:', error);
    } finally {
      storageManager = null;
    }
  }

  if (httpServerCleanup) {
    const cleanup = httpServerCleanup;
    httpServerCleanup = null;

    try {
      await cleanup();
    } catch (error) {
      console.error('Failed to clean up HTTP server before exit:', error);
    }
  }
}

// Store previous focused app on macOS
let prevBundleId: string | null = null;

// Linux display server configuration
// Add command-line switches for better Wayland/X11 compatibility
if (process.platform === 'linux') {
  // Try Wayland first, but allow fallback to X11
  // If WAYLAND_DISPLAY is not set or Wayland fails, Electron will automatically fall back to X11
  // This helps with various Linux display server configurations
  
  // Disable GPU sandbox on Linux for better compatibility with different display servers
  // This is commonly needed for AppImages and snap packages
  app.commandLine.appendSwitch('--disable-gpu-sandbox');
  
  // Enable features that improve display server compatibility
  app.commandLine.appendSwitch('--enable-features', 'WaylandWindowDecorations');
  
  // If user explicitly sets X11, respect that
  if (process.env.GDK_BACKEND === 'x11' || process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    app.commandLine.appendSwitch('--ozone-platform', 'x11');
  }
  // Otherwise, let Electron auto-detect and use Wayland if available, with X11 fallback
}

// Get icon path based on platform and environment
function getIconPath(): string | undefined {
  if (process.platform === 'darwin') {
    // macOS uses .icns in production, .png in dev
    // The macOS-shaped artwork (rounded square on Apple's icon grid), the same as the bundle's .icns.
    return isDev
      ? path.join(__dirname, '../build/icon-mac.png')
      : path.join(__dirname, '../build/icon.icns');
  } else if (process.platform === 'win32') {
    // Windows uses .ico
    return isDev
      ? path.join(__dirname, '../images/icon.png')
      : path.join(__dirname, '../build/icon.ico');
  } else {
    // Linux uses .png
    return path.join(__dirname, '../build/icon.png');
  }
}

function createWindow() {
  // Reopen where it was last time, moved onto a display that's still attached (windowState.ts).
  const windowStateFile = path.join(app.getPath('userData'), WINDOW_STATE_FILE);
  const windowState = resolveWindowState(
    loadWindowState(windowStateFile),
    screen.getAllDisplays().map(display => display.workArea),
    screen.getPrimaryDisplay().workArea
  );
  mainWindow = new BrowserWindow({
    ...(windowState.x !== undefined && windowState.y !== undefined ? { x: windowState.x, y: windowState.y } : {}),
    width: windowState.width,
    height: windowState.height,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    icon: getIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    },
    title: 'BSV Browser',
    // On macOS, no title bar: the traffic lights sit inside the sidebar's top corner (as in
    // Raycast), and the page marks its own drag areas (-webkit-app-region, windowChrome.ts).
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 20, y: 20 } } : {}),
    show: false
  });
  // The default of the "Connect directly on the same network" setting; the page sends the
  // user's choice as soon as it starts, before any wallet can connect (webrtcPrivacy.ts).
  shareLocalAddressWithWebRtc(mainWindow.webContents, true);

  // Load the app
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  trackWindowState(mainWindow, windowStateFile);

  mainWindow.once('ready-to-show', () => {
    if (windowState.maximized) mainWindow?.maximize();
    // Started by the login item: the page loads (so apps can reach the wallet) but stays in the tray.
    if (launchedHidden()) {
      if (process.platform === 'darwin' && !getTraySettings().keepInDock) app.dock?.hide();
      return;
    }
    mainWindow?.show();
  });
  // Closing the window keeps the app in the tray.
  keepRunningOnClose(mainWindow);
  // A reload or a crashed page starts locked: the tray says so until the page reports in.
  mainWindow.webContents.on('did-start-loading', resetTrayState);
  // The approval popup is drawn by this page: a reload or crash leaves it empty, so it closes.
  mainWindow.webContents.on('did-start-loading', () => approvalPanel()?.onMainPageGone());
  mainWindow.webContents.on('render-process-gone', () => approvalPanel()?.onMainPageGone());
  mainWindow.webContents.on('render-process-gone', resetTrayState);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.on('focus', requestArcadeEvents);
  // The window came forward: a request in the approval popup moves back into its bottom sheet.
  mainWindow.on('focus', () => approvalPanel()?.onMainWindowFocus());

  // The approval popup (approvalPanel.ts): the one window the page may open, a blank page it draws itself.
  mainWindow.webContents.on('did-create-window', (child, details) => {
    if (details.frameName === PANEL_FRAME_NAME && approvalPanel()) approvalPanel()!.attach(child);
    else child.destroy();
  });

  // Open external links in the default browser
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const panelOptions = approvalPanel()?.windowOpenOverride({ url, frameName });
    if (panelOptions) return { action: 'allow', overrideBrowserWindowOptions: panelOptions };
    // Only ever hand http(s) URLs to the OS; deny everything else
    // (javascript:, file:, data:, custom protocol handlers, etc.).
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' }; // Never let the renderer open a new Electron window
  });

  // Handle navigation attempts (like clicking links). Cover both will-navigate
  // and will-redirect — the latter fires on server-side redirects and was
  // previously unguarded.
  const handleNavigation = (event: Electron.Event, url: string) => {
    if (isAppUrl(url)) {
      return; // in-app navigation is fine
    }
    // Anything else leaves the app: block it and only forward safe URLs to the OS.
    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
  };
  mainWindow.webContents.on('will-navigate', handleNavigation);
  mainWindow.webContents.on('will-redirect', handleNavigation);
}

// True for URLs that belong to the app itself (dev server or packaged file://).
function isAppUrl(url: string): boolean {
  const appUrl = isDev ? 'http://localhost:5173' : 'file://';
  return url.startsWith(appUrl);
}

// Only http(s) URLs may be handed to shell.openExternal. This blocks
// javascript:, file:, data: and arbitrary custom-protocol handlers.
function isSafeExternalUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

// ===== IPC Handlers =====

registerNetworkIpc({
  hasActiveMonitorWorkers: () => {
    // storageManager is only set after first storage use; no workers if never loaded
    return Boolean(storageManager?.hasActiveMonitorWorkers?.());
  }
});

// Fee policy requests use Chromium's session fetch so the user's configured
// proxy is respected. The service snapshots persisted rates at process start;
// saved changes are picked up on the next restart.
const feeSettingsService = new FeeSettingsService({
  arcadeUrlForChain: chain => getBootConfig()?.networkSettings?.[chain]?.arcadeUrl || arcadeUrl(chain),
  fetch: (url, options) => session.defaultSession.fetch(url, options as any) as any
});
registerFeeSettingsIpc(ipcMain, feeSettingsService);

// Durable store for the BRC-207 color module (receipt and settlement evidence,
// contract D5). The main process is its single writer; every window uses IPC.
registerColorStoreIpc(ipcMain, new ColorStoreService());

// Mandala host store (design §9 B7): the host ledger the Mandala issuer-v1
// handler credits from, and the @bsv/mandala journals. Same layout, its own
// root and channels; renderer IPC only, never over BRC-100.
registerColorStoreIpc(
  ipcMain,
  new ColorStoreService({ root: defaultMandalaStoreRoot(), keyPrefix: MANDALA_STORE_KEY_PREFIX }),
  MANDALA_STORE_CHANNELS
);

// 1Color broadcast guard (contract §8.2): the renderer lists held txids and
// releases each one once its color module reports it settled. The release
// posts inside the storage access fence.
registerColorGuardIpc(ipcMain, colorGuardIpcOptions);

// Check if window is focused
ipcMain.handle('webrtc:share-local-address', (event, share: unknown) => {
  shareLocalAddressWithWebRtc(event.sender, share);
});

ipcMain.handle('is-focused', () => {
  return mainWindow?.isFocused() ?? false;
});

// Keeps the window out of screenshots and screen recordings while secrets (a recovery phrase) are
// on screen. Honoured on macOS and Windows; Linux has no such control, so it's a no-op there.
// Clears the clipboard only if it still holds what we copied (a recovery phrase), so anything the
// person copied since is left alone.
ipcMain.handle('clipboard:clear-if', (_event, expected: unknown) => {
  if (typeof expected === 'string' && expected && clipboard.readText() === expected) clipboard.clear();
});

ipcMain.handle('window:set-content-protection', (_event, enabled: unknown) => {
  mainWindow?.setContentProtection(enabled === true);
});

// The app's own bundle ID — used to avoid capturing ourselves as prevBundleId
const OWN_BUNDLE_ID = 'com.bsvblockchain.bsvdesktop';

// Request focus - platform-specific implementations
ipcMain.handle('request-focus', async () => {
  if (!mainWindow) return;

  if (process.platform === 'darwin') {
    // macOS specific focus handling
    const { execFile } = await import('child_process');
    const util = await import('util');
    const execFilePromise = util.promisify(execFile);

    try {
      // Capture currently focused app before we steal focus
      const { stdout } = await execFilePromise('osascript', [
        '-e',
        'tell application "System Events" to get the bundle identifier of the first process whose frontmost is true'
      ]);
      const captured = stdout.trim();
      // Don't record ourselves — can happen if focus is called while already active
      if (captured && captured !== OWN_BUNDLE_ID) {
        prevBundleId = captured;
      }
    } catch (error) {
      console.error('Failed to capture previous bundle ID:', error);
    }

    // Show and focus the window
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();

    // Request attention (bounces dock icon)
    app.dock?.bounce('informational');

    // Multiple focus attempts
    for (let i = 0; i < 3; i++) {
      mainWindow.focus();
      if (mainWindow.isFocused()) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  } else if (process.platform === 'win32') {
    // Windows specific focus handling
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();

    // Temporarily set always-on-top to force focus
    mainWindow.setAlwaysOnTop(true);
    setTimeout(() => {
      mainWindow?.setAlwaysOnTop(false);
    }, 100);
  } else {
    // Linux focus handling
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();

    // Sometimes need multiple attempts on Linux
    await new Promise(resolve => setTimeout(resolve, 30));
    if (!mainWindow.isFocused()) {
      mainWindow.focus();
    }
  }
});

// Relinquish focus
ipcMain.handle('relinquish-focus', async () => {
  if (!mainWindow) return;

  if (process.platform === 'darwin') {
    // macOS: try to restore previous app
    if (prevBundleId && prevBundleId !== 'com.apple.finder' && prevBundleId !== OWN_BUNDLE_ID) {
      const util = await import('util');
      const { execFile } = await import('child_process');
      const execFilePromise = util.promisify(execFile);
      const target = prevBundleId;
      prevBundleId = null;
      // Bundle identifiers are reverse-DNS strings; reject anything with
      // characters that could alter the AppleScript expression before use.
      if (!/^[A-Za-z0-9.\-]+$/.test(target)) {
        console.error('Refusing to restore focus: invalid bundle identifier');
        return;
      }
      try {
        // Blur our window first so macOS doesn't fight the activation
        mainWindow.blur();
        // Note: 'tell application id "..." to activate' is ignored by macOS 26
        // when called from a subprocess. 'set frontmost' via System Events works.
        await execFilePromise('osascript', [
          '-e',
          `tell application "System Events" to set frontmost of (first process whose bundle identifier is "${target}") to true`
        ]);
      } catch (error) {
        console.error('Failed to restore previous app:', error);
      }
    }
    // Don't clear prevBundleId on a no-op relinquish — a spurious call (e.g.
    // from an empty queue on mount) must not wipe a valid stored value.
  } else {
    // Windows/Linux: minimize the window
    mainWindow.minimize();
  }
});

// Download file to Downloads folder
ipcMain.handle('download-file', async (_event, fileName: string, content: number[]) => {
  try {
    const downloadsPath = app.getPath('downloads');

    // Handle duplicate file names
    let finalPath = path.join(downloadsPath, fileName);
    const ext = path.extname(fileName);
    const stem = path.basename(fileName, ext);

    let counter = 1;
    while (fs.existsSync(finalPath)) {
      const newName = ext
        ? `${stem} (${counter})${ext}`
        : `${stem} (${counter})`;
      finalPath = path.join(downloadsPath, newName);
      counter++;
    }

    // Write the file
    const buffer = Buffer.from(content);
    fs.writeFileSync(finalPath, buffer);

    return { success: true, path: finalPath };
  } catch (error) {
    console.error('Download failed:', error);
    return { success: false, error: String(error) };
  }
});

// Save file with dialog
ipcMain.handle('save-file', async (_event, defaultPath: string, content: number[]) => {
  try {
    if (!mainWindow) return { success: false, error: 'No window available' };

    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath,
      filters: [
        { name: 'All Files', extensions: ['*'] }
      ]
    });

    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true };
    }

    const buffer = Buffer.from(content);
    fs.writeFileSync(result.filePath, buffer);

    return { success: true, path: result.filePath };
  } catch (error) {
    console.error('Save file failed:', error);
    return { success: false, error: String(error) };
  }
});

// Proxy fetch for manifest.json files
ipcMain.handle('proxy-fetch-manifest', async (event, inputUrl: string) => {
  // Only the main application window's main frame may use this privileged IPC.
  if (!mainWindow ||
      event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Untrusted manifest proxy caller');
  }

  const MAX_BODY_BYTES = 1024 * 1024;

  try {
    const url = await validateManifestUrl(inputUrl);

    // Electron 41's session.fetch rejects manual redirects rather than
    // exposing the redirect response and Location header. Reject redirects
    // explicitly instead of risking an automatic request to an unchecked URL.
    const response = await session.defaultSession.fetch(url.href, {
      headers: {
        'User-Agent': 'bsv-desktop-electron/1.0',
        'Accept': 'application/json, */*;q=0.8',
      },
      redirect: 'error',
    });

    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_BODY_BYTES) {
      throw new Error('Manifest response exceeds the 1 MiB limit');
    }

    // Read incrementally so a response without Content-Length cannot consume
    // unbounded memory.
    const reader = response.body?.getReader();
    let body = '';

    if (reader) {
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel();
          throw new Error('Manifest response exceeds the 1 MiB limit');
        }
        chunks.push(value);
      }

      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      body = new TextDecoder().decode(combined);
    }

    const headers: [string, string][] = [];
    response.headers.forEach((value, key) => {
      headers.push([key, value]);
    });

    return {
      status: response.status,
      headers,
      body,
    };
  } catch (error) {
    throw new Error(String(error));
  }
});

ipcMain.handle('cert:check-and-repair', async () => checkAndRepairCertTrust(mainWindow));
// The certificate trust prompt's in-app sheet (CertTrustSheet): explained in the app, then macOS asks.
registerCertTrustUi(ipcMain, event => !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame);
// The device's permission settings (Local Network, firewall, camera, notifications), from where one is missing.
registerSystemSettingsIpc(ipcMain, event => !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame);

// Process exits in this handler; the invoke Promise is not observed by the renderer.
ipcMain.handle('app:restart', async () => {
  try {
    await cleanupBeforeExit();
  } catch (error) {
    console.error('App restart cleanup failed:', error);
  }
  app.relaunch();
  app.exit(0);
});

// Forward HTTP requests to renderer
ipcMain.on('http-response', (_event, response) => {
  if (mainWindow) {
    mainWindow.webContents.send('http-response', response);
  }
});

// ===== Storage IPC Handlers =====

// Check if storage can be made available
ipcMain.handle('storage:is-available', async (_event, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => {
  try {
    const manager = await getStorageManager();
    return await manager.request(identityKey, chain, () => manager.isAvailable(identityKey, chain));
  } catch (error) {
    console.error('[IPC] storage:is-available error:', error);
    throw error;
  }
});

// Make storage available (initialize database)
ipcMain.handle('storage:make-available', async (_event, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => {
  try {
    const manager = await getStorageManager();
    const settings = await manager.request(identityKey, chain, () => manager.makeAvailable(identityKey, chain));
    return { success: true, settings };
  } catch (error: any) {
    console.error('[IPC] storage:make-available error:', error);
    return { success: false, error: error.message };
  }
});

// Call a storage method
ipcMain.handle('storage:call-method', async (_event, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', method: string, args: any[]) => {
  try {
    const manager = await getStorageManager();
    const result = await manager.request(identityKey, chain, () => manager.callStorageMethod(identityKey, chain, method, args));
    return { success: true, result };
  } catch (error: any) {
    console.error('[IPC] storage:call-method error:', error);
    return storageCallFailure ? storageCallFailure(error) : { success: false, error: error.message };
  }
});

// Initialize services on storage
ipcMain.handle('storage:initialize-services', async (_event, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn', settings: import('./networkConfig.js').NetworkSettings | undefined, callbackToken: string) => {
  try {
    const manager = await getStorageManager();
    await manager.request(identityKey, chain, () => manager.initializeServices(identityKey, chain, settings, callbackToken));
    return { success: true };
  } catch (error: any) {
    console.error('[IPC] storage:initialize-services error:', error);
    return { success: false, error: error.message };
  }
});

// ===== Vault + Secret IPC Handlers =====
ipcMain.handle('storage:release-network', async (_event, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn') => {
  try {
    const manager = await getStorageManager();
    await manager.releaseNetwork(identityKey, chain);
    return { success: true };
  } catch (error: any) { return { success: false, error: error.message }; }
});

ipcMain.handle('vault:status', async () => {
  const vault = await getVault();
  return vault.status();
});

ipcMain.handle('vault:unlock-passphrase', async (_event, passphrase: string) => {
  const vault = await getVault();
  return vault.unlockWithPassphrase(passphrase);
});

ipcMain.handle('vault:unlock-biometrics', async () => {
  const vault = await getVault();
  // Shared with the tray's Touch ID unlock (trayUnlock.ts): one prompt at a time.
  return sharedBiometricUnlock(() => vault.unlockWithBiometrics());
});

ipcMain.handle(
  'vault:enroll',
  async (
    _event,
    options: { passphrase: string; enableBiometrics: boolean; initialSecrets?: Record<string, string> }
  ) => {
    const vault = await getVault();
    // Migrate v1 secrets.dat if present
    if (vault.needsMigration()) {
      const store = await getSecretStore();
      const map = store.getAll();
      const merged = { ...map, ...(options.initialSecrets || {}) };
      return vault.migrateFromSecretMap(merged, {
        passphrase: options.passphrase,
        enableBiometrics: options.enableBiometrics,
      });
    }
    return vault.enroll(options);
  }
);

// Re-authentication before secrets: verify only, never unlocks, locks or rewrites the vault.
ipcMain.handle('vault:verify-passphrase', async (_event, passphrase: string) => {
  const vault = await getVault();
  return vault.verifyPassphrase(typeof passphrase === 'string' ? passphrase : '');
});

ipcMain.handle('vault:verify-biometrics', async () => {
  const vault = await getVault();
  return vault.verifyBiometrics();
});

// Touch ID after setup (Settings): on needs this computer's password once; off drops the biometric wrap.
ipcMain.handle('vault:enable-biometrics', async (_event, passphrase: string) => {
  const vault = await getVault();
  return vault.enableBiometrics(typeof passphrase === 'string' ? passphrase : '');
});

ipcMain.handle('vault:disable-biometrics', async () => {
  const vault = await getVault();
  return vault.disableBiometrics();
});

ipcMain.handle('vault:lock', async () => {
  const vault = await getVault();
  vault.lock();
});

ipcMain.handle('vault:end-session', async () => {
  const vault = await getVault();
  vault.endSession();
});

ipcMain.handle('vault:destroy', async () => {
  const vault = await getVault();
  vault.destroyVault();
});

// Pause apps (bridgeControl.ts): Settings and the dashboard's announcement read and change it.
registerBridgeControlIpc({ ipcMain, getMainWindow: () => mainWindow });
// Copy to phone (docs/copy-to-phone.md): a local listener while a copy screen is open.
registerWalletCopyIpc({ ipcMain, getMainWindow: () => mainWindow, log: message => console.log(message) });

// Touch ID from the tray (trayUnlock.ts), and the shortcut that opens the tray menu from any
// app (globalHotkey.ts, off by default). After ready: globalShortcut needs it.
app.whenReady().then(() => {
  configureTrayUnlock({ getMainWindow: () => mainWindow });
  const hotkey = createHotkeyController({
    platform: process.platform,
    globalShortcut,
    settingsFile: path.join(app.getPath('userData'), 'tray-settings.json'),
    onTrigger: () => {
      // tray.ts's popUpTrayMenu; the window when there's no tray menu to show.
      const popUp = (trayModule as { popUpTrayMenu?: () => void }).popUpTrayMenu;
      if (typeof popUp === 'function') popUp();
      else showMainWindow();
    },
  });
  hotkey.start();
  registerHotkeyIpc({ ipcMain, controller: hotkey, getMainWindow: () => mainWindow });
  // will-quit for a normal quit; before-quit too, since the cleanup there ends with app.exit (no will-quit).
  app.on('will-quit', () => hotkey.stop());
  app.on('before-quit', () => hotkey.stop());
}).catch((error) => console.error('[Startup] tray unlock / shortcut setup failed:', error));

ipcMain.handle('boot-config:get', async () => {
  const vault = await getVault();
  return vault.getBootConfigPublic();
});

ipcMain.handle('boot-config:set', async (_event, config: any) => {
  const vault = await getVault();
  vault.setBootConfigPublic(config);
});

ipcMain.handle('secrets:get-all', async () => {
  const vault = await getVault();
  if (!vault.isUnlocked()) {
    // Migration path: allow reading v1 store only when no vault yet
    if (vault.needsMigration()) {
      const store = await getSecretStore();
      return store.getAll();
    }
    return {};
  }
  return vault.getAll();
});

ipcMain.handle('secrets:set', async (_event, name: string, value: string) => {
  const vault = await getVault();
  if (!vault.hasVaultFile()) {
    throw new Error('VAULT_NEEDS_ENROLL');
  }
  if (!vault.isUnlocked()) {
    throw new Error('VAULT_LOCKED');
  }
  vault.setSecret(name, value);
});

ipcMain.handle('secrets:delete', async (_event, name: string) => {
  const vault = await getVault();
  if (!vault.isUnlocked()) {
    throw new Error('VAULT_LOCKED');
  }
  vault.deleteSecret(name);
});

// ===== Auto-Update IPC Handlers =====

ipcMain.handle('update:check', async () => {
  try {
    const { checkForUpdates } = getUpdaterModule();
    const result = await checkForUpdates();
    return { success: true, updateInfo: result?.updateInfo };
  } catch (error: any) {
    console.error('[IPC] update:check error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('update:download', async () => {
  try {
    const { downloadUpdate } = getUpdaterModule();
    await downloadUpdate();
    return { success: true };
  } catch (error: any) {
    console.error('[IPC] update:download error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('update:install', async () => {
  try {
    const { quitAndInstall } = getUpdaterModule();
    // The updater drops every before-quit listener, so tell the tray now that this close is a real quit.
    markQuitting();
    quitAndInstall();
    return { success: true };
  } catch (error: any) {
    console.error('[IPC] update:install error:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('update:get-state', async () => {
  try {
    const { getUpdateState } = getUpdaterModule();
    const state = getUpdateState();
    return { success: true, state };
  } catch (error: any) {
    console.error('[IPC] update:get-state error:', error);
    return { success: false, error: error.message };
  }
});

// ===== App Lifecycle =====

app.whenReady().then(async () => {
  // Unpackaged runs borrow Electron's own app bundle, so the Dock shows Electron's icon unless we
  // set ours. (Packaged builds take it from build/icon.icns; BrowserWindow's `icon` is ignored on macOS.)
  if (process.platform === 'darwin' && isDev) {
    try { app.dock?.setIcon(path.join(__dirname, '../build/icon-mac.png')); } catch (error) { console.warn('[icon] could not set the Dock icon:', error); }
  }
  // Disable SSL certificate validation for development
  if (isDev) {
    app.commandLine.appendSwitch('--ignore-certificate-errors');
    app.commandLine.appendSwitch('--ignore-ssl-errors');
    app.commandLine.appendSwitch('--disable-web-security');
  }

  try {
    await applyPersistedProxySettings();
  } catch (error) {
    console.error('[Startup] Failed to apply persisted proxy settings, continuing startup without them:', error);
  }

  // Wallet Toolbox builds its providers from @bsv/sdk's global-fetch client.
  // Node's fetch ignores the app's proxy, so route HTTP(S) through the session
  // after the persisted proxy has been applied and before Services are created.
  // Installing even in direct mode keeps the same transport if the user enables
  // the proxy later, without waiting for the wallet to rebuild its providers.
  installSessionFetch();

  // Must run before the window opens: the compositor resolves the icon when
  // the toplevel is mapped, so a late-installed desktop entry is not picked up
  // until the next launch.
  integrateAppImageDesktopEntry();

  // Before any page loads: WebRTC (direct payments) must not see raw local addresses.
  hideLocalAddressesFromWebRtc(session.defaultSession);
  limitMediaToCamera(session.defaultSession as unknown as Parameters<typeof limitMediaToCamera>[0]);

  buildApplicationMenu({ getMainWindow: () => mainWindow });
  // Requests by the tray icon while the app is in the background (approvalPanel.ts).
  const vaultForPanel = await getVault();
  await configureApprovalPanel({
    getMainWindow: () => mainWindow,
    getTrayBounds,
    isEnabled: () => getTraySettings().approvalPopup,
    showMainWindow: explicit => {
      showMainWindow();
      // macOS won't bring an app forward that isn't active: clicked in the popup, take the front;
      // otherwise ask for attention, as the request-focus path does.
      if (process.platform === 'darwin') {
        if (explicit) app.focus({ steal: true });
        else app.dock?.bounce('informational');
      }
    },
    onVisibilityChange: refreshTrayMenu,
    vault: {
      isLocked: () => vaultForPanel.hasVaultFile() && !vaultForPanel.isUnlocked(),
      canUnlockWithBiometrics: canUnlockFromTray,
      unlockInBackground,
    },
  });
  createWindow();
  createTray({
    getMainWindow: () => mainWindow,
    checkForUpdates: () => getUpdaterModule().checkForUpdates(),
    // "Restart to update" once an update has downloaded: read only once the updater has loaded,
    // and installed the way update:install does (the tray marks the quit as real first).
    getUpdateState: () => updaterModule?.getUpdateState?.(),
    installUpdate: () => getUpdaterModule().quitAndInstall(),
  });
  // Started by a Windows taskbar task (`--tray-action=…`): do what it asks, as a second launch does.
  handleLaunchArgs(process.argv);
  // macOS: an older BSV-Desktop.app beside this one (oldAppCopy.ts). Offered once the wallet has
  // opened in this copy (the page reports it unlocked to the tray), a few seconds later.
  const offerOldCopy = createOldCopyOffer({ getWindow: () => mainWindow });
  let oldCopyTimer: NodeJS.Timeout | null = null;
  ipcMain.on('tray:update', (event, next: unknown) => {
    if (process.platform !== 'darwin' || !mainWindow || event.sender !== mainWindow.webContents) return;
    if (ttnStudioOrigin) return;
    if ((next as { unlocked?: unknown } | null)?.unlocked !== true || oldCopyTimer) return;
    oldCopyTimer = setTimeout(() => {
      oldCopyTimer = null;
      void offerOldCopy().catch(error => console.warn('[old-copy] offer failed:', error));
    }, 3_000);
  });
  powerMonitor.on('resume', requestArcadeEvents);
  powerMonitor.on('unlock-screen', requestArcadeEvents);
  // "Lock when the computer sleeps or locks": the renderer decides (the setting lives there) and
  // locks the wallet the way the Lock command does. Waking or unlocking the screen tells the lock
  // screen the person is back, so it can open Touch ID / Windows Hello by itself.
  const sendPowerEvent = (channel: 'system-lock' | 'system-resume') => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel);
  };
  powerMonitor.on('suspend', () => sendPowerEvent('system-lock'));
  powerMonitor.on('lock-screen', () => sendPowerEvent('system-lock'));
  powerMonitor.on('resume', () => sendPowerEvent('system-resume'));
  powerMonitor.on('unlock-screen', () => sendPowerEvent('system-resume'));

  // The paired development wallets sign directly in their own renderer.
  // Leave the public BRC-100 bridge with the user's installed wallet.
  const localEpicWallet = !isPackaged && isDev && process.env.VITE_EPIC_LOCAL === '1';
  if (mainWindow && !localEpicWallet) {
    try {
      httpServerCleanup = await startHttpServer(mainWindow);
    } catch (error) {
      // The wallet bridge failing is serious but not a reason to vanish without
      // a word, which is what a port conflict used to do. Explain it and keep
      // the app open so the user can read the message and act on it.
      console.error('[Startup] Failed to start the local wallet bridge:', error);

      const detail = error instanceof PortInUseError
        ? error.message
        : `The local wallet bridge didn't start. Restart BSV Browser to try again.\n\n${(error as Error)?.message ?? String(error)}`;

      dialog.showMessageBox(mainWindow, {
        type: 'error',
        title: 'Apps can\'t connect',
        message: 'Apps can\'t connect to your wallet',
        detail,
        buttons: ['Close']
      }).catch((dialogError) => {
        console.error('[Startup] Failed to show bridge error dialog:', dialogError);
      });
    }

    // Initialize auto-updater regardless: updates must keep working even when
    // the bridge does not, since an update may be what fixes the bridge.
    const { initAutoUpdater } = getUpdaterModule();
    initAutoUpdater(mainWindow);
  }

  app.on('activate', () => {
    // The Dock icon (or Finder) reopens the window that's waiting in the tray.
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      showMainWindow();
    }
  });
});

app.on('window-all-closed', async () => {
  await cleanupBeforeExit();

  app.quit();
});

app.on('before-quit', async (event) => {
  // Prevent default quit to perform async cleanup
  if (storageManager || httpServerCleanup) {
    event.preventDefault();

    await cleanupBeforeExit();

    // Now actually quit
    app.exit(0);
  }
});

} // Normal wallet startup.
