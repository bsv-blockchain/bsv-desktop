/**
 * The tray: the icon in the macOS menu bar, the Windows notification area and the Linux tray, with a
 * native menu of the things people do without opening the window: see the balance, pay someone,
 * get paid, answer what's waiting, lock. Closing the window keeps the app running here, so BSV apps
 * in the browser can still reach the wallet; Quit is in this menu (and Cmd+Q / the app menu).
 *
 * The wallet's state (balance, name, what's waiting, people to pay) comes from the page
 * (`tray:update`, sent by TraySync while the wallet is open); while it's locked the menu only offers
 * to open it. The page navigates on `tray:navigate`.
 *
 * Also here: start with the computer (login item; a .desktop autostart entry on Linux) and, on
 * macOS, whether the Dock icon stays while only the tray is running.
 */
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, nativeTheme, Notification, systemPreferences, Tray } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import { DISPLAY_NAME } from './appMenu.js';

// An ES module: no __dirname of its own.
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export interface TrayWalletState {
  unlocked: boolean;
  walletName?: string;
  /** 'main', 'test', … */
  network?: string;
  /** the balance as the app shows it, and its counterpart (money or sats) */
  balance?: string;
  balanceOther?: string;
  /** "Hide balance" is on */
  hidden?: boolean;
  /** payment requests waiting for an answer */
  requests?: number;
  /** app approvals (permissions, spending) waiting */
  approvals?: number;
  /** favourites and people paid lately, to pay in one click */
  people?: { name: string; recipient: string }[];
  identityKey?: string;
}

export interface TraySettings {
  openAtLogin: boolean;
  /** macOS: keep the Dock icon while only the tray is running */
  keepInDock: boolean;
  platform: NodeJS.Platform;
}

interface StoredSettings { keepInDock?: boolean; closeNoticeShown?: boolean }

const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';
const NETWORK_NAMES: Record<string, string> = { test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' };
/** launched by the login item: start in the tray, without the window */
export const HIDDEN_ARG = '--hidden';

let tray: Tray | null = null;
/**
 * The menu's words in the app's language, sent by the page (TrayLabels.tsx, `tray:labels`) as
 * soon as it starts and whenever the language changes; English until then.
 */
let labels: Record<string, string> = {};
function L(key: string, english: string, values: Record<string, string | number> = {}): string {
  const text = typeof labels[key] === 'string' && labels[key] ? labels[key] : english;
  return text.replace(/\{\{(\w+)\}\}/g, (match, name) => name in values ? String(values[name]) : match);
}
let state: TrayWalletState = { unlocked: false };
let getWindow: () => BrowserWindow | null = () => null;
let quitting = false;
let settingsFile = '';
let stored: StoredSettings = {};

function readStored(): StoredSettings {
  try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as StoredSettings; } catch { return {}; }
}
function writeStored(next: StoredSettings): void {
  stored = { ...stored, ...next };
  try { fs.writeFileSync(settingsFile, JSON.stringify(stored)); } catch (error) { console.warn('[tray] could not save settings:', error); }
}

/** Where the tray icons live: next to the compiled main in a package, the repo's build/ in dev. */
function iconDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'tray') : path.join(moduleDir, '../build/tray');
}

/**
 * The tray icon in one of its looks: the mark (with a badge when something waits), a frame of the
 * turning mark while the wallet works, or the green check when it's done. Images are loaded once.
 */
type Look = { kind: 'idle'; badge: boolean } | { kind: 'spin'; frame: number } | { kind: 'done' };
const imageCache = new Map<string, Electron.NativeImage>();
function trayImage(look: Look | boolean): Electron.NativeImage {
  const view: Look = typeof look === 'boolean' ? { kind: 'idle', badge: look } : look;
  const key = JSON.stringify(view);
  const cached = imageCache.get(key);
  if (cached) return cached;
  const dir = iconDir();
  let image: Electron.NativeImage;
  if (isMac) {
    // Templates: macOS draws them black or white to suit the menu bar; the check keeps its green.
    // The @2x file is picked up automatically.
    const file = view.kind === 'spin' ? `traySpin${view.frame}Template.png` : view.kind === 'done' ? 'trayDone.png' : view.badge ? 'trayBadgeTemplate.png' : 'trayTemplate.png';
    image = nativeImage.createFromPath(path.join(dir, file));
    image.setTemplateImage(view.kind !== 'done');
  } else {
    const size = process.platform === 'win32' ? 16 : 24;
    const stem = view.kind === 'spin' ? `tray-spin${view.frame}` : view.kind === 'done' ? 'tray-done' : view.badge ? 'tray-badge' : 'tray';
    image = nativeImage.createFromPath(path.join(dir, `${stem}-${size}.png`));
    // Windows at 200% scaling picks the larger one.
    const large = path.join(dir, `${stem}-${size * 2}.png`);
    if (fs.existsSync(large)) image.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(large) });
  }
  imageCache.set(key, image);
  return image;
}

