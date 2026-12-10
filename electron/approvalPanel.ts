/**
 * The approval popup: a small window by the tray icon that shows an app's request while BSV
 * Browser is in the background, so it can be answered without the app's window coming forward.
 *
 * The page draws it. The wallet and its request queue stay in the main window's page, which opens
 * the popup with `window.open('about:blank', PANEL_FRAME_NAME)` and renders the same prompt into it
 * (a React portal; src/lib/components/permissions/approvalSurface.ts). Nothing else is loaded there,
 * and the popup can't navigate. This module makes that window a popup: no frame, no taskbar entry,
 * above other windows (on macOS a non-activating panel, also over full-screen apps), shown without
 * taking focus, placed by approvalPanelPosition.ts and sized to its content.
 *
 * - The page asks `approvals:route` before it brings the window forward for a request
 *   (approvalRoute.ts decides: the setting, the window in front or not, Wayland).
 * - Clicking elsewhere after using it hides it; the request stays waiting (the tray's badge, and
 *   "Review request" in its menu, which shows it again). Never clicked: it hides after
 *   NEVER_CLICKED_HIDE_MS. Opening the tray menu hides it too.
 * - The app's window coming to the front moves the request back into its bottom sheet
 *   (`approvals:use-sheet`), so a request never shows in two places.
 * - While the wallet is locked, an app's request waits (holdLockedRequest) and the popup offers
 *   Touch ID; without Touch ID the lock screen opens. Unlocked in time, the request goes through.
 *
 * Every IPC message is only taken from the main window's page.
 */
import type { BrowserWindow, BrowserWindowConstructorOptions, HandlerDetails, Rectangle, WebContents } from 'electron';

import { panelBounds, type Rect } from './approvalPanelPosition.js';
import { isWaylandSession, routeApproval, type ApprovalKind, type ApprovalRoute } from './approvalRoute.js';

export const PANEL_FRAME_NAME = 'bsv-approval-panel';
export const PANEL_WIDTH = 380;
/** shown but never clicked: hide after this long (the request stays waiting) */
export const NEVER_CLICKED_HIDE_MS = 2 * 60_000;
/** how long a request from an app waits for the wallet to be unlocked */
export const LOCKED_HOLD_MS = 2 * 60_000;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 900;

/** how long the popup takes to fade in and out (the card's own settle runs in the page) */
export const FADE_IN_MS = 180;
export const FADE_OUT_MS = 140;

export const CHANNELS = {
  route: 'approvals:route',
  close: 'approvals:panel-close',
  size: 'approvals:panel-size',
  hide: 'approvals:panel-hide',
  openApp: 'approvals:open-app',
  unlock: 'approvals:unlock',
  bridgeReady: 'approvals:bridge-ready',
  /** main → page: show the request in the app's window instead */
  useSheet: 'approvals:use-sheet',
  /** main → page: a request waits for the wallet to be unlocked ({ site, biometrics } or null) */
  locked: 'approvals:locked',
} as const;

export interface ApprovalPanelDeps {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  getMainWindow: () => BrowserWindow | null;
  /** the tray icon's bounds, or null without a tray */
  getTrayBounds: () => Rectangle | null;
  /** the display for a point, and the pointer (no tray icon: the display under the pointer) */
  displayNearest: (point: { x: number; y: number }) => { bounds: Rect; workArea: Rect };
  cursor: () => { x: number; y: number };
  /** Settings → "Show requests by the menu bar / tray icon" */
  isEnabled: () => boolean;
  /**
   * Brings the app's window forward. `explicit`: the person asked for it in the popup (the app comes
   * to the front); otherwise it asks for attention (the Dock icon bounces), as for any request.
   */
  showMainWindow: (explicit: boolean) => void;
  /** the popup was hidden or shown: the tray menu adds or drops "Review request" */
  onVisibilityChange?: () => void;
  vault: {
    /** false when there is no vault (nothing to wait for) or it is open */
    isLocked: () => boolean;
    canUnlockWithBiometrics: () => Promise<boolean>;
    /** Touch ID, then the page opens the wallet without the window coming forward */
    unlockInBackground: () => Promise<boolean>;
  };
  /**
   * Fades the popup's window to `to` (0..1) over `ms`, resolving when done; absent (tests), it
   * jumps there. Interrupted by the next call for the same window.
   */
  fadeWindow?: (win: BrowserWindow, to: number, ms: number) => Promise<void>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

/** The popup window's options, per platform. */
export function panelWindowOptions (platform: NodeJS.Platform, background: string): BrowserWindowConstructorOptions {
  const common: BrowserWindowConstructorOptions = {
    width: PANEL_WIDTH,
    height: 240,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hiddenInMissionControl: true,
    backgroundColor: background,
    title: 'BSV Browser',
  };
  // macOS: an NSPanel, which floats over full-screen apps and doesn't activate the app when shown.
  if (platform === 'darwin') return { ...common, type: 'panel' };
  // Linux (X11): a utility window, kept out of the taskbar and switcher.
  if (platform === 'linux') return { ...common, type: 'utility' };
  return common;
}

const HEX_COLOUR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

export function createApprovalPanel (deps: ApprovalPanelDeps) {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => clearTimeout(timer as NodeJS.Timeout));
  const wayland = isWaylandSession(deps.platform, deps.env);

