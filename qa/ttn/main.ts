// QA entry point only. Installed releases always start dist-electron/main.js.
import { app, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bridgeRequest } from './transport.js';
import { ttnStudioOrigin } from './ttnPackage.js';

if (!app.isPackaged || !ttnStudioOrigin || process.env.NODE_ENV === 'development')
  throw Error('Start the packaged TTN wallet.');
const work = process.env.WALLET_WORK;
if (!work || !path.isAbsolute(work) || !fs.existsSync(path.join(work, 'ttn-profile-ready')))
  throw Error('Use a prepared private TTN workspace.');
const profile = path.join(work, 'profile');
const boot = JSON.parse(fs.readFileSync(path.join(profile, 'boot-config.json'), 'utf8'));
if (fs.lstatSync(profile).isSymbolicLink() || !boot.hasVault || boot.network !== 'ttn' || boot.useRemoteStorage)
  throw Error('Open a local TTN test profile.');
process.env.BSV_DESKTOP_USER_DATA = profile;
const page = pathToFileURL(path.join(app.getAppPath(), 'dist', 'index.html')).href;
// Capture Node's client before Wallet Toolbox switches to the app's proxy.
const direct = globalThis.fetch;
ipcMain.handle('ttn:post', async (event, route, data, topics) => {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame.url.split('#')[0] !== page) throw Error('Invalid TTN caller.');
  const { url, body, headers } = bridgeRequest(route, data, topics);
  const response = await direct(url, {
    method: 'POST', headers, body, credentials: 'omit', redirect: 'error',
    signal: AbortSignal.timeout(45_000)
  });
  return { status: response.status, body: await response.text() };
});
await import('./main.js');
