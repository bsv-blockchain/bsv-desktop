import { app, BrowserWindow, session } from 'electron';
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const origin = 'http://127.0.0.1:17465';
let issuerWindow: BrowserWindow | undefined;

function privatePath(path: string, directory: boolean): boolean {
  const info = lstatSync(path);
  return (directory ? info.isDirectory() : info.isFile()) &&
    (info.mode & 0o077) === 0 && info.uid === process.getuid?.();
}

/** The private workspace owns both the pairing and the reloadable regtest wallet. */
export function issuerPairing(work: string, file: string) {
  const root = realpathSync(work);
  const resolved = realpathSync(file);
  if (!privatePath(root, true) || !resolved.startsWith(root + '/') ||
      !resolved.endsWith('/Issuer.url') || !privatePath(file, false)) {
    throw Error('Expected a private regtest pairing file in the QA workspace.');
  }
  const url = readFileSync(file, 'utf8').trim();
  if (!/^http:\/\/127\.0\.0\.1:17465\/Issuer\.html#[a-f0-9]{64}$/.test(url)) {
    throw Error('Invalid issuer pairing.');
  }
  const data = join(root, 'bsv-desktop-regtest');
  mkdirSync(data, { recursive: true, mode: 0o700 });
  if (!privatePath(data, true)) throw Error('Expected a private regtest profile.');
  return { data, url };
}

export function issuerRequestAllowed(url: string, method: string, ttn = false) {
  if (!url.startsWith(origin + '/')) return false;
  const target = new URL(url);
  if (target.origin !== origin || target.username || target.password || target.search) return false;
  if (method === 'GET') {
    if (ttn && /^\/epic-overlay\/observed\/[a-f0-9]{64}$/.test(target.pathname)) return true;
    return /^\/(Issuer\.(html|js)|epic-overlay\/(network|live\/[a-f0-9]{64}\/\d+|spender\/[a-f0-9]{64}))$/.test(target.pathname);
  }
  return method === 'POST' && /^\/(chain|epic-overlay\/(lookup|submit))$/.test(target.pathname);
}

export async function startRegtestIssuer(isDev: boolean) {
  const { EPIC_ISSUER_PAIR_FILE: file, WALLET_WORK: work } = process.env;
  if (!isDev || app.isPackaged || !work || !file) throw Error('A source QA run is required.');
  const { data, url } = issuerPairing(work, file);
  app.setPath('userData', data);
  app.setPath('sessionData', data);
  if (!app.requestSingleInstanceLock()) throw Error('Issuer is already open.');
  await app.whenReady();
  const ttn = process.env.EPIC_QA_NETWORK === 'ttn';
  const isolated = session.fromPartition(ttn ? 'epic-ttn-issuer' : 'persist:epic-regtest-issuer');
  await isolated.setProxy({ mode: 'direct' });
  isolated.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', event => event.preventDefault());
  isolated.webRequest.onBeforeRequest(({ url, method }, reply) => {
    reply({ cancel: !issuerRequestAllowed(url, method, ttn) });
  });
  issuerWindow = new BrowserWindow({
    title: ttn ? 'BSV Desktop · TTN test wallet' : 'BSV Desktop · EPIC regtest issuer',
    width: 790, height: 865, minWidth: 380, minHeight: 500,
    backgroundColor: '#141414',
    webPreferences: { session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true }
  });
  issuerWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  issuerWindow.webContents.on('will-navigate', event => event.preventDefault());
  issuerWindow.webContents.on('will-redirect', event => event.preventDefault());
  issuerWindow.on('closed', () => {
    issuerWindow = undefined;
    app.quit();
  });
  await issuerWindow.loadURL(url);
}
