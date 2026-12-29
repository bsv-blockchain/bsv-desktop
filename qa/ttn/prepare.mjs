// Run only against a disposable source projection in the wallet QA workspace.
import { appendFileSync, copyFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const work = realpathSync(process.env.WALLET_WORK);
const origin = process.env.STUDIO;
const url = new URL(origin);
if (url.origin !== origin || url.protocol !== 'https:' || url.port || !url.hostname.includes('.'))
  throw Error('Provide one canonical HTTPS staging origin.');
if (process.cwd() !== join(work, 'app') || existsSync('.git'))
  throw Error('Prepare a private source projection in WALLET_WORK/app.');
const name = 'BSV Desktop TTN';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.main = 'dist-electron/qa.js';
pkg.build.appId = 'com.bsvblockchain.bsvdesktop.ttnqa';
pkg.build.productName = name;
pkg.build.publish = null;
pkg.build.npmRebuild = false;
pkg.build.mac.identity = null;
pkg.build.mac.extendInfo.CFBundleDisplayName = name;
pkg.build.mac.extendInfo.CFBundleName = name;
pkg.build.mac.extraResources = []; // No phone-copy helper in the paired desktop trial.
writeFileSync('package.json', JSON.stringify(pkg, null, 2));
const receipts = process.env.TTN_RECEIPTS === '1';
writeFileSync('electron/ttnPackage.ts',
  'export const ttnStudioOrigin = ' + JSON.stringify(origin) + ';\n' +
  'export const ttnReceipts = ' + receipts + ';\n');
copyFileSync('qa/ttn/main.ts', 'electron/qa.ts');
copyFileSync('qa/ttn/transport.ts', 'electron/transport.ts');
copyFileSync('qa/ttn/updater.cjs', 'electron/updater.cjs');
appendFileSync('electron/preload.ts', '\n' + readFileSync('qa/ttn/preload.ts', 'utf8'));
if (receipts) {
  appendFileSync('electron/preload.ts',
    "\ncontextBridge.exposeInMainWorld('ttnCheckDeposit', (coin: unknown) => ipcRenderer.invoke('ttn:deposit', coin));\n");
}
