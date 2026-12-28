import type { WalletNetwork } from '../../src/lib/networkConfig'

export const COLOR_TTN_BRIDGE = 'http://127.0.0.1:33281'

/** Keep the ordinary SHIP provider on every other network, including after switching profiles. */
export function isTtnColorBridgeEnabled (chain: WalletNetwork): boolean {
  return import.meta.env?.DEV === true && import.meta.env.VITE_COLOR_TTN === '1' && chain === 'ttn'
}