// ── Working: the icon turns, then shows a check ─────────────────────────────

/** frames in one 45° turn of the octagon (it looks the same every 45°, so they loop seamlessly) */
const SPIN_FRAMES = 8;
const SPIN_FRAME_MS = 80;
/** quick refreshes don't make the icon flicker: it only turns for work that takes longer */
const SPIN_AFTER_MS = 400;
const DONE_MS = 1500;

let busy = false;
let mode: 'idle' | 'pending' | 'spinning' | 'done' = 'idle';
let spinTimer: NodeJS.Timeout | null = null;
let modeTimer: NodeJS.Timeout | null = null;
let frame = 0;

function reducedMotion(): boolean {
  try { return (systemPreferences as any).getAnimationSettings?.().prefersReducedMotion === true; } catch { return false; }
}

function showIdle(): void {
  if (tray && !tray.isDestroyed()) tray.setImage(trayImage(waiting() > 0));
}

function clearTimers(): void {
  if (spinTimer) { clearInterval(spinTimer); spinTimer = null; }
  if (modeTimer) { clearTimeout(modeTimer); modeTimer = null; }
}

/** The page says the wallet started or stopped working (opening, fetching transactions). */
export function setTrayBusy(next: boolean): void {
  if (next === busy) return;
  busy = next;
  if (!tray || tray.isDestroyed()) return;
  if (busy) {
    if (mode === 'spinning' || mode === 'pending') return;
    clearTimers();
    mode = 'pending';
    modeTimer = setTimeout(() => {
      modeTimer = null;
      if (!tray || tray.isDestroyed()) return;
      mode = 'spinning';
      // With reduced motion the mark holds still; the check still says when it's done.
      if (reducedMotion()) return;
      tray.setImage(trayImage({ kind: 'spin', frame }));
      spinTimer = setInterval(() => {
        frame = (frame + 1) % SPIN_FRAMES;
        tray?.setImage(trayImage({ kind: 'spin', frame }));
      }, SPIN_FRAME_MS);
    }, SPIN_AFTER_MS);
    return;
  }
  // Finished: a check only if the turning was shown; then back to the usual mark.
  const shown = mode === 'spinning';
  clearTimers();
  frame = 0;
  if (!shown) { mode = 'idle'; showIdle(); return; }
  mode = 'done';
  tray.setImage(trayImage({ kind: 'done' }));
  modeTimer = setTimeout(() => {
    modeTimer = null;
    // Started again meanwhile: let that run instead.
    if (busy) { mode = 'idle'; busy = false; setTrayBusy(true); return; }
    mode = 'idle';
    showIdle();
  }, DONE_MS);
}

// ── Showing and hiding the window ───────────────────────────────────────────

export function showMainWindow(): BrowserWindow | null {
  const win = getWindow();
  if (!win) return null;
  if (isMac && !app.dock?.isVisible()) void app.dock?.show();
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  return win;
}

function hideToTray(win: BrowserWindow): void {
  win.hide();
  if (isMac && !stored.keepInDock) app.dock?.hide();
  if (!stored.closeNoticeShown && Notification.isSupported()) {
    const body = isMac ? L('tray_running_body_mac', 'It keeps answering apps in your browser. Open it or quit from its icon in the menu bar.')
      : process.platform === 'win32' ? L('tray_running_body_win', 'It keeps answering apps in your browser. Open it or quit from its icon in the notification area.')
      : L('tray_running_body_linux', 'It keeps answering apps in your browser. Open it or quit from its icon in the system tray.');
    new Notification({ title: L('tray_running_title', `${DISPLAY_NAME} is still running`), body, silent: true }).show();
    writeStored({ closeNoticeShown: true });
  }
}

/** Close hides the window instead of quitting; a real quit (Cmd+Q, Quit, an update) still quits. */
export function keepRunningOnClose(win: BrowserWindow): void {
  win.on('close', event => {
    if (quitting || !tray) return;
    event.preventDefault();
    hideToTray(win);
  });
}

// ── Start with the computer ─────────────────────────────────────────────────

function linuxAutostartFile(): string {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'bsv-browser.desktop');
}

function getOpenAtLogin(): boolean {
  if (isLinux) return fs.existsSync(linuxAutostartFile());
  try { return app.getLoginItemSettings({ args: [HIDDEN_ARG] }).openAtLogin; } catch { return false; }
}

