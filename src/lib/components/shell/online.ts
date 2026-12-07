/**
 * Connection state for the offline banner (after BSV Browser's OfflineBanner): `navigator.onLine`
 * and the window's online/offline events. Going offline shows the banner; coming back shows
 * "Back online" for {@link BACK_ONLINE_MS}, then nothing.
 */
export type BannerState = 'online' | 'offline' | 'back-online'

export const BACK_ONLINE_MS = 3000

/** The next banner state when the connection changes. */
export function nextBannerState(current: BannerState, online: boolean): BannerState {
  if (!online) return 'offline'
  return current === 'offline' ? 'back-online' : current
}

export function initialBannerState(onLine: boolean | undefined = typeof navigator === 'undefined' ? true : navigator.onLine): BannerState {
  // Unknown counts as online: only say so once the system says there's no connection.
  return onLine === false ? 'offline' : 'online'
}
