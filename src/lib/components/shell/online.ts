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

/** How long "Try again" waits for an answer before calling it still offline. */
export const CONNECTION_CHECK_TIMEOUT_MS = 5000

/**
 * "Try again": asks a server that is always up whether it can be reached. A reply of any kind
 * (even an error page) means the connection works; only a failed or timed-out request doesn't.
 */
export async function checkConnection(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = CONNECTION_CHECK_TIMEOUT_MS): Promise<boolean> {
  const controller = typeof AbortController === 'undefined' ? undefined : new AbortController()
  const timer = setTimeout(() => controller?.abort(), timeoutMs)
  try {
    await fetchImpl(url, { method: 'GET', cache: 'no-store', signal: controller?.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
