/**
 * Pause apps: one switch that stops every BSV app from reaching the wallet through the local
 * bridge (httpServer.ts, ports 2121 and 3321), like 1Password's browser-integration switch.
 *
 * While paused the bridge keeps listening (so nothing else can take its ports) but answers every
 * app request with HTTP 503 and ERR_WALLET_PAUSED, without passing it to the page. Only CORS
 * preflights (so a browser app can read the refusal) and the static /manifest.json still answer.
 * Requests already waiting for the page (a permission prompt) are cancelled when pausing.
 *
 * Not saved: every start of the app resumes. A wallet that silently refuses every app after a
 * restart, with nobody remembering why, is the worse failure.
 *
 * Changed from the tray menu (tray.ts) and from Settings (IPC below); both see the change.
 */
import type { NextFunction, Request, Response } from 'express';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

export const BRIDGE_PAUSED_CODE = 'ERR_WALLET_PAUSED';
export const BRIDGE_PAUSED_DESCRIPTION = 'The wallet is paused. Open BSV Browser to resume.';

/** The refusal body, in the shape the bridge already uses for its own errors (plus `message`, which most clients read). */
export const BRIDGE_PAUSED_BODY = Object.freeze({
  status: 'error',
  code: BRIDGE_PAUSED_CODE,
  description: BRIDGE_PAUSED_DESCRIPTION,
  message: BRIDGE_PAUSED_DESCRIPTION,
});

// Starts resumed on every launch (see above).
let paused = false;
const listeners = new Set<(paused: boolean) => void>();

export function isBridgePaused(): boolean {
  return paused;
}

export function setBridgePaused(next: boolean): void {
  const value = next === true;
  if (value === paused) return;
  paused = value;
  console.log(`[bridge] apps ${paused ? 'paused' : 'resumed'}`);
  for (const listener of [...listeners]) {
    try { listener(paused); } catch (error) { console.warn('[bridge] paused listener failed:', error); }
  }
}

/** Called on every change with the new state. Returns the unsubscribe. */
export function onBridgePausedChange(cb: (paused: boolean) => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** What still answers while paused: preflights (so the app can read the refusal) and the static manifest. */
export function isExemptWhilePaused(method: string, path: string): boolean {
  if (method === 'OPTIONS') return true;
  return method === 'GET' && path === '/manifest.json';
}

export function writePausedRefusal(res: Response): void {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Allow-Methods', '*');
  res.header('Access-Control-Expose-Headers', '*');
  res.header('Access-Control-Allow-Private-Network', 'true');
  res.header('Content-Type', 'application/json');
  res.status(503).send(JSON.stringify(BRIDGE_PAUSED_BODY));
}

/**
 * Express middleware: refuses app requests while paused. Mount it before the body parsers, so a
 * paused bridge doesn't read large bodies it will refuse anyway.
 */
export function bridgePauseGuard(isPaused: () => boolean = isBridgePaused) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isPaused() && !isExemptWhilePaused(req.method, req.path)) {
      writePausedRefusal(res);
      return;
    }
    next();
  };
}

/** Only the main window's top frame may read or change the switch. */
function fromMainWindow(event: IpcMainInvokeEvent, getMainWindow: () => BrowserWindow | null): boolean {
  const win = getMainWindow();
  return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame;
}

/**
 * `bridge:get-paused`, `bridge:set-paused` and the `bridge:paused-changed` event to the page
 * (sent on every change, from here or from the tray).
 */
export function registerBridgeControlIpc(options: { ipcMain: Pick<IpcMain, 'handle'>; getMainWindow: () => BrowserWindow | null }): () => void {
  const { ipcMain, getMainWindow } = options;
  ipcMain.handle('bridge:get-paused', (event) => {
    if (!fromMainWindow(event, getMainWindow)) throw new Error('Untrusted bridge caller');
    return isBridgePaused();
  });
  ipcMain.handle('bridge:set-paused', (event, next: unknown) => {
    if (!fromMainWindow(event, getMainWindow)) throw new Error('Untrusted bridge caller');
    if (typeof next !== 'boolean') throw new Error('bridge:set-paused needs true or false');
    setBridgePaused(next);
    return isBridgePaused();
  });
  return onBridgePausedChange((value) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('bridge:paused-changed', value);
  });
}

/** Test helper. */
export function _resetBridgeControlForTests(): void {
  paused = false;
  listeners.clear();
}
