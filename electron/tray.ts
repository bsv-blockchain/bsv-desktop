/**
 * The tray: the icon in the macOS menu bar, the Windows notification area and the Linux tray, with a
 * native menu of the things people do without opening the window: see the balance, pay someone,
 * get paid, answer what's waiting, lock. Closing the window keeps the app running here, so BSV apps
 * in the browser can still reach the wallet; Quit is in this menu (and Cmd+Q / the app menu).
 *
 * The wallet's state (balance, name, network status, what's waiting, recent activity, people to
 * pay, profiles, recent apps, the payment link, the lock timer, mute) comes from the page
 * (`tray:update`, sent by TraySync while the wallet is open); while it's locked the menu only offers
 * to unlock it. The page navigates on `tray:navigate` (only `/dashboard…` routes) and applies the
 * few things the menu changes on `tray:action` (whitelisted: hide-balance, switch-profile, mute).
 *
 * The icon, in order of precedence (one look at a time):
 *   1. working: the mark turns, then a green check (setTrayBusy)
 *   2. locked: the mark with a padlock
 *   3. offline, or apps paused (the bridge): the mark dimmed
 *   4. something waiting: the mark with a dot (macOS also shows the count beside it)
 *   5. a test network: the mark with a small hollow dot
 *   6. otherwise the plain mark
 *
 * Also here: the macOS Dock menu and Windows taskbar tasks (`--tray-action=…`, handled through
 * `second-instance`), "Restart to update" once an update has downloaded, start with the computer
 * (login item; a .desktop autostart entry on Linux) and, on macOS, whether the Dock icon stays
 * while only the tray is running.
 */
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, nativeTheme, Notification, shell, systemPreferences, Tray } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import { DISPLAY_NAME } from './appMenu.js';
import { isBridgePaused, onBridgePausedChange, setBridgePaused } from './bridgeControl.js';
import { canUnlockFromTray, unlockFromTray } from './trayUnlock.js';
import { approvalPanel } from './approvalPanel.js';
import { isWaylandSession } from './approvalRoute.js';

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
  /** navigator.onLine (false = no connection) */
  online?: boolean;
  /** when the wallet last read its balance and activity successfully (ms) */
  checkedAt?: number;
  /** the last read failed: the network couldn't be reached */
  errorKind?: 'offline' | 'unreachable';
  /** when the idle timer will lock the wallet (ms); none when "Lock automatically" is off */
  autoLockAt?: number;
  /** what's waiting, named (at most 5); amounts already formatted, left out while hidden */
  waiting?: TrayWaitingItem[];
  /** the latest actions (at most 5) */
  recent?: TrayRecentItem[];
  /** the link the Get paid tab shows (peerpay:…) */
  paymentLink?: string;
  /** the wallet's profiles (only when there is more than one) */
  profiles?: { id: string; name: string; active: boolean }[];
  /** apps used lately (at most 5), to open in the browser */
  apps?: { name: string; url: string }[];
  /** notifications are muted until then (ms) */
  mutedUntil?: number;
}

export interface TrayWaitingItem {
  /** an app wants to spend, an app asks for access, someone asks to be paid */
  kind: 'spend' | 'access' | 'request';
  /** the app's host or the person's name */
  who: string;
  amount?: string;
}

export interface TrayRecentItem {
  txid: string;
  /** signed and formatted ("+1,200 sats"); none while the balance is hidden */
  amount?: string;
  who?: string;
  /** when (ms) */
  at?: number;
  pending?: boolean;
}

/** What the menu asks the page to do (`tray:action`). Anything else is never sent. */
export const TRAY_ACTIONS = ['hide-balance', 'switch-profile', 'mute'] as const;
export type TrayAction = typeof TRAY_ACTIONS[number];
export const MUTE_CHOICES = ['1h', 'tomorrow', 'off'] as const;
/** What the Windows taskbar tasks (and anything else launching the app) may ask for: `--tray-action=<name>`. */
export const TRAY_LAUNCH_ACTIONS = ['pay', 'get-paid', 'lock'] as const;
const PROFILE_ID = /^\d{1,3}(,\d{1,3}){0,63}$/;
const TXID = /^[0-9a-f]{64}$/i;

export interface TraySettings {
  openAtLogin: boolean;
  /** macOS: keep the Dock icon while only the tray is running */
  keepInDock: boolean;
  /** an app's request shows in a popup by the tray icon while the app is in the background (approvalPanel.ts) */
  approvalPopup: boolean;
  /** false where the desktop can't place the popup (Wayland): requests always open the app */
  approvalPopupAvailable: boolean;
  platform: NodeJS.Platform;
}

interface StoredSettings { keepInDock?: boolean; closeNoticeShown?: boolean; approvalPopup?: boolean }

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
/**
 * Saves our settings, merged into what the file holds now: other parts of the app keep their own
 * keys here too (globalHotkey.ts saves the hotkey), and those must survive our writes.
 */
