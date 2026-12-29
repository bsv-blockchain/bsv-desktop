import type { WalletNetwork } from '../../src/lib/networkConfig';

import { ttnStudioOrigin } from '../../electron/ttnPackage';

export const colorTrial = import.meta.env?.DEV === true || !!ttnStudioOrigin;
export const studioHost = ttnStudioOrigin ? new URL(ttnStudioOrigin).host : undefined;
// Native transfers have a separate permission scope. EPIC invoices, issuance
// and inventory keep color.local. This is never added to HTTP bridge origins.
export const nativeTransferHost = 'transfer.color.local';
export function isNativeTtnSpend(chain: WalletNetwork, request?: {originator?: string; description?: string}) {
  return !!studioHost && isTtnColorBridgeEnabled(chain) &&
    request?.originator === nativeTransferHost && request.description === 'Send TTN 1Color units';
}

export function isTrialTransferHost(app?: string): boolean {
  return !!studioHost && (app === studioHost || app === nativeTransferHost);
}

export const COLOR_TTN_BRIDGE = '/color-ttn';

/** Keep the ordinary SHIP provider on every other network, including after switching profiles. */
export function isTtnColorBridgeEnabled(chain: WalletNetwork): boolean {
  return (import.meta.env?.DEV === true || !!ttnStudioOrigin) && import.meta.env.VITE_COLOR_TTN === '1' && chain === 'ttn';
}

/** EPIC token invoices opt in separately from ordinary TTN 1Color transfers. */
export function isEpicColorBridgeEnabled(chain: WalletNetwork): boolean {
  return isTtnColorBridgeEnabled(chain) && import.meta.env.VITE_EPIC_TTN === '1';
}

// The packaged QA renderer loads from file://. Its isolated preload forwards
// the same requests to the fixed, local operator services in the main process.
export const colorFetch: typeof fetch = async (route, init) => {
  if (!ttnStudioOrigin) return fetch(route, init);
  const post = (window as any).ttnPost;
  if (typeof route !== 'string' || init?.method !== 'POST' || !post) throw Error('Expected a TTN request.');
  init.signal?.throwIfAborted();
  const topics = new Headers(init.headers).get('X-Topics') ?? undefined;
  const response = await post(route, init.body, topics);
  return new Response(response.body, { status: response.status });
};

// The operator endpoint is selected by the wallet host. No credentials, URLs or
// arbitrary headers from an invoice are passed through to either service.
export const epicColorFetch: typeof fetch = async (path, init) => {
  if (
    typeof path !== 'string' ||
    !/^\/(lookup|issue|settle|status)$/.test(path) ||
    init?.method?.toUpperCase() !== 'POST' ||
    typeof init.body !== 'string'
  ) {
    throw Error('Expected a TTN token invoice request.');
  }
  return colorFetch('/epic-color-ttn' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: init.body,
    signal: init.signal ?? AbortSignal.timeout(30_000),
    credentials: 'omit',
    redirect: 'error',
  });
};