function setOpenAtLogin(enabled: boolean): void {
  if (isLinux) {
    const file = linuxAutostartFile();
    if (!enabled) { try { fs.unlinkSync(file); } catch { /* already gone */ } return; }
    // An AppImage runs from a temporary mount; start the AppImage file itself.
    const exec = process.env.APPIMAGE || process.execPath;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, ['[Desktop Entry]', 'Type=Application', `Name=${DISPLAY_NAME}`, `Exec="${exec}" ${HIDDEN_ARG}`, 'X-GNOME-Autostart-enabled=true', 'Terminal=false', ''].join('\n'));
    return;
  }
  app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_ARG] });
}

/** Opened by the login item: stay in the tray rather than putting the window in front. */
export function launchedHidden(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true;
  if (!isMac) return false;
  try { return app.getLoginItemSettings().wasOpenedAtLogin === true; } catch { return false; }
}

export function getTraySettings(): TraySettings {
  return { openAtLogin: getOpenAtLogin(), keepInDock: !!stored.keepInDock, platform: process.platform };
}

function setTraySettings(next: Partial<Pick<TraySettings, 'openAtLogin' | 'keepInDock'>>): TraySettings {
  if (typeof next.openAtLogin === 'boolean') setOpenAtLogin(next.openAtLogin);
  if (typeof next.keepInDock === 'boolean') {
    writeStored({ keepInDock: next.keepInDock });
    // Applies now if only the tray is showing.
    const win = getWindow();
    if (isMac && !(win?.isVisible())) { if (next.keepInDock) void app.dock?.show(); else app.dock?.hide(); }
  }
  rebuild();
  return getTraySettings();
}

// ── The menu ────────────────────────────────────────────────────────────────

function navigate(route: string): void {
  const win = showMainWindow();
  // The page only follows routes inside the wallet; while locked, the window opens on the lock screen.
  if (win && state.unlocked) win.webContents.send('tray:navigate', route);
}

function waiting(): number {
  return (state.requests || 0) + (state.approvals || 0);
}

/**
 * A menu icon: one of the app's own icons. On macOS a template, so it follows the menu's look; on
 * Windows and Linux, black or white to suit the system's light or dark menus.
 */
function menuIcon(name: string): Electron.NativeImage | undefined {
  const white = !isMac && nativeTheme.shouldUseDarkColors;
  const key = `menu:${name}:${white ? 'white' : 'black'}`;
  let image = imageCache.get(key);
  if (!image) {
    image = nativeImage.createFromPath(path.join(iconDir(), white ? `menu-${name}-white.png` : `menu-${name}Template.png`));
    if (image.isEmpty()) return undefined;
    if (isMac) image.setTemplateImage(true);
    imageCache.set(key, image);
  }
  return image;
}

/** The app's in-window shortcut, shown on the right as CleanShot does (the menu doesn't register it). */
const shortcut = (accelerator: string) => ({ accelerator, registerAccelerator: false });

let checkForUpdates: (() => Promise<{ updateInfo?: { version?: string } } | undefined>) | undefined;

async function checkUpdatesFromTray(): Promise<void> {
  const notify = (title: string, body: string) => { if (Notification.isSupported()) new Notification({ title, body, silent: true }).show(); };
  if (!checkForUpdates) return;
  try {
    const result = await checkForUpdates();
    const version = result?.updateInfo?.version;
    if (version && version !== app.getVersion()) {
      notify(L('tray_update_available_title', `${DISPLAY_NAME} {{version}} is available`, { version }), L('tray_update_available_body', 'Open Settings to install it.'));
      navigate('/dashboard/settings');
    } else {
      notify(L('tray_up_to_date_title', `${DISPLAY_NAME} is up to date`), L('tray_up_to_date_body', 'You have the latest version ({{version}}).', { version: app.getVersion() }));
    }
  } catch {
    notify(L('tray_update_failed_title', 'Couldn’t check for updates'), L('tray_update_failed_body', 'Check your connection and try again.'));
  }
}

/**
 * Laid out like CleanShot's: the wallet at the top, then what you do (with icons and the app's
 * shortcuts), then the app itself (About, updates, how it starts, Settings) without icons, and Quit.
 */
