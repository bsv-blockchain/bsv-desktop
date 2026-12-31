import express, { Request, Response } from 'express';
import cors from 'cors';
import { ttnStudioOrigin } from './ttnPackage.js';
import { app as electronApp, BrowserWindow } from 'electron';
import { Server } from 'https';
import https from 'https';
import { generateSelfSignedCert, ensureCertTrusted, HTTPS_BRIDGE_PORT, HTTP_BRIDGE_PORT } from './sslCert.js';
import { HTTP_JSON_BODY_LIMIT } from './httpLimits.js';
import { BRIDGE_PAUSED_CODE, bridgePauseGuard, isBridgePaused, onBridgePausedChange, writePausedRefusal } from './bridgeControl.js';

interface HttpRequestEvent {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string;
  request_id: number;
}

interface HttpResponseEvent {
  request_id: number;
  status: number;
  body: string;
}

interface PendingRequest {
  resolve: (response: HttpResponseEvent) => void;
  reject: (error: Error) => void;
}

let requestIdCounter = 1;
const pendingRequests = new Map<number, PendingRequest>();

function failAllPendingRequests(reason: string): void {
  if (pendingRequests.size === 0) return;
  console.error(`[HTTP] failing ${pendingRequests.size} pending request(s): ${reason}`);
  const error = new Error(reason);
  for (const pending of pendingRequests.values()) {
    pending.reject(error);
  }
  pendingRequests.clear();
}

/**
 * Pausing apps (bridgeControl.ts) also ends the requests already waiting on the page, such as a
 * permission prompt: each gets the paused refusal, and the page drops its prompt.
 */
function cancelPendingForPause(mainWindow: BrowserWindow): void {
  if (pendingRequests.size === 0) return;
  const ids = [...pendingRequests.keys()];
  failAllPendingRequests(`${BRIDGE_PAUSED_CODE}: apps were paused`);
  try {
    if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      for (const request_id of ids) {
        mainWindow.webContents.send('http-request-cancelled', { request_id, reason: BRIDGE_PAUSED_CODE });
      }
    }
  } catch (err) {
    console.warn('[HTTP] failed to tell the page about paused requests:', err);
  }
}

/** The asking site, for the locked approval popup: the host from Origin (or the originator header). */
export function requestSite(headers: Record<string, string>): string {
  const raw = headers.origin || headers.originator || '';
  try { return new URL(raw).host || raw.slice(0, 200); } catch { return raw.slice(0, 200); }
}

function setCorsHeaders(res: Response): void {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Allow-Methods', '*');
  res.header('Access-Control-Expose-Headers', '*');
  res.header('Access-Control-Allow-Private-Network', 'true');
}

function canWriteResponse(res: Response): boolean {
  return !res.writableEnded && !res.destroyed && res.writable;
}

/**
 * A local port the wallet bridge needs was already taken.
 *
 * Carries the port so the caller can say which one, rather than failing with a
 * bare EADDRINUSE the user cannot act on.
 */
export class PortInUseError extends Error {
  constructor(public readonly port: number) {
    super(
      `Port ${port} is already in use. BSV Browser needs ports ${HTTPS_BRIDGE_PORT} and ${HTTP_BRIDGE_PORT} on `
      + '127.0.0.1 to connect apps to your wallet. Another copy of BSV Browser '
      + 'or other software is usually using the port. Close it, then restart BSV Browser.'
    );
    this.name = 'PortInUseError';
  }
}

