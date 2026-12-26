/**
 * "Star on GitHub" without leaving the app: a small window on github.com, over the main one. It
 * opens on GitHub's sign-in, which returns to our repository, and closes itself once it's starred.
 *
 * A wallet asking for someone's GitHub password has to be plainly safe, so:
 * - the title bar always shows the real address, and the window only ever shows github.com;
 * - it has no preload and none of our code; the one thing the app looks at is whether the star was
 *   given (GitHub's own request for it, or its button already filled in);
 * - its session is its own, in memory: cookies are cleared when it closes, so nobody stays signed in;
 * - it follows the app's proxy setting, and has no permissions, downloads or further windows.
 * Signing in with Google, Apple or a company account leaves github.com (and Google refuses windows
 * like this one), so that hands over to the browser.
 */
import { BrowserWindow, nativeTheme, screen, session, shell, type IpcMain, type IpcMainInvokeEvent } from 'electron';
import { copyProxyTo } from './networkSettings.js';

export const REPO_PATH = '/bsv-blockchain/bsv-desktop';
export const REPO_URL = `https://github.com${REPO_PATH}`;
export const START_URL = `https://github.com/login?return_to=${encodeURIComponent(REPO_PATH)}`;

/** starred: confirmed by GitHub. browser: carried on in the browser, so not known. */
export type StarResult = 'starred' | 'closed' | 'browser' | 'failed';

const parse = (url: string): URL | null => { try { return new URL(url); } catch { return null; } };

export function isGithub (url: string): boolean {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && u.host === 'github.com' && !u.username && !u.password;
}

/** GitHub's own request for a star on our repository, answered with a yes. */
export function isStarred (d: { method: string; url: string; statusCode: number; redirect?: string }): boolean {
  const u = parse(d.url);
  if (d.method !== 'POST' || !u || !isGithub(d.url) || u.pathname.toLowerCase() !== `${REPO_PATH}/star`) return false;
  if (d.statusCode >= 200 && d.statusCode < 300) return true;
  // Without its script GitHub answers with a redirect: back to the page is a yes, to the sign-in a no.
  if (!d.redirect || d.statusCode < 300 || d.statusCode >= 400) return false;
  try {
    const to = new URL(d.redirect, REPO_URL);
    return isGithub(to.href) && to.pathname.toLowerCase() === REPO_PATH;
  } catch { return false; }
}

/** A sign-in with another account (Google, Apple, a company's SSO), on its way out of github.com. */
export function isSignInElsewhere (url: string): boolean {
  const u = parse(url);
  return !!u && !isGithub(url) && (u.host === 'accounts.google.com' || u.host === 'appleid.apple.com' || u.searchParams.has('redirect_uri') || u.searchParams.has('SAMLRequest'));
}

/** The title bar: where this window really is, without the query (it can hold sign-in codes). */
export function addressTitle (url: string): string {
  const u = parse(url);
  return u ? `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}` : 'https://github.com';
}