function buildMenu(): Menu {
  const items: Electron.MenuItemConstructorOptions[] = [];
  const sep: Electron.MenuItemConstructorOptions = { type: 'separator' };
  if (!state.unlocked) {
    items.push(
      { label: L('tray_wallet_locked', 'Wallet locked'), sublabel: isMac ? L('tray_unlock_hint', 'Unlock to see your balance and pay') : undefined, icon: menuIcon('lock'), enabled: false },
      sep,
      { label: L('tray_unlock', `Unlock ${DISPLAY_NAME}…`), icon: menuIcon('open'), click: () => showMainWindow() },
    );
  } else {
    const network = state.network && state.network !== 'main' ? ` · ${NETWORK_NAMES[state.network] || state.network}` : '';
    const detail = [state.hidden ? '' : state.balanceOther, `${state.walletName || L('tray_my_wallet', 'My wallet')}${network}`].filter(Boolean).join(' · ');
    const balance = state.hidden ? L('tray_balance_hidden', 'Balance hidden') : (state.balance || '…');
    // The wallet: its balance, and under it the money value and which wallet (one line where menus have no sublabels).
    items.push(
      isMac ? { label: balance, sublabel: detail, icon: menuIcon('wallet'), click: () => showMainWindow() }
        : { label: `${balance}  ·  ${detail}`, click: () => showMainWindow() },
      sep,
      { label: L('tray_pay', 'Pay…'), icon: menuIcon('pay'), ...shortcut('CmdOrCtrl+N'), click: () => navigate('/dashboard/payments?tab=send') },
    );
    const people = (state.people || []).slice(0, 5);
    if (people.length) items.push({ label: L('tray_pay_again', 'Pay again'), icon: menuIcon('people'), submenu: people.map(person => ({ label: person.name, click: () => navigate(`/dashboard/payments?tab=send&to=${encodeURIComponent(person.recipient)}`) })) });
    items.push({ label: L('tray_get_paid', 'Get paid…'), icon: menuIcon('get-paid'), ...shortcut('CmdOrCtrl+Shift+N'), click: () => navigate('/dashboard/payments?tab=receive') });
    if (state.requests || state.approvals) {
      items.push(sep);
      if (state.requests) items.push({ label: L('tray_requests', 'Payment requests ({{count}})', { count: state.requests }), icon: menuIcon('requests'), click: () => navigate('/dashboard/payments?tab=receive') });
      if (state.approvals) items.push({ label: L('tray_approvals', 'Waiting for your approval ({{count}})', { count: state.approvals }), icon: menuIcon('approvals'), click: () => showMainWindow() });
    }
    items.push(
      sep,
      { label: L('tray_activity', 'Activity'), icon: menuIcon('activity'), ...shortcut('CmdOrCtrl+4'), click: () => navigate('/dashboard/activity') },
      ...(state.identityKey ? [{ label: L('tray_copy_key', 'Copy identity key'), icon: menuIcon('copy'), click: () => clipboard.writeText(state.identityKey!) }] : []),
      { label: L('tray_lock', 'Lock wallet'), icon: menuIcon('lock'), ...shortcut('CmdOrCtrl+L'), click: () => getWindow()?.webContents.send('app-command', { command: 'lock' }) },
      sep,
      { label: L('tray_open', `Open ${DISPLAY_NAME}`), icon: menuIcon('open'), click: () => showMainWindow() },
    );
  }
  const settings = getTraySettings();
  items.push(
    sep,
    { label: L('tray_about', `About ${DISPLAY_NAME}…`), click: () => { showMainWindow(); app.showAboutPanel(); } },
    ...(checkForUpdates ? [{ label: L('tray_updates', 'Check for updates…'), click: () => { void checkUpdatesFromTray(); } }] : []),
    sep,
    { label: L('tray_start_with_computer', 'Start with your computer'), type: 'checkbox', checked: settings.openAtLogin, click: item => setTraySettings({ openAtLogin: item.checked }) },
    ...(isMac ? [{ label: L('tray_keep_in_dock', 'Keep in Dock when closed'), type: 'checkbox' as const, checked: settings.keepInDock, click: (item: Electron.MenuItem) => setTraySettings({ keepInDock: item.checked }) }] : []),
    ...(state.unlocked ? [sep, { label: L('tray_settings', 'Settings…'), ...shortcut('CmdOrCtrl+,'), click: () => navigate('/dashboard/settings') }] : []),
    sep,
    { label: isMac ? L('tray_quit', 'Quit') : L('tray_quit_named', `Quit ${DISPLAY_NAME}`), ...shortcut('CmdOrCtrl+Q'), click: () => { quitting = true; app.quit(); } },
  );
  return Menu.buildFromTemplate(items);
}