function writeStored(next: StoredSettings): void {
  const current = readStored() as Record<string, unknown>;
  stored = { ...stored, ...next };
  try { fs.writeFileSync(settingsFile, JSON.stringify({ ...current, ...next })); } catch (error) { console.warn('[tray] could not save settings:', error); }
}

/** Where the tray icons live: next to the compiled main in a package, the repo's build/ in dev. */
function iconDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'tray') : path.join(moduleDir, '../build/tray');
}

/**
 * The tray icon in one of its looks: the mark in its resting variant (see idleVariant), a frame of
 * the turning mark while the wallet works, or the green check when it's done. Images are loaded once.
 */
export type IdleVariant = 'plain' | 'badge' | 'locked' | 'dimmed' | 'test';
type Look = { kind: 'idle'; variant: IdleVariant } | { kind: 'spin'; frame: number } | { kind: 'done' };
const imageCache = new Map<string, Electron.NativeImage>();
const MAC_IDLE: Record<IdleVariant, string> = { plain: 'trayTemplate.png', badge: 'trayBadgeTemplate.png', locked: 'trayLockedTemplate.png', dimmed: 'trayDimmedTemplate.png', test: 'trayTestTemplate.png' };
const TILE_IDLE: Record<IdleVariant, string> = { plain: 'tray', badge: 'tray-badge', locked: 'tray-locked', dimmed: 'tray-dimmed', test: 'tray-test' };
function trayImage(look: Look): Electron.NativeImage {
  const key = JSON.stringify(look);
  const cached = imageCache.get(key);
  if (cached) return cached;
  const dir = iconDir();
  let image: Electron.NativeImage;
  if (isMac) {
    // Templates: macOS draws them black or white to suit the menu bar; the check keeps its green.
    // The @2x file is picked up automatically.
    const file = look.kind === 'spin' ? `traySpin${look.frame}Template.png` : look.kind === 'done' ? 'trayDone.png' : MAC_IDLE[look.variant];
    image = nativeImage.createFromPath(path.join(dir, file));
    image.setTemplateImage(look.kind !== 'done');
  } else {
    const size = process.platform === 'win32' ? 16 : 24;
    const stem = look.kind === 'spin' ? `tray-spin${look.frame}` : look.kind === 'done' ? 'tray-done' : TILE_IDLE[look.variant];
    image = nativeImage.createFromPath(path.join(dir, `${stem}-${size}.png`));
    // Windows at 200% scaling picks the larger one.
    const large = path.join(dir, `${stem}-${size * 2}.png`);
    if (fs.existsSync(large)) image.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(large) });
  }
  imageCache.set(key, image);
  return image;
}

/**
 * The resting icon, by precedence: locked > offline or apps paused (dimmed) > something waiting
 * (badge) > a test network (dot) > plain. Working (turning, the check) sits above all of these.
 */
export function idleVariant(view: Pick<TrayWalletState, 'unlocked' | 'online' | 'network' | 'requests' | 'approvals'>, paused: boolean): IdleVariant {
  if (!view.unlocked) return 'locked';
  if (view.online === false || paused) return 'dimmed';
  if ((view.requests || 0) + (view.approvals || 0) > 0) return 'badge';
  if (view.network && view.network !== 'main') return 'test';
  return 'plain';
}

function bridgePaused(): boolean {
  try { return isBridgePaused(); } catch { return false; }
}

function idleImage(): Electron.NativeImage {
  return trayImage({ kind: 'idle', variant: idleVariant(state, bridgePaused()) });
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
  if (tray && !tray.isDestroyed()) tray.setImage(idleImage());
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
  return {
    openAtLogin: getOpenAtLogin(),
    keepInDock: !!stored.keepInDock,
    // On unless turned off.
    approvalPopup: stored.approvalPopup !== false,
    approvalPopupAvailable: !isWaylandSession(process.platform, process.env),
    platform: process.platform,
  };
}

function setTraySettings(next: Partial<Pick<TraySettings, 'openAtLogin' | 'keepInDock' | 'approvalPopup'>>): TraySettings {
  if (typeof next.openAtLogin === 'boolean') setOpenAtLogin(next.openAtLogin);
  if (typeof next.approvalPopup === 'boolean') writeStored({ approvalPopup: next.approvalPopup });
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
 * Asks the page to change something (Hide balance, a profile, mute). Only the whitelisted actions
 * with a value of the right shape go out; returns whether it was sent.
 */
export function sendTrayAction(action: string, value: unknown): boolean {
  if (!(TRAY_ACTIONS as readonly string[]).includes(action)) return false;
  if (action === 'hide-balance' && typeof value !== 'boolean') return false;
  if (action === 'mute' && !(MUTE_CHOICES as readonly unknown[]).includes(value)) return false;
  if (action === 'switch-profile' && !(typeof value === 'string' && PROFILE_ID.test(value))) return false;
  const win = getWindow();
  if (!win || !state.unlocked) return false;
  win.webContents.send('tray:action', { action, value });
  return true;
}

/** An address on the web the menu may open in the browser: http(s) only, no credentials. */
export function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 500) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