  let panel: BrowserWindow | null = null;
  /** the popup had focus since it was last shown: a click elsewhere then hides it */
  let used = false;
  /** hidden by a click elsewhere, the timeout or the tray menu: wait for "Review request" */
  let hiddenByUser = false;
  let contentHeight = 240;
  let background = '#1c1c1e';
  let idleTimer: unknown = null;
  /** when the page last said its app bridge is listening (after the wallet opened) */
  let bridgeReadyAt = 0;
  let lockedWaiters = 0;

  const mainContents = (): WebContents | null => {
    const win = deps.getMainWindow();
    return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null;
  };
  /** IPC is only taken from the main window's page */
  const trusted = (sender: WebContents | null | undefined): boolean => !!sender && sender === mainContents();
  const send = (channel: string, payload?: unknown) => { mainContents()?.send(channel, payload); };
  const alive = (): BrowserWindow | null => (panel && !panel.isDestroyed() ? panel : null);
  const fade = (win: BrowserWindow, to: number, ms: number): Promise<void> => {
    if (deps.fadeWindow) return deps.fadeWindow(win, to, ms);
    (win as { setOpacity?: (value: number) => void }).setOpacity?.(to);
    return Promise.resolve();
  };

  function route (kind: ApprovalKind): ApprovalRoute {
    const win = deps.getMainWindow();
    const exists = !!win && !win.isDestroyed();
    return routeApproval({
      enabled: deps.isEnabled(),
      wayland,
      kind,
      window: {
        exists,
        visible: exists && win!.isVisible(),
        focused: exists && win!.isFocused(),
        minimized: exists && win!.isMinimized(),
      },
    });
  }

  function clearIdle () {
    if (idleTimer !== null) clearTimer(idleTimer);
    idleTimer = null;
  }

  function place () {
    const win = alive();
    if (!win) return;
    const trayBounds = deps.getTrayBounds();
    const anchor = trayBounds && trayBounds.width > 0 ? { x: trayBounds.x + trayBounds.width / 2, y: trayBounds.y + trayBounds.height / 2 } : deps.cursor();
    const bounds = panelBounds({
      platform: deps.platform,
      size: { width: PANEL_WIDTH, height: contentHeight },
      tray: trayBounds,
      display: deps.displayNearest(anchor),
    });
    win.setBounds(bounds);
  }

  function show () {
    const win = alive();
    if (!win) return;
    place();
    hiddenByUser = false;
    hiddenFlag.current = false;
    used = false;
    // Without taking focus: the app the person is in stays active, and the app's window stays put.
    // It fades in; the card inside settles into place (ApprovalPanel.tsx).
    const wasVisible = win.isVisible();
    if (!wasVisible) (win as { setOpacity?: (value: number) => void }).setOpacity?.(0);
    win.showInactive();
    if (!wasVisible) void fade(win, 1, FADE_IN_MS);
    clearIdle();
    idleTimer = setTimer(() => { idleTimer = null; if (!used) hide(true); }, NEVER_CLICKED_HIDE_MS);
    deps.onVisibilityChange?.();
  }

  function hide (byUser: boolean) {
    const win = alive();
    clearIdle();
    if (!win) return;
    hiddenByUser = byUser;
    if (win.isVisible()) {
      // Fades out, then hides (unless it was shown again meanwhile).
      void fade(win, 0, FADE_OUT_MS).then(() => {
        if (!win.isDestroyed() && hiddenFlag.current) win.hide();
      });
    }
    hiddenFlag.current = true;
    deps.onVisibilityChange?.();
  }
  /** set by hide, cleared by show: a fade-out that finishes after a new show doesn't hide it */
  const hiddenFlag = { current: false };

  /** a popup is open (shown or hidden) with a request in it */
  function canReopen (): boolean {
    return !!alive();
  }