let rebuildTimer: NodeJS.Timeout | null = null;
function rebuild(): void {
  if (rebuildTimer) return;
  // Updates come in bursts (balance and activity together): one rebuild per burst.
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null;
    if (!tray || tray.isDestroyed()) return;
    tray.setContextMenu(buildMenu());
    // While working or showing the check, the animation owns the icon.
    if (mode === 'idle' || mode === 'pending') tray.setImage(trayImage(waiting() > 0));
    // What's waiting, said plainly (the badge alone can't tell requests from approvals).
    const waitingText = [
      state.requests ? L('tray_tip_requests', 'Payment requests: {{count}}', { count: state.requests }) : '',
      state.approvals ? L('tray_tip_approvals', 'Approvals waiting: {{count}}', { count: state.approvals }) : '',
    ].filter(Boolean).join(', ');
    const tip = [DISPLAY_NAME, state.unlocked && !state.hidden ? state.balance : '', waitingText].filter(Boolean).join(' · ');
    tray.setToolTip(tip);
    // macOS: the count beside the icon, as mail and chat apps show it.
    if (isMac) tray.setTitle(waiting() ? ` ${waiting()}` : '', { fontType: 'monospacedDigit' });
  }, 80);
}

// ── Setup ───────────────────────────────────────────────────────────────────

export function markQuitting(): void { quitting = true; }

export function createTray(options: { getMainWindow: () => BrowserWindow | null; checkForUpdates?: () => Promise<{ updateInfo?: { version?: string } } | undefined> }): void {
  getWindow = options.getMainWindow;
  checkForUpdates = options.checkForUpdates;
  settingsFile = path.join(app.getPath('userData'), 'tray-settings.json');
  stored = readStored();
  app.on('before-quit', markQuitting);

  try {
    tray = new Tray(trayImage(false));
    tray.setToolTip(DISPLAY_NAME);
    tray.setContextMenu(buildMenu());
    // Windows: a left click opens the window, as notification-area apps do; the menu is on right click.
    if (process.platform === 'win32') tray.on('click', () => showMainWindow());
  } catch (error) {
    // No tray on this desktop (some Linux setups): closing the window then quits as before. The
    // settings below still work (start with the computer).
    console.warn('[tray] not available:', error);
    tray = null;
  }

  ipcMain.on('tray:update', (event, next: unknown) => {
    if (event.sender !== getWindow()?.webContents || !next || typeof next !== 'object') return;
    const value = next as TrayWalletState;
    state = {
      unlocked: value.unlocked === true,
      walletName: typeof value.walletName === 'string' ? value.walletName.slice(0, 80) : undefined,
      network: typeof value.network === 'string' ? value.network.slice(0, 16) : undefined,
      balance: typeof value.balance === 'string' ? value.balance.slice(0, 60) : undefined,
      balanceOther: typeof value.balanceOther === 'string' ? value.balanceOther.slice(0, 60) : undefined,
      hidden: value.hidden === true,
      requests: Number.isFinite(value.requests) ? Math.max(0, Math.floor(value.requests!)) : 0,
      approvals: Number.isFinite(value.approvals) ? Math.max(0, Math.floor(value.approvals!)) : 0,
      people: Array.isArray(value.people) ? value.people.filter(person => person && typeof person.name === 'string' && typeof person.recipient === 'string').slice(0, 5).map(person => ({ name: person.name.slice(0, 60), recipient: person.recipient.slice(0, 200) })) : [],
      identityKey: typeof value.identityKey === 'string' && /^[0-9a-f]{66}$/i.test(value.identityKey) ? value.identityKey : undefined,
    };
    rebuild();
  });
  if (!isMac) nativeTheme.on('updated', rebuild);
  ipcMain.on('tray:labels', (event, next: unknown) => {
    if (event.sender !== getWindow()?.webContents || !next || typeof next !== 'object') return;
    labels = Object.fromEntries(Object.entries(next as Record<string, unknown>)
      .filter(([key, value]) => /^tray_[a-z_]+$/.test(key) && typeof value === 'string' && value.length < 200) as [string, string][]);
    rebuild();
  });
  ipcMain.on('tray:busy', (event, next: unknown) => {
    if (event.sender !== getWindow()?.webContents) return;
    setTrayBusy(next === true);
  });
  ipcMain.handle('tray:get-settings', () => getTraySettings());
  ipcMain.handle('tray:set-settings', (_event, next: unknown) => setTraySettings((next && typeof next === 'object' ? next : {}) as Partial<TraySettings>));
}

/** The page reloaded or went away: assume locked until it says otherwise. */
export function resetTrayState(): void {
  state = { unlocked: false };
  // A reload drops whatever was working; no check for it.
  clearTimers();
  busy = false;
  mode = 'idle';
  rebuild();
}
