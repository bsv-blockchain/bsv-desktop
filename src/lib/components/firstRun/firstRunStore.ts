import { Utils } from '@bsv/sdk'
import { tourSeenKey } from '../tour/autoTour'

/**
 * The first-run welcome: shown once, full window, to a new wallet on its default profile.
 * It replaces the tour starting by itself; the welcome's last step offers the tour instead.
 *
 * Remembered per profile in localStorage, like the tour. A wallet whose profile has already
 * seen the tour (anyone from before the welcome existed) is not shown it either.
 */
export function firstRunSeenKey(profileId: number[]): string {
  return `firstRunSeen_${Utils.toBase64(profileId)}`
}

export function markFirstRunSeen(profileId: number[], storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    const now = new Date().toISOString()
    storage.setItem(firstRunSeenKey(profileId), now)
    // The welcome stands in for the tour's own first start.
    storage.setItem(tourSeenKey(profileId), now)
  } catch { /* private mode / blocked storage */ }
}

export function shouldShowFirstRun({ balance, loading, profileId, defaultProfile, storage = localStorage }: {
  balance: number | null
  loading: boolean
  profileId: number[] | null | undefined
  defaultProfile: boolean
  storage?: Pick<Storage, 'getItem'>
}): boolean {
  if (loading || balance !== 0 || !profileId?.length || !defaultProfile) return false
  // Without storage we can't remember it was shown, so don't show it on every launch.
  try {
    return storage.getItem(firstRunSeenKey(profileId)) === null && storage.getItem(tourSeenKey(profileId)) === null
  } catch { return false }
}

/* Opening it on demand (the wallet's first load, or "Show welcome" in Settings). */
const listeners = new Set<() => void>()

export function openFirstRun(): void {
  listeners.forEach(listener => listener())
}

export function onOpenFirstRun(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/*
 * A wallet just created on the Greeter's "create" path: the welcome then opens on the
 * Celebration check ("Your wallet is ready") instead of the logo. Held in memory for this
 * launch, and taken once, so the welcome opened later from Settings doesn't celebrate.
 */
let walletCreated = false

export function markWalletCreated(): void {
  walletCreated = true
}

export function takeWalletCreated(): boolean {
  const created = walletCreated
  walletCreated = false
  return created
}