export async function startHttpServer(mainWindow: BrowserWindow): Promise<() => Promise<void>> {
  const app = express();
  if (ttnStudioOrigin) {
    // Isolated packaged staging only. Never accept the originator fallback.
    app.use((req, res, next) => {
      if (req.headers.origin !== ttnStudioOrigin) {
        res.sendStatus(403);
        return;
      }
      next();
    });
  }

  // Private Network Access header on ALL responses (must be before cors middleware)
  app.use((_req: Request, res: Response, next) => {
    res.header('Access-Control-Allow-Private-Network', 'true');
    next();
  });

  // Enable CORS with all permissive settings
  app.use(cors({
    origin: '*',
    methods: '*',
    allowedHeaders: '*',
    exposedHeaders: '*',
    credentials: false,
    preflightContinue: true
  }));

  // Apps paused (bridgeControl.ts): refuse before reading the body; the ports stay open.
  app.use(bridgePauseGuard());

  // Parse JSON bodies. Large AtomicBEEF (`tx`) bodies as JSON byte arrays fit.
  app.use(express.json({ limit: HTTP_JSON_BODY_LIMIT }));
  app.use(express.text({ type: '*/*', limit: HTTP_JSON_BODY_LIMIT }));

  // Handle OPTIONS for all routes (runs after cors middleware with preflightContinue)
  app.options('*', (_req: Request, res: Response) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', '*');
    res.header('Access-Control-Allow-Methods', '*');
    res.header('Access-Control-Expose-Headers', '*');
    res.header('Access-Control-Allow-Private-Network', 'true');
    res.sendStatus(200);
  });

  // Serve manifest.json
  app.get('/manifest.json', (_req: Request, res: Response) => {
    const manifest = {
      "short_name": "BSV Browser",
      "name": "BSV Browser",
      "icons": [
        {
          "src": "favicon.ico",
          "sizes": "64x64 32x32 24x24 16x16",
          "type": "image/x-icon"
        }
      ],
      "start_url": ".",
      "display": "standalone",
      "theme_color": "#000000",
      "background_color": "#ffffff",
      "babbage": {
        "trust": {
          "name": "BSV Browser",
          "note": "Allows basic payments between counterparties",
          "icon": "https://localhost:2121/favicon.ico",
          "publicKey": "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        }
      }
    };
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Content-Type', 'application/json');
    res.json(manifest);
  });

  // Listen for responses from renderer
  mainWindow.webContents.on('ipc-message', (_event, channel, response) => {
    if (channel === 'http-response') {
      const typedResponse = response as HttpResponseEvent;
      const pending = pendingRequests.get(typedResponse.request_id);
      if (pending) {
        pending.resolve(typedResponse);
        pendingRequests.delete(typedResponse.request_id);
      }
    }
  });

  // Fail in-flight bridge waits when the renderer can no longer answer.
  // Permission prompts may wait indefinitely while healthy; dead sessions must not.
  const onRendererUnavailable = (reason: string) => {
    failAllPendingRequests(`WALLET_BRIDGE_UNAVAILABLE: ${reason}`);
  };

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    onRendererUnavailable(`renderer process gone (${details.reason})`);
  });

  // Full reloads drop in-flight IPC handlers; settle waits rather than hang forever.
  mainWindow.webContents.on('did-start-loading', () => {
    onRendererUnavailable('renderer reloading');
  });

  mainWindow.webContents.on('destroyed', () => {
    onRendererUnavailable('webContents destroyed');
  });

  mainWindow.on('closed', () => {
    onRendererUnavailable('window closed');
  });

  const stopPauseListener = onBridgePausedChange((paused) => {
    if (paused) cancelPendingForPause(mainWindow);
  });

  // Handle all HTTP requests
  app.all('*', async (req: Request, res: Response) => {
    const request_id = requestIdCounter++;
    try {
      console.log(`[HTTP] ${req.method} ${req.path} → renderer (request_id: ${request_id})`);

      // Convert headers to simple object
      const headers: Record<string, string> = {};
      Object.entries(req.headers).forEach(([key, value]) => {
        if (typeof value === 'string') {
          headers[key] = value;
        } else if (Array.isArray(value)) {
          headers[key] = value[0];
        }
      });

      // Get body as string
      let body = '';
      if (typeof req.body === 'string') {
        body = req.body;
      } else if (req.body) {
        body = JSON.stringify(req.body);
      }

      // Refuse wallet methods while the vault is locked (cold-start gate).
      try {
        const vault = await import('./vault.js');
        // While the app is in the background the approval popup offers Touch ID and the request
        // waits for the wallet to open (approvalPanel.ts); otherwise it's refused as before.
        const held = vault.hasVaultFile() && !vault.isUnlocked()
          ? await (await import('./approvalPanel.js')).approvalPanel()?.holdLockedRequest(requestSite(headers)) ?? false
          : true;
        if (!held || (vault.hasVaultFile() && !vault.isUnlocked())) {
          setCorsHeaders(res);
          res.status(503).send(JSON.stringify({
            status: 'error',
            code: 'WALLET_LOCKED',
            description: 'Wallet vault is locked. Unlock BSV Browser and try again.',
          }));
          return;
        }
      } catch (e) {
        console.warn('[HTTP] vault lock check failed:', e);
      }

      // Paused while the body was being read: still refuse.
      if (isBridgePaused()) {
        writePausedRefusal(res);
        return;
      }

      if (mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
        throw new Error('WALLET_BRIDGE_UNAVAILABLE: window is not available');
      }

      const requestEvent: HttpRequestEvent = {
        method: req.method,
        path: req.path,
        headers,
        body,
        request_id
      };

      // Wait until the renderer answers, the HTTP client disconnects, or the bridge dies.
      // No short timeout: a visible permission prompt is a legitimate pending state.
      const responsePromise = new Promise<HttpResponseEvent>((resolve, reject) => {
        pendingRequests.set(request_id, { resolve, reject });

        // req "close" also fires after a normal completed response — only treat as
        // abandon when we never finished writing and the entry is still pending.
        const onClientGone = () => {
          if (!pendingRequests.has(request_id)) return;
          if (res.writableEnded) return;
          console.warn(`[HTTP] client disconnected (request_id: ${request_id})`);
          pendingRequests.delete(request_id);
          reject(new Error('CLIENT_DISCONNECTED: HTTP client closed the connection'));

          // Tell the renderer to dismiss permission UI for this abandoned call.
          try {
            if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
              mainWindow.webContents.send('http-request-cancelled', {
                request_id,
                reason: 'CLIENT_DISCONNECTED',
              });
            }
          } catch (err) {
            console.warn('[HTTP] failed to notify renderer of client disconnect:', err);
          }
        };
        req.on('close', onClientGone);
      });

      // Send to renderer
      mainWindow.webContents.send('http-request', requestEvent);

      // Wait for response
      const httpResponse = await responsePromise;

      if (!canWriteResponse(res)) {
        console.warn(`[HTTP] dropping response — client already gone (request_id: ${request_id})`);
        return;
      }

      // Send response back to HTTP client
      setCorsHeaders(res);
      res.status(httpResponse.status).send(httpResponse.body);
    } catch (error) {
      console.error('Error handling HTTP request:', error);
      // Client already left (or response already finished) — nothing useful to write.
      if (!canWriteResponse(res)) {
        return;
      }
      setCorsHeaders(res);
      const message = error instanceof Error ? error.message : String(error);
      const isBridgeUnavailable = message.includes('WALLET_BRIDGE_UNAVAILABLE');
      const isClientDisconnected = message.includes('CLIENT_DISCONNECTED');
      if (isClientDisconnected) {
        // Connection is gone; avoid racing a write. canWriteResponse should usually
        // have short-circuited, but keep this path defensive.
        return;
      }
      if (message.includes(BRIDGE_PAUSED_CODE)) {
        writePausedRefusal(res);
        return;
      }
      res.status(isBridgeUnavailable ? 503 : 500).send(JSON.stringify({
        status: 'error',
        code: isBridgeUnavailable ? 'WALLET_BRIDGE_UNAVAILABLE' : 'HTTP_BRIDGE_ERROR',
        description: message,
      }));
    }
  });

  // Generate self-signed certificate
  const { cert, key, certPath } = await generateSelfSignedCert();

  // Start HTTPS server (2121) + HTTP fallback (3321)
  const server: Server = await new Promise((resolve, reject) => {
    const srv = https.createServer({ cert, key }, app);

    // A port conflict used to call process.exit(1), killing the app instantly
    // with nothing on screen — the user just saw BSV Browser fail to open. That
    // is a realistic scenario on managed machines, where security agents and
    // other software claim unusual ports, and 2121 is a common alternate FTP
    // port. Reject with something explanatory and let the caller decide.
    const failWith = (port: number, error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        reject(new PortInUseError(port));
        return;
      }
      reject(error);
    };

    srv.on('error', (error: NodeJS.ErrnoException) => failWith(HTTPS_BRIDGE_PORT, error));

    srv.listen(HTTPS_BRIDGE_PORT, '127.0.0.1', () => {
      console.log(`HTTPS server listening on https://127.0.0.1:${HTTPS_BRIDGE_PORT}`);

      // The HTTP fallback needs the same treatment; its listen error was
      // previously unhandled entirely.
      const httpServer = app.listen(HTTP_BRIDGE_PORT, '127.0.0.1', () => {
        console.log(`HTTP server listening on http://127.0.0.1:${HTTP_BRIDGE_PORT}`);
        resolve(srv);
      });

      httpServer.on('error', (error: NodeJS.ErrnoException) => {
        srv.close();
        failWith(HTTP_BRIDGE_PORT, error);
      });
    });
  });

  // Prompt the user to trust the certificate, once the main window is on screen.
  //
  // Deliberately not awaited: the servers are already listening, and startup
  // must not block on a dialog the user may leave sitting there. Trusting the
  // certificate affects whether clients accept the HTTPS endpoint, not whether
  // it comes up.
  // Dev and test runs with a throwaway home folder (no login keychain) skip it:
  // BSV_DESKTOP_SKIP_CERT_TRUST=1, never read by an installed app.
  if (ttnStudioOrigin || (!electronApp.isPackaged && process.env.BSV_DESKTOP_SKIP_CERT_TRUST === '1')) {
    console.log('Certificate trust skipped (BSV_DESKTOP_SKIP_CERT_TRUST)');
  } else void ensureCertTrusted(certPath, mainWindow).catch((error) => {
    console.error('Certificate trust check failed:', error);
  });

  // Return cleanup function
  return async () => {
    stopPauseListener();
    failAllPendingRequests('WALLET_BRIDGE_UNAVAILABLE: HTTP server shutting down');
    return new Promise<void>((resolve) => {
      server.close(() => {
        console.log('HTTPS server closed');
        resolve();
      });
    });
  };
}