  return {
    route,

    /** main window's `setWindowOpenHandler`: allow only our popup, as a blank page. */
    windowOpenOverride (details: Pick<HandlerDetails, 'url' | 'frameName'>): BrowserWindowConstructorOptions | null {
      if (details.frameName !== PANEL_FRAME_NAME || details.url !== 'about:blank') return null;
      if (alive()) return null;
      return panelWindowOptions(deps.platform, background);
    },

    /** main window's `did-create-window` for our popup */
    attach (win: BrowserWindow) {
      panel = win;
      used = false;
      hiddenByUser = false;
      if (deps.platform === 'darwin') {
        // Above other apps' windows and menus, on every Space including full-screen ones. Not
        // changing the process type, which would hide the Dock icon for a moment.
        win.setAlwaysOnTop(true, 'pop-up-menu');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      } else {
        win.setAlwaysOnTop(true, 'pop-up-menu');
      }
      // A blank page drawn by the main window's page: it never goes anywhere.
      win.webContents.on('will-navigate', event => event.preventDefault());
      win.webContents.on('will-redirect', event => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.on('focus', () => { used = true; clearIdle(); });
      win.on('blur', () => { if (used) hide(true); });
      win.on('closed', () => {
        if (panel === win) panel = null;
        clearIdle();
        // Timers in the hidden main window can sleep again.
        mainContents()?.setBackgroundThrottling(true);
        deps.onVisibilityChange?.();
      });
      // While the popup is open the hidden main window draws it: keep its timers running (the
      // approve button's short hold-back, transitions).
      mainContents()?.setBackgroundThrottling(false);
    },

    /** IPC from the page; each returns false when ignored */
    onSize (sender: WebContents | null, value: unknown): boolean {
      if (!trusted(sender) || !alive() || !value || typeof value !== 'object') return false;
      const { height, background: colour } = value as { height?: unknown; background?: unknown };
      if (typeof height !== 'number' || !Number.isFinite(height)) return false;
      contentHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(height)));
      if (typeof colour === 'string' && HEX_COLOUR.test(colour) && colour !== background) {
        background = colour;
        alive()!.setBackgroundColor(colour);
      }
      if (alive()!.isVisible()) place();
      else if (!hiddenByUser) show();
      return true;
    },
    /** Escape on the unlock card: put away like a click elsewhere ("Review request" brings it back). */
    onHide (sender: WebContents | null): boolean {
      if (!trusted(sender)) return false;
      hide(true);
      return true;
    },
    onOpenApp (sender: WebContents | null): boolean {
      if (!trusted(sender)) return false;
      hide(false);
      deps.showMainWindow(true);
      return true;
    },
    async onUnlock (sender: WebContents | null): Promise<boolean> {
      if (!trusted(sender)) return false;
      if (await deps.vault.canUnlockWithBiometrics() && await deps.vault.unlockInBackground()) return true;
      // No Touch ID, cancelled or failed: the lock screen, as before.
      hide(false);
      deps.showMainWindow(true);
      return false;
    },
    onBridgeReady (sender: WebContents | null): boolean {
      if (!trusted(sender)) return false;
      bridgeReadyAt = now();
      return true;
    },

    /** The app's window came to the front: its bottom sheet takes the request back. */
    onMainWindowFocus () {
      if (!alive()) return;
      hide(false);
      send(CHANNELS.useSheet);
    },

    /** The main window's page reloaded or crashed: the popup it drew has nothing behind it any more. */
    /** Nothing left to show: fade out, then close the window. */
    onClose (sender: WebContents | null): boolean {
      if (!trusted(sender)) return false;
      const win = alive();
      clearIdle();
      if (!win) return true;
      const close = () => { if (!win.isDestroyed()) win.destroy(); };
      if (win.isVisible()) void fade(win, 0, FADE_OUT_MS).then(close);
      else close();
      return true;
    },

    onMainPageGone () {
      const win = alive();
      clearIdle();
      if (win) win.destroy();
    },

    /** The tray menu opened: the popup goes away (it comes back from "Review request"). */
    onTrayMenuOpen () {
      if (alive()?.isVisible()) hide(true);
    },

    /** "Review request" in the tray menu (and a click on the icon on Windows) */
    canReopen,
    reopen (): boolean {
      if (!canReopen()) return false;
      show();
      return true;
    },

