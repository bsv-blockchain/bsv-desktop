/**
 * The app was called "BSV-Desktop" up to 3.3.x (electron/appIdentity.ts). An auto-update keeps the
 * installed bundle where it is, so that case needs nothing. But a person who also installs the new
 * disk image has two copies: `BSV-Desktop.app` (old) and `BSV Browser.app` (new). Both open the same
 * wallet folder, and the old one can open a wallet database that the new one has already changed.
 *
 * So, once the new copy has opened the wallet (proof that it works), it offers one time to move an
 * older `BSV-Desktop.app` with this app's bundle ID to the Trash. The Trash, not a delete: the
 * person can put it back. Nothing happens without their click. It is skipped:
 *
 * - off macOS, and in dev (unpackaged) runs;
 * - when this app doesn't run from /Applications or ~/Applications (from the disk image, Downloads
 *   or a translocated copy): then the old copy may be the only installed one;
 * - when the old copy is the app that is running (an auto-updated install);
 * - when the old copy is not older than this app, or its bundle ID or version can't be read;
 * - when Homebrew installed the app (`brew upgrade` swaps the copies itself);
 * - for a copy the person chose to keep (remembered in userData).
 */
import path from 'path';

export const OLD_BUNDLE_NAME = 'BSV-Desktop.app';
export const BUNDLE_ID = 'com.bsvblockchain.bsvdesktop';
export const OFFER_STATE_FILE = 'old-app-copy.json';
const CASKROOMS = ['/opt/homebrew/Caskroom/bsv-desktop', '/usr/local/Caskroom/bsv-desktop'];

export interface OldCopyDeps {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  /** this app's version (app.getVersion()) */
  version: string;
  /** the executable of the running app (app.getPath('exe')) */
  exePath: string;
  homeDir: string;
  userDataDir: string;
  exists: (file: string) => boolean;
  readText: (file: string) => string;
  writeText: (file: string, text: string) => void;
  /** moves to the Trash (shell.trashItem) */
  trash: (file: string) => Promise<void>;
  /** the question: true for "Move to Trash" */
  ask: (oldCopy: string) => Promise<boolean>;
  /** tells the person the move failed and how to do it themselves */
  tellMoveFailed: (oldCopy: string) => Promise<void>;
}

/** "/Applications/BSV Browser.app/Contents/MacOS/BSV Browser" → "/Applications/BSV Browser.app" */
export function bundleOf(exePath: string): string {
  return path.resolve(exePath, '..', '..', '..');
}

