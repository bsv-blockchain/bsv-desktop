import type { WalletNetwork } from '../../src/lib/networkConfig';

export const COLOR_TTN_BRIDGE = '/color-ttn';

/** Keep the ordinary SHIP provider on every other network, including after switching profiles. */
export function isTtnColorBridgeEnabled(chain: WalletNetwork): boolean {
  return import.meta.env?.DEV === true && import.meta.env.VITE_COLOR_TTN === '1' && chain === 'ttn';
}

/** EPIC token invoices opt in separately from ordinary TTN 1Color transfers. */
export function isEpicColorBridgeEnabled(chain: WalletNetwork): boolean {
  return isTtnColorBridgeEnabled(chain) && import.meta.env.VITE_EPIC_TTN === '1';
}

// The operator endpoint is selected by the dev server. No credentials, URLs or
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
  return fetch('/epic-color-ttn' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: init.body,
    signal: init.signal ?? AbortSignal.timeout(30_000),
    credentials: 'omit',
    redirect: 'error',
  });
};