    /**
     * An app's request while the wallet is locked: wait for it to be unlocked, up to LOCKED_HOLD_MS.
     * In the background the popup offers Touch ID (or the lock screen opens without it); with the
     * window in front, its lock screen is already there. True when the wallet is open and listening
     * again; false to refuse the request (always, with the setting off).
     */
    async holdLockedRequest (site: string): Promise<boolean> {
      // Setting off: refused at once, exactly as before.
      if (!deps.vault.isLocked() || !deps.isEnabled()) return false;
      const since = now();
      lockedWaiters++;
      try {
        if (lockedWaiters === 1) {
          // In the background: Touch ID in the popup, else the lock screen. With the window in
          // front, its lock screen is already showing: just wait for it.
          if (route('permission') === 'panel') {
            if (await deps.vault.canUnlockWithBiometrics()) send(CHANNELS.locked, { site: site.slice(0, 200) });
            else deps.showMainWindow(false);
          }
        }
        const deadline = since + LOCKED_HOLD_MS;
        while (now() < deadline) {
          if (!deps.vault.isLocked() && bridgeReadyAt > since) return true;
          await new Promise(resolve => setTimer(() => resolve(undefined), 250));
        }
        return false;
      } finally {
        lockedWaiters--;
        if (lockedWaiters === 0) send(CHANNELS.locked, null);
      }
    },

    /** for tests */
    _state: () => ({ panel: alive(), used, hiddenByUser, contentHeight, bridgeReadyAt, lockedWaiters }),
  };
}

export type ApprovalPanel = ReturnType<typeof createApprovalPanel>;

let current: ApprovalPanel | null = null;

/** The popup main.ts set up (null before, or in tests). */
export function approvalPanel (): ApprovalPanel | null { return current; }

/** Wires the popup to Electron: IPC handlers and the screen. main.ts calls it once at startup. */
export async function configureApprovalPanel (deps: Omit<ApprovalPanelDeps, 'displayNearest' | 'cursor' | 'platform' | 'env'>): Promise<ApprovalPanel> {
  const { ipcMain, screen } = await import('electron');
  const { systemPreferences } = await import('electron');
  const panel = createApprovalPanel({
    ...deps,
    fadeWindow: (win, to, ms) => fadeWindowOpacity(win, to, reducedMotion(systemPreferences) ? Math.min(ms, 100) : ms),
    platform: process.platform,
    env: process.env,
    displayNearest: point => screen.getDisplayNearestPoint(point),
    cursor: () => screen.getCursorScreenPoint(),
  });
  current = panel;
  ipcMain.handle(CHANNELS.route, (event, kind: unknown) => {
    if (event.sender !== deps.getMainWindow()?.webContents) return 'sheet';
    return panel.route(kind === 'typing' ? 'typing' : 'permission');
  });
  ipcMain.on(CHANNELS.size, (event, value) => { panel.onSize(event.sender, value); });
  ipcMain.on(CHANNELS.hide, event => { panel.onHide(event.sender); });
  ipcMain.on(CHANNELS.close, event => { panel.onClose(event.sender); });
  ipcMain.on(CHANNELS.openApp, event => { panel.onOpenApp(event.sender); });
  ipcMain.on(CHANNELS.bridgeReady, event => { panel.onBridgeReady(event.sender); });
  ipcMain.handle(CHANNELS.unlock, event => panel.onUnlock(event.sender));
  return panel;
}

function reducedMotion (prefs: { getAnimationSettings?: () => { prefersReducedMotion: boolean } }): boolean {
  try { return !!prefs.getAnimationSettings?.().prefersReducedMotion; } catch { return false; }
}

const fades = new WeakMap<BrowserWindow, NodeJS.Timeout>();
/** Window opacity from where it is to `to`, eased out, about 60 steps a second. macOS and Windows; elsewhere it jumps. */
export function fadeWindowOpacity (win: BrowserWindow, to: number, ms: number): Promise<void> {
  return new Promise(resolve => {
    const running = fades.get(win);
    if (running) clearInterval(running);
    if (win.isDestroyed()) { resolve(); return; }
    const from = win.getOpacity();
    const start = Date.now();
    if (ms <= 0 || Math.abs(to - from) < 0.01) { win.setOpacity(to); resolve(); return; }
    const timer = setInterval(() => {
      if (win.isDestroyed()) { clearInterval(timer); fades.delete(win); resolve(); return; }
      const t = Math.min(1, (Date.now() - start) / ms);
      const eased = 1 - Math.pow(1 - t, 3);
      win.setOpacity(from + (to - from) * eased);
      if (t >= 1) { clearInterval(timer); fades.delete(win); resolve(); }
    }, 16);
    fades.set(win, timer);
  });
}