function openApp(url: string): void {
  const safe = safeHttpUrl(url);
  if (safe) void shell.openExternal(safe);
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
type UpdateState = { ready?: boolean; updateInfo?: { version?: string } | null } | null | undefined;
let getUpdateState: (() => UpdateState) | undefined;
let installUpdate: (() => void) | undefined;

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

/** The downloaded update's version ('' when unknown), or null when none is ready to install. */
function readyUpdate(): string | null {
  if (!getUpdateState || !installUpdate) return null;
  try {
    const update = getUpdateState();
    if (!update?.ready) return null;
    const version = update.updateInfo?.version;
    return typeof version === 'string' && /^[0-9A-Za-z.+-]{1,40}$/.test(version) ? version : '';
  } catch { return null; }
}

// Touch ID / Windows Hello from the tray, when the other side says it can (asked when the wallet locks
// and every minute, since the answer is asynchronous and the menu is built synchronously).
let biometricUnlock = false;
function refreshBiometricUnlock(): void {
  if (state.unlocked) { biometricUnlock = false; return; }
  let asked: Promise<boolean>;
  try { asked = Promise.resolve(canUnlockFromTray()); } catch { return; }
  asked.then(can => {
    const next = can === true && !state.unlocked;
    if (next !== biometricUnlock) { biometricUnlock = next; rebuild(); }
  }).catch(() => { /* not available: the item stays away */ });
}

function unlockWithBiometrics(): void {
  Promise.resolve(unlockFromTray()).then(ok => { if (!ok) showMainWindow(); }).catch(() => showMainWindow());
}

/** "now", "5 min", "2 h", "3 d": how long ago, short. */
export function shortAge(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return L('tray_age_now', 'now');
  if (minutes < 60) return L('tray_age_min', '{{count}} min', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return L('tray_age_hour', '{{count}} h', { count: hours });
  return L('tray_age_day', '{{count}} d', { count: Math.floor(hours / 24) });
}

function networkName(network?: string): string {
  if (!network || network === 'main') return L('tray_net_main', 'Mainnet');
  if (network === 'test') return L('tray_net_test', 'Testnet');
  return NETWORK_NAMES[network] || network;
}

/** The line at the top: "Mainnet · Up to date · checked 2 min ago", "Offline", "Can't reach the network". */
export function statusLine(view: TrayWalletState, now: number): string {
  if (view.online === false || view.errorKind === 'offline') return L('tray_status_offline', 'Offline');
  if (view.errorKind === 'unreachable') return L('tray_status_unreachable', 'Can’t reach the network');
  const network = networkName(view.network);
  if (!view.checkedAt) return `${network} · ${L('tray_status_checking', 'Checking…')}`;
  const checked = now - view.checkedAt < 60_000 ? L('tray_status_checked_now', 'checked just now')
    : L('tray_status_checked', 'checked {{age}} ago', { age: shortAge(view.checkedAt, now) });
  return `${network} · ${L('tray_status_up_to_date', 'Up to date')} · ${checked}`;
}

/** "Locks in 12 min" under Lock, or nothing when the timer is off or already due. */
export function lockTimerLine(view: TrayWalletState, now: number): string {
  if (!view.autoLockAt) return '';
  const left = view.autoLockAt - now;
  if (left <= 0) return '';
  if (left < 60_000) return L('tray_locks_soon', 'Locks in less than a minute');
  return L('tray_locks_in', 'Locks in {{count}} min', { count: Math.ceil(left / 60_000) });
}

function waitingLabel(item: TrayWaitingItem): string {
  if (item.kind === 'request') {
    const who = item.who || L('tray_someone', 'Someone');
    return item.amount ? L('tray_wait_request', '{{who}} asks for {{amount}}', { who, amount: item.amount }) : L('tray_wait_request_hidden', '{{who}} asks to be paid', { who });
  }
  const who = item.who || L('tray_an_app', 'An app');
  if (item.kind === 'spend') return item.amount ? L('tray_wait_spend', '{{who}} wants to spend {{amount}}', { who, amount: item.amount }) : L('tray_wait_spend_hidden', '{{who}} wants to make a payment', { who });
  return L('tray_wait_access', '{{who}} asks for permission', { who });
}

function recentLabel(item: TrayRecentItem, now: number): string {
  const text = [item.amount, item.who, item.at ? shortAge(item.at, now) : ''].filter(Boolean).join(' · ') || L('tray_recent_payment', 'Payment');
  return item.pending ? L('tray_recent_pending', '{{text}} (pending)', { text }) : text;
}

function mutedLine(until: number): string {
  const date = new Date(until);
  const sameDay = new Date().toDateString() === date.toDateString();
  let time: string;
  try { time = date.toLocaleString(app.getLocale?.() || undefined, sameDay ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' }); } catch { time = date.toISOString(); }
  return L('tray_muted_until', 'Muted until {{time}}', { time });
}

/** Which mute choice shows as picked: Off, or (from how long is left) 1 hour or until tomorrow. */
function muteChoice(now: number): typeof MUTE_CHOICES[number] {
  const until = state.mutedUntil || 0;
  if (until <= now) return 'off';
  return until - now <= 61 * 60_000 ? '1h' : 'tomorrow';
}

/**
 * An explicit lock from outside the window (tray, Dock, taskbar task): `fromTray` tells the page to
 * lock even over an open sheet or dialog, which a key press never does.
 */
function lockWallet(): void {
  getWindow()?.webContents.send('app-command', { command: 'lock', fromTray: true });
}

/** Waiting approvals: in the popup when one is open, else in the app's window. */
function answerApprovals(): void {
  if (approvalPanel()?.reopen()) return;
  showMainWindow();
}

function copyPaymentLink(): void {
  if (state.paymentLink) clipboard.writeText(state.paymentLink);
}

/**
 * Laid out like CleanShot's: what's new (an update to install), the wallet's status and balance at the
 * top, then what you do (with icons and the app's shortcuts), the wallet's switches, then the app
 * itself (About, updates, how it starts, Settings) without icons, and Quit.
 */
function buildMenu(now = Date.now()): Menu {
  const items: Electron.MenuItemConstructorOptions[] = [];
  const sep: Electron.MenuItemConstructorOptions = { type: 'separator' };
  const update = readyUpdate();
  if (update !== null) {
    items.push(
      { label: update ? L('tray_restart_update', 'Restart to update to {{version}}', { version: update }) : L('tray_restart_update_plain', 'Restart to update'), icon: menuIcon('restart'), click: () => { markQuitting(); installUpdate?.(); } },
      sep,
    );
  }
  // A request waiting in the approval popup (hidden by a click elsewhere, or by opening this menu): show it again.
  if (state.unlocked && state.approvals && approvalPanel()?.canReopen()) {
    items.push(
      { label: state.approvals > 1 ? L('tray_review_requests', 'Review requests ({{count}})', { count: state.approvals }) : L('tray_review_request', 'Review request'), icon: menuIcon('approvals'), click: answerApprovals },
      sep,
    );
  }
  const paused = bridgePaused();
  const bridgeItem: Electron.MenuItemConstructorOptions = { label: L('tray_apps_can_reach', 'Apps can reach your wallet'), type: 'checkbox', checked: !paused, click: item => { try { setBridgePaused(!item.checked); } catch (error) { console.warn('[tray] could not change the app bridge:', error); } rebuild(); } };
  if (!state.unlocked) {
    items.push(
      { label: L('tray_wallet_locked', 'Wallet locked'), sublabel: isMac ? L('tray_unlock_hint', 'Unlock to see your balance and pay') : undefined, icon: menuIcon('lock'), enabled: false },
      sep,
      ...(biometricUnlock ? [{ label: isMac ? L('tray_unlock_touch_id', 'Unlock with Touch ID') : L('tray_unlock_hello', 'Unlock with Windows Hello'), icon: menuIcon('fingerprint'), click: unlockWithBiometrics }] : []),
      { label: L('tray_unlock', `Unlock ${DISPLAY_NAME}…`), icon: menuIcon('open'), click: () => showMainWindow() },
      sep,
      bridgeItem,
    );
  } else {
    const offline = state.online === false || !!state.errorKind;
    const network = state.network && state.network !== 'main' ? ` · ${NETWORK_NAMES[state.network] || state.network}` : '';
    const detail = [state.hidden ? '' : state.balanceOther, `${state.walletName || L('tray_my_wallet', 'My wallet')}${network}`].filter(Boolean).join(' · ');
    const balance = state.hidden ? L('tray_balance_hidden', 'Balance hidden') : (state.balance || '…');
    // The network's status, then the wallet: its balance, and under it the money value and which
    // wallet (one line where menus have no sublabels).
    items.push(
      { label: statusLine(state, now), icon: menuIcon(offline ? 'offline' : 'online'), enabled: false },
      isMac ? { label: balance, sublabel: detail, icon: menuIcon('wallet'), click: () => showMainWindow() }
        : { label: `${balance}  ·  ${detail}`, click: () => showMainWindow() },
      sep,
      { label: L('tray_pay', 'Pay…'), icon: menuIcon('pay'), ...shortcut('CmdOrCtrl+N'), click: () => navigate('/dashboard/payments?tab=send') },
    );
    const people = (state.people || []).slice(0, 5);
    if (people.length) items.push({ label: L('tray_pay_again', 'Pay again'), icon: menuIcon('people'), submenu: people.map(person => ({ label: person.name, click: () => navigate(`/dashboard/payments?tab=send&to=${encodeURIComponent(person.recipient)}`) })) });
    items.push({ label: L('tray_get_paid', 'Get paid…'), icon: menuIcon('get-paid'), ...shortcut('CmdOrCtrl+Shift+N'), click: () => navigate('/dashboard/payments?tab=receive') });
    if (state.paymentLink) items.push({ label: L('tray_copy_payment_link', 'Copy payment link'), icon: menuIcon('link'), click: copyPaymentLink });

    // What's waiting: named when the page says who (up to five, then "+3 more"), else counted.
    const named = (state.waiting || []).slice(0, 5);
    if (named.length) {
      items.push(sep);
      for (const entry of named) {
        items.push(entry.kind === 'request'
          ? { label: waitingLabel(entry), icon: menuIcon('requests'), click: () => navigate('/dashboard/payments?tab=receive') }
          : { label: waitingLabel(entry), icon: menuIcon('approvals'), click: answerApprovals });
      }
      const more = waiting() - named.length;
      if (more > 0) items.push({ label: L('tray_more', '+{{count}} more', { count: more }), click: () => (state.approvals ? answerApprovals() : navigate('/dashboard/payments?tab=receive')) });
    } else if (state.requests || state.approvals) {
      items.push(sep);
      if (state.requests) items.push({ label: L('tray_requests', 'Payment requests ({{count}})', { count: state.requests }), icon: menuIcon('requests'), click: () => navigate('/dashboard/payments?tab=receive') });
      if (state.approvals) items.push({ label: L('tray_approvals', 'Waiting for your approval ({{count}})', { count: state.approvals }), icon: menuIcon('approvals'), click: answerApprovals });
    }

    items.push(sep);
    const recent = (state.recent || []).slice(0, 5);
    if (recent.length) {
      items.push({ label: L('tray_activity', 'Activity'), icon: menuIcon('activity'), submenu: [
        ...recent.map(entry => ({ label: recentLabel(entry, now), click: () => navigate(`/dashboard/activity?txid=${entry.txid}`) })),
        sep,
        { label: L('tray_all_activity', 'Show all activity'), ...shortcut('CmdOrCtrl+5'), click: () => navigate('/dashboard/activity') },
      ] });
    } else {
      items.push({ label: L('tray_activity', 'Activity'), icon: menuIcon('activity'), ...shortcut('CmdOrCtrl+5'), click: () => navigate('/dashboard/activity') });
    }
    const apps = (state.apps || []).slice(0, 5);
    if (apps.length) items.push({ label: L('tray_recent_apps', 'Open an app'), icon: menuIcon('apps'), submenu: apps.map(entry => ({ label: entry.name, click: () => openApp(entry.url) })) });
    const profiles = state.profiles || [];
    if (profiles.length > 1) {
      items.push({ label: L('tray_switch_profile', 'Switch profile'), icon: menuIcon('profile'), submenu: profiles.map(profile => ({
        label: profile.name, type: 'radio' as const, checked: profile.active,
        click: () => { if (!profile.active) sendTrayAction('switch-profile', profile.id); },
      })) });
    }
    if (state.identityKey) items.push({ label: L('tray_copy_key', 'Copy identifier'), icon: menuIcon('copy'), click: () => clipboard.writeText(state.identityKey!) });
    items.push({ label: L('tray_lock', 'Lock wallet'), icon: menuIcon('lock'), ...shortcut('CmdOrCtrl+L'), click: lockWallet });
    const timer = lockTimerLine(state, now);
    if (timer) items.push({ label: timer, enabled: false });
    items.push(
      sep,
      { label: L('tray_open', `Open ${DISPLAY_NAME}`), icon: menuIcon('open'), click: () => showMainWindow() },
      sep,
      { label: L('tray_hide_balance', 'Hide balance'), type: 'checkbox', checked: !!state.hidden, click: item => { sendTrayAction('hide-balance', item.checked); } },
    );
    const choice = muteChoice(now);
    items.push(
      { label: L('tray_mute', 'Mute notifications'), icon: menuIcon('mute'), submenu: [
        ...(choice !== 'off' ? [{ label: mutedLine(state.mutedUntil!), enabled: false }, sep] : []),
        { label: L('tray_mute_hour', 'For 1 hour'), type: 'radio', checked: choice === '1h', click: () => { sendTrayAction('mute', '1h'); } },
        { label: L('tray_mute_tomorrow', 'Until tomorrow'), type: 'radio', checked: choice === 'tomorrow', click: () => { sendTrayAction('mute', 'tomorrow'); } },
        { label: L('tray_mute_off', 'Off'), type: 'radio', checked: choice === 'off', click: () => { sendTrayAction('mute', 'off'); } },
      ] },
      bridgeItem,
    );
  }
  const settings = getTraySettings();
  items.push(
    sep,
    { label: L('tray_about', `About ${DISPLAY_NAME}…`), click: () => { showMainWindow(); app.showAboutPanel(); } },
    ...(checkForUpdates && update === null ? [{ label: L('tray_updates', 'Check for updates…'), click: () => { void checkUpdatesFromTray(); } }] : []),
    sep,
    { label: L('tray_start_with_computer', 'Start with your computer'), type: 'checkbox', checked: settings.openAtLogin, click: item => setTraySettings({ openAtLogin: item.checked }) },
    ...(isMac ? [{ label: L('tray_keep_in_dock', 'Keep in Dock when closed'), type: 'checkbox' as const, checked: settings.keepInDock, click: (item: Electron.MenuItem) => setTraySettings({ keepInDock: item.checked }) }] : []),
    ...(state.unlocked ? [sep, { label: L('tray_settings', 'Settings…'), ...shortcut('CmdOrCtrl+,'), click: () => navigate('/dashboard/settings') }] : []),
    sep,
    { label: isMac ? L('tray_quit', 'Quit') : L('tray_quit_named', `Quit ${DISPLAY_NAME}`), ...shortcut('CmdOrCtrl+Q'), click: () => { quitting = true; app.quit(); } },
  );
  const menu = Menu.buildFromTemplate(items);
  // Opening the menu puts the approval popup away; "Review request" brings it back.
  if (typeof menu.on === 'function') menu.on('menu-will-show', () => approvalPanel()?.onTrayMenuOpen());
  return menu;
}

/** "BSV Browser · 12,400 sats · 2 waiting"; "BSV Browser · Locked"; no amount while hidden. */
export function trayTooltip(view: TrayWalletState, paused: boolean): string {
  if (!view.unlocked) return [DISPLAY_NAME, L('tray_tip_locked', 'Locked')].join(' · ');
  const count = (view.requests || 0) + (view.approvals || 0);
  return [
    DISPLAY_NAME,
    view.hidden ? '' : view.balance || '',
    count ? L('tray_tip_waiting', '{{count}} waiting', { count }) : '',
    view.online === false ? L('tray_status_offline', 'Offline') : '',
    paused ? L('tray_tip_paused', 'Apps paused') : '',
  ].filter(Boolean).join(' · ');
}

// ── The Dock menu (macOS) and taskbar tasks (Windows) ───────────────────────

/** Pay, Get paid, Copy payment link, Lock or Unlock, and the people to pay again. */
function dockMenu(): Menu {
  const items: Electron.MenuItemConstructorOptions[] = [];
  if (!state.unlocked) {
    items.push({ label: L('tray_unlock', `Unlock ${DISPLAY_NAME}…`), click: () => (biometricUnlock ? unlockWithBiometrics() : showMainWindow()) });
    return Menu.buildFromTemplate(items);
  }
  items.push(
    { label: L('tray_pay', 'Pay…'), click: () => navigate('/dashboard/payments?tab=send') },
    { label: L('tray_get_paid', 'Get paid…'), click: () => navigate('/dashboard/payments?tab=receive') },
    ...(state.paymentLink ? [{ label: L('tray_copy_payment_link', 'Copy payment link'), click: copyPaymentLink }] : []),
    { label: L('tray_lock', 'Lock wallet'), click: lockWallet },
  );
  const people = (state.people || []).slice(0, 5);
  if (people.length) {
    items.push({ type: 'separator' }, { label: L('tray_pay_again', 'Pay again'), enabled: false });
    for (const person of people) items.push({ label: person.name, click: () => navigate(`/dashboard/payments?tab=send&to=${encodeURIComponent(person.recipient)}`) });
  }
  return Menu.buildFromTemplate(items);
}

let tasksKey = '';
function updateUserTasks(): void {
  if (process.platform !== 'win32' || typeof app.setUserTasks !== 'function') return;
  const tasks = [
    { arguments: '--tray-action=pay', title: L('tray_pay', 'Pay…') },
    { arguments: '--tray-action=get-paid', title: L('tray_get_paid', 'Get paid…') },
    { arguments: '--tray-action=lock', title: L('tray_lock', 'Lock wallet') },
  ];
  const key = JSON.stringify(tasks);
  if (key === tasksKey) return;
  tasksKey = key;
  try {
    app.setUserTasks(tasks.map(task => ({ ...task, program: process.execPath, iconPath: process.execPath, iconIndex: 0, description: task.title })));
  } catch (error) { console.warn('[tray] could not set the taskbar tasks:', error); }
}

/** Pay… or Get paid… asked for while the wallet was locked: opened once it is unlocked. */
let pendingRoute: string | null = null;

/** The `--tray-action=<name>` a launch asks for, if it is one of TRAY_LAUNCH_ACTIONS. */
export function trayLaunchAction(argv: readonly string[]): typeof TRAY_LAUNCH_ACTIONS[number] | null {
  for (const arg of argv) {
    if (typeof arg !== 'string' || !arg.startsWith('--tray-action=')) continue;
    const name = arg.slice('--tray-action='.length);
    if ((TRAY_LAUNCH_ACTIONS as readonly string[]).includes(name)) return name as typeof TRAY_LAUNCH_ACTIONS[number];
  }
  return null;
}

/**
 * A second launch (a Windows taskbar task, the Start menu) asked for something: do it. Returns
 * whether it asked for anything we know; otherwise the caller just shows the window.
 */
export function handleLaunchArgs(argv: readonly string[]): boolean {
  const action = trayLaunchAction(argv);
  if (!action) return false;
  if (action === 'lock') {
    pendingRoute = null;
    if (state.unlocked) lockWallet();
    else showMainWindow();
    return true;
  }
  const route = action === 'pay' ? '/dashboard/payments?tab=send' : '/dashboard/payments?tab=receive';
  // Locked (or still starting, the first launch from the task): the window opens on the lock
  // screen, and the form follows once the page reports the wallet open (tray:update).
  if (state.unlocked) { pendingRoute = null; navigate(route); }
  else { pendingRoute = route; showMainWindow(); }
  return true;
}


let rebuildTimer: NodeJS.Timeout | null = null;
function rebuild(): void {
  if (rebuildTimer) return;
  // Updates come in bursts (balance and activity together): one rebuild per burst.
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null;
    if (isMac) { try { app.dock?.setMenu(dockMenu()); } catch { /* no Dock */ } }
    updateUserTasks();
    if (!tray || tray.isDestroyed()) return;
    tray.setContextMenu(buildMenu());
    // While working or showing the check, the animation owns the icon.
    if (mode === 'idle' || mode === 'pending') tray.setImage(idleImage());
    tray.setToolTip(trayTooltip(state, bridgePaused()));
    // macOS: the count beside the icon, as mail and chat apps show it.
    if (isMac) tray.setTitle(state.unlocked && waiting() ? ` ${waiting()}` : '', { fontType: 'monospacedDigit' });
  }, 80);
}

/**
 * Opens the tray's menu at its icon (the global shortcut). Where a tray menu can't be opened from
 * code (Linux), or there is no tray, the window comes forward instead.
 */
export function popUpTrayMenu(): void {
  if (tray && !tray.isDestroyed() && (isMac || process.platform === 'win32')) {
    try { tray.popUpContextMenu(buildMenu()); return; } catch { /* fall through */ }
  }
  showMainWindow();
}

// ── Setup ───────────────────────────────────────────────────────────────────

export function markQuitting(): void { quitting = true; }

const str = (value: unknown, max: number): string | undefined => typeof value === 'string' && value.trim() ? value.slice(0, max) : undefined;
const when = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
const list = (value: unknown, max: number): Record<string, unknown>[] => Array.isArray(value) ? value.filter(entry => entry && typeof entry === 'object').slice(0, max) : [];

/** What the page sent, checked field by field: anything malformed is dropped. */
export function sanitizeState(value: Record<string, any>): TrayWalletState {
  const link = typeof value.paymentLink === 'string' && value.paymentLink.length <= 600 && /^peerpay:[0-9a-fA-F]{66}(\?[\x21-\x7e]*)?$/.test(value.paymentLink) ? value.paymentLink : undefined;
  return {
    unlocked: value.unlocked === true,
    walletName: str(value.walletName, 80),
    network: str(value.network, 16),
    balance: str(value.balance, 60),
    balanceOther: str(value.balanceOther, 60),
    hidden: value.hidden === true,
    requests: Number.isFinite(value.requests) ? Math.max(0, Math.floor(value.requests)) : 0,
    approvals: Number.isFinite(value.approvals) ? Math.max(0, Math.floor(value.approvals)) : 0,
    people: Array.isArray(value.people) ? value.people.filter((person: any) => person && typeof person.name === 'string' && typeof person.recipient === 'string').slice(0, 5).map((person: any) => ({ name: person.name.slice(0, 60), recipient: person.recipient.slice(0, 200) })) : [],
    identityKey: typeof value.identityKey === 'string' && /^[0-9a-f]{66}$/i.test(value.identityKey) ? value.identityKey : undefined,
    online: value.online !== false,
    checkedAt: when(value.checkedAt),
    errorKind: value.errorKind === 'offline' || value.errorKind === 'unreachable' ? value.errorKind : undefined,
    autoLockAt: when(value.autoLockAt),
    waiting: list(value.waiting, 5).filter(entry => entry.kind === 'spend' || entry.kind === 'access' || entry.kind === 'request')
      .map(entry => ({ kind: entry.kind as TrayWaitingItem['kind'], who: str(entry.who, 60) || '', amount: str(entry.amount, 40) })),
    recent: list(value.recent, 5).filter(entry => typeof entry.txid === 'string' && TXID.test(entry.txid))
      .map(entry => ({ txid: (entry.txid as string).toLowerCase(), amount: str(entry.amount, 40), who: str(entry.who, 60), at: when(entry.at), pending: entry.pending === true })),
    paymentLink: link,
    profiles: list(value.profiles, 20).filter(entry => typeof entry.id === 'string' && PROFILE_ID.test(entry.id) && typeof entry.name === 'string')
      .map(entry => ({ id: entry.id as string, name: (entry.name as string).slice(0, 60) || '…', active: entry.active === true })),
    apps: list(value.apps, 5).flatMap(entry => { const url = safeHttpUrl(entry.url); const name = str(entry.name, 60); return url && name ? [{ name, url }] : []; }),
    mutedUntil: when(value.mutedUntil),
  };
}

export function createTray(options: {
  getMainWindow: () => BrowserWindow | null;
  checkForUpdates?: () => Promise<{ updateInfo?: { version?: string } } | undefined>;
  /** the updater's state, if it has loaded (`ready` once an update has downloaded) */
  getUpdateState?: () => UpdateState;
  /** installs the downloaded update and restarts (the same path as the app's Restart button) */
  installUpdate?: () => void;
}): void {
  getWindow = options.getMainWindow;
  checkForUpdates = options.checkForUpdates;
  getUpdateState = options.getUpdateState;
  installUpdate = options.installUpdate;
  settingsFile = path.join(app.getPath('userData'), 'tray-settings.json');
  stored = readStored();
  app.on('before-quit', markQuitting);

  try {
    tray = new Tray(idleImage());
    tray.setToolTip(trayTooltip(state, bridgePaused()));
    tray.setContextMenu(buildMenu());
    // Windows: a left click opens the window, as notification-area apps do; the menu is on right click.
    // With a request waiting in the approval popup, the click shows that instead.
    if (process.platform === 'win32') tray.on('click', () => { if (!(state.approvals && approvalPanel()?.reopen())) showMainWindow(); });
  } catch (error) {
    // No tray on this desktop (some Linux setups): closing the window then quits as before. The
    // settings below still work (start with the computer).
    console.warn('[tray] not available:', error);
    tray = null;
  }
  rebuild();
  refreshBiometricUnlock();
  // Times in the menu ("checked 2 min ago", "Locks in 12 min") and a downloaded update: once a minute.
  const tick = setInterval(() => { refreshBiometricUnlock(); rebuild(); }, 60_000);
  tick.unref?.();
  try { onBridgePausedChange(() => rebuild()); } catch (error) { console.warn('[tray] could not follow the app bridge:', error); }

  ipcMain.on('tray:update', (event, next: unknown) => {
    if (event.sender !== getWindow()?.webContents || !next || typeof next !== 'object') return;
    const wasUnlocked = state.unlocked;
    state = sanitizeState(next as Record<string, any>);
    if (wasUnlocked !== state.unlocked) refreshBiometricUnlock();
    if (!wasUnlocked && state.unlocked && pendingRoute) { const route = pendingRoute; pendingRoute = null; navigate(route); }
    rebuild();
  });
  if (!isMac) nativeTheme.on('updated', rebuild);
  ipcMain.on('tray:labels', (event, next: unknown) => {
    if (event.sender !== getWindow()?.webContents || !next || typeof next !== 'object') return;
    labels = Object.fromEntries(Object.entries(next as Record<string, unknown>)
      .filter(([key, value]) => /^tray_[a-z_]+$/.test(key) && typeof value === 'string' && value.length < 200) as [string, string][]);
    tasksKey = '';
    rebuild();
  });
  ipcMain.on('tray:busy', (event, next: unknown) => {
    if (event.sender !== getWindow()?.webContents) return;
    setTrayBusy(next === true);
  });
  // Only the main window's top frame, like the other tray channels and bridgeControl.ts.
  const fromMainWindow = (event: Electron.IpcMainInvokeEvent) => {
    const win = getWindow();
    return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame;
  };
  ipcMain.handle('tray:get-settings', (event) => {
    if (!fromMainWindow(event)) throw new Error('Untrusted tray caller');
    return getTraySettings();
  });
  ipcMain.handle('tray:set-settings', (event, next: unknown) => {
    if (!fromMainWindow(event)) throw new Error('Untrusted tray caller');
    return setTraySettings((next && typeof next === 'object' ? next : {}) as Partial<TraySettings>);
  });
}

/** The tray icon's position on screen, for the approval popup; null without a tray. */
export function getTrayBounds(): Electron.Rectangle | null {
  if (!tray || tray.isDestroyed()) return null;
  try { return tray.getBounds(); } catch { return null; }
}

/** Something the menu shows changed outside it (the approval popup was hidden or shown). */
export function refreshTrayMenu(): void { rebuild(); }

/** The page reloaded or went away: assume locked until it says otherwise. */
export function resetTrayState(): void {
  state = { unlocked: false };
  // A Pay… asked for before a reload still waits for the unlock (pendingRoute stays).
  // A reload drops whatever was working; no check for it.
  clearTimers();
  busy = false;
  mode = 'idle';
  refreshBiometricUnlock();
  rebuild();
}