/** A string value from an XML Info.plist (electron-builder writes XML); undefined if not there. */
export function plistString(xml: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<key>${escaped}</key>\\s*<string>([^<]*)</string>`).exec(xml);
  return match ? match[1].trim() : undefined;
}

/** -1, 0 or 1 for dotted versions ("3.3.1" < "3.4.0" < "3.10.0"); anything after "-" is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split('-')[0].split('.').map(part => Number.parseInt(part, 10) || 0);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

function readKept(deps: OldCopyDeps): string[] {
  try {
    const parsed = JSON.parse(deps.readText(path.join(deps.userDataDir, OFFER_STATE_FILE)));
    return Array.isArray(parsed?.kept) ? parsed.kept.filter((entry: unknown) => typeof entry === 'string') : [];
  } catch { return []; }
}

function remember(deps: OldCopyDeps, kept: string[]): void {
  try { deps.writeText(path.join(deps.userDataDir, OFFER_STATE_FILE), JSON.stringify({ kept })); } catch { /* asks again next time */ }
}

/** The older copies to offer to move, most likely first. Empty when there is nothing to do. */
export function findOldCopies(deps: OldCopyDeps): string[] {
  if (deps.platform !== 'darwin' || !deps.isPackaged) return [];
  if (CASKROOMS.some(dir => deps.exists(dir))) return [];
  const running = bundleOf(deps.exePath);
  const folders = ['/Applications', path.join(deps.homeDir, 'Applications')];
  // Only an installed copy may offer to remove the other one.
  if (!folders.includes(path.dirname(running))) return [];
  const kept = readKept(deps);
  const candidates = folders.map(folder => path.join(folder, OLD_BUNDLE_NAME));
  return candidates.filter(candidate => {
    if (candidate === running || kept.includes(candidate) || !deps.exists(candidate)) return false;
    try {
      const xml = deps.readText(path.join(candidate, 'Contents', 'Info.plist'));
      const id = plistString(xml, 'CFBundleIdentifier');
      const version = plistString(xml, 'CFBundleShortVersionString');
      return id === BUNDLE_ID && !!version && compareVersions(version, deps.version) < 0;
    } catch { return false; }
  });
}

/**
 * Asks about each older copy, once. Returns what happened, for the log and tests. Never throws.
 */
export async function offerToTrashOldCopies(deps: OldCopyDeps): Promise<Array<{ copy: string; outcome: 'trashed' | 'kept' | 'failed' }>> {
  const results: Array<{ copy: string; outcome: 'trashed' | 'kept' | 'failed' }> = [];
  let copies: string[];
  try { copies = findOldCopies(deps); } catch (error) { console.warn('[old-copy] check failed:', error); return results; }
  for (const copy of copies) {
    let move = false;
    try { move = await deps.ask(copy); } catch (error) { console.warn('[old-copy] could not ask:', error); return results; }
    if (!move) {
      remember(deps, [...readKept(deps), copy]);
      results.push({ copy, outcome: 'kept' });
      continue;
    }
    try {
      await deps.trash(copy);
      console.log(`[old-copy] moved ${copy} to the Trash`);
      results.push({ copy, outcome: 'trashed' });
    } catch (error) {
      console.warn(`[old-copy] could not move ${copy} to the Trash:`, error);
      // Not remembered: it asks again next time, in case the person fixes the permission.
      try { await deps.tellMoveFailed(copy); } catch { /* nothing more to do */ }
      results.push({ copy, outcome: 'failed' });
    }
  }
  return results;
}

/** The real wiring: Electron's app, shell, dialog and fs. `getWindow` parents the dialogs. */
export function createOldCopyOffer(options: { getWindow: () => Electron.BrowserWindow | null }): () => Promise<void> {
  let done = false;
  let running = false;
  return async () => {
    if (done || running) return;
    // Only to a window the person can see: after a hidden start (login item) it waits until the
    // window shows, and the next report from the page tries again.
    const win = options.getWindow();
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    running = true;
    try {
      await offer();
      done = true;
    } finally {
      running = false;
    }
  };

  async function offer (): Promise<void> {
    const [{ app, dialog, shell }, fs, os] = await Promise.all([import('electron'), import('fs'), import('os')]);
    const parent = () => { const win = options.getWindow(); return win && !win.isDestroyed() ? win : undefined; };
    const show = (opts: Electron.MessageBoxOptions) => { const win = parent(); return win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts); };
    await offerToTrashOldCopies({
      platform: process.platform,
      isPackaged: app.isPackaged,
      version: app.getVersion(),
      exePath: app.getPath('exe'),
      homeDir: os.homedir(),
      userDataDir: app.getPath('userData'),
      exists: file => fs.existsSync(file),
      readText: file => fs.readFileSync(file, 'utf8'),
      writeText: (file, text) => fs.writeFileSync(file, text),
      trash: file => shell.trashItem(file),
      ask: async copy => (await show({
        type: 'question',
        buttons: ['Move to Trash', 'Keep'],
        defaultId: 0,
        cancelId: 1,
        message: 'Move the old BSV-Desktop app to the Trash?',
        detail: `BSV Desktop is now BSV Browser, and an older copy is still installed:\n${copy}\n\n`
          + "Both copies open the same wallet, and the older one doesn't know this version's changes to it. "
          + 'Your wallet, settings and data stay as they are. You can put the old copy back from the Trash.',
      })).response === 0,
      tellMoveFailed: async copy => { await show({
        type: 'warning',
        buttons: ['Close'],
        message: "The old app wasn't moved",
        detail: `Drag it from Applications to the Trash yourself:\n${copy}`,
      }); },
    });
  }
}