/** Chromium's user agent without the app's and Electron's names. */
export const plainUserAgent = (ua: string): string => ua.replace(/ (?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/[\w.-]+/g, '');

type Box = { x: number; y: number; width: number; height: number };
/** Beside the card in the app's bottom right corner where there's room, so "Use my browser instead" stays in reach. */
export function placeWindow (app: Box, area: Box): Box {
  const width = Math.min(860, area.width), height = Math.min(760, area.height);
  const within = (value: number, from: number, to: number) => Math.round(Math.max(from, Math.min(value, to)));
  return {
    x: within(app.x + app.width - 424 - width, area.x, area.x + area.width - width),
    y: within(app.y + (app.height - height) / 2, area.y, area.y + area.height - height),
    width, height
  };
}

const WORLD = 997;
const ALREADY_STARRED = `!!document.querySelector('[data-testid="star-button"] .octicon-star-fill, .starring-container.on')`;
const POINT_AT_STAR = `[data-testid="star-button"], .starring-container .unstarred button { outline: 3px solid #e3b341 !important; outline-offset: 3px !important; }`;

let current: { win: BrowserWindow; finish: (result: StarResult) => void } | null = null;
let running: Promise<StarResult> | null = null;

export function openGithubStar (parent: BrowserWindow): Promise<StarResult> {
  if (running) { current?.win.focus(); return running; }
  running = run(parent).catch(() => 'failed' as const).finally(() => { running = null; current = null; });
  return running;
}

/** "Use my browser instead", also before the window has opened. */
export function continueInBrowser (): void {
  void shell.openExternal(REPO_URL);
  current?.finish('browser');
}

async function run (parent: BrowserWindow): Promise<StarResult> {
  const ses = session.fromPartition('github-star', { cache: false }); // no "persist:": memory only
  await copyProxyTo(ses);
  ses.setUserAgent(plainUserAgent(ses.getUserAgent()));
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  const bounds = placeWindow(parent.getBounds(), screen.getDisplayMatching(parent.getBounds()).workArea);
  const win = new BrowserWindow({
    parent, show: false, ...bounds, minWidth: 380, minHeight: 480,
    title: addressTitle(START_URL), backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1117' : '#ffffff', minimizable: false, maximizable: false, fullscreenable: false, autoHideMenuBar: true,
    webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, devTools: false, spellcheck: false }
  });
  const wc = win.webContents;

  return await new Promise<StarResult>(resolve => {
    let done = false;
    let closing: NodeJS.Timeout | undefined;
    const noDownloads = (event: Electron.Event) => event.preventDefault();
    const finish = (result: StarResult) => {
      if (done) return;
      done = true;
      clearTimeout(closing);
      clearInterval(watch);
      ses.webRequest.onCompleted(null);
      ses.removeListener('will-download', noDownloads);
      if (!win.isDestroyed()) win.destroy();
      void ses.clearStorageData().catch(() => {});
      if (result !== 'browser' && !parent.isDestroyed()) parent.focus();
      resolve(result);
    };
    current = { win, finish };
    // A moment to see the star fill in.
    const starred = () => { closing ??= setTimeout(() => finish('starred'), 900); };

    ses.on('will-download', noDownloads);
    ses.webRequest.onCompleted({ urls: [`${REPO_URL}/*`] }, details => {
      const headers = Object.entries(details.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'location');
      if (isStarred({ method: details.method, url: details.url, statusCode: details.statusCode, redirect: headers?.[1]?.[0] })) starred();
    });

    win.on('page-title-updated', event => event.preventDefault());
    const showAddress = () => { if (!win.isDestroyed()) win.setTitle(addressTitle(wc.getURL())); };
    wc.on('did-navigate', showAddress);
    wc.on('did-navigate-in-page', showAddress);
    const onRepo = () => isGithub(wc.getURL()) && parse(wc.getURL())?.pathname.toLowerCase() === REPO_PATH;
    // Starred already, some other time: nothing to press.
    const checkStarred = () => {
      if (onRepo()) void wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: ALREADY_STARRED }]).then(yes => { if (yes === true) starred(); }).catch(() => {});
    };
    wc.on('dom-ready', () => {
      if (onRepo()) void wc.insertCSS(POINT_AT_STAR).catch(() => {});
      checkStarred();
    });
    // GitHub fills its button in without loading a page: the second sign of a star, should its request change.
    const watch = setInterval(checkStarred, 1000);

    // From the start there: half a sign-in can't be finished in another browser.
    const handOver = () => { void shell.openExternal(START_URL); finish('browser'); };
    // An ordinary link elsewhere opens in the browser and this stays; a sign-in that goes elsewhere can't finish here.
    wc.on('will-navigate', event => {
      if (isGithub(event.url)) return;
      event.preventDefault();
      if (isSignInElsewhere(event.url)) handOver();
      else if (/^https?:/.test(event.url)) void shell.openExternal(event.url);
    });
    wc.on('will-redirect', event => {
      if (!event.isMainFrame || isGithub(event.url)) return;
      event.preventDefault();
      handOver();
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (isGithub(url)) void wc.loadURL(url).catch(() => {});
      else if (/^https?:/.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });

    wc.on('did-fail-load', (_event, code, _text, _url, mainFrame) => { if (mainFrame && code !== -3 /* aborted by a newer page */) finish('failed'); });
    wc.on('render-process-gone', () => finish('failed'));
    // With the page in it if that's quick, and anyway within a second: a click has to show something.
    const show = () => { if (!win.isDestroyed() && !win.isVisible()) win.show(); };
    win.once('ready-to-show', show);
    setTimeout(show, 800);
    // Closed just after starring still counts.
    win.on('closed', () => finish(closing ? 'starred' : 'closed'));
    void wc.loadURL(START_URL).catch(() => { /* did-fail-load says so */ });
  });
}

export function registerGithubStarIpc (ipcMain: Pick<IpcMain, 'handle'>, getWindow: () => BrowserWindow | null, isTrusted: (event: IpcMainInvokeEvent) => boolean): void {
  // Only the main renderer can request this exact issue editor. Report launch
  // failures back to the form so it can keep the draft and offer a retry.
  ipcMain.handle('github-feedback:open', async (event, url: unknown) => {
    if (!isTrusted(event) || typeof url !== 'string' || url.length > 6500 || !isGithub(url)) return false;
    const target = new URL(url);
    if (target.pathname !== REPO_PATH + '/issues/new' || !target.searchParams.get('title') ||
        !target.searchParams.get('body') || target.hash ||
        [...target.searchParams.keys()].some(key => key !== 'title' && key !== 'body')) return false;
    try {
      await shell.openExternal(target.href);
      return true;
    } catch { return false; }
  });
  ipcMain.handle('github-star:open', event => {
    const parent = getWindow();
    return isTrusted(event) && parent ? openGithubStar(parent) : 'failed';
  });
  ipcMain.handle('github-star:browser', event => { if (isTrusted(event)) continueInBrowser(); });
}
