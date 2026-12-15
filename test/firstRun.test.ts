import { describe, it, expect, vi } from 'vitest'
import { firstRunSeenKey, markFirstRunSeen, onOpenFirstRun, openFirstRun, shouldShowFirstRun } from '../src/lib/components/firstRun/firstRunStore'
import { markTourSeen, tourSeenKey } from '../src/lib/components/tour/autoTour'

function memory() {
  const map = new Map<string, string>()
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } }
}

describe('first-run welcome', () => {
  const profileId = [1, 2, 3]
  const ready = { balance: 0, loading: false, profileId, defaultProfile: true }

  it('keys by base64 profile id', () => {
    expect(firstRunSeenKey(profileId)).toBe('firstRunSeen_AQID')
  })

  it('shows once for a new, empty wallet on its default profile', () => {
    const storage = memory()
    expect(shouldShowFirstRun({ ...ready, storage })).toBe(true)
    markFirstRunSeen(profileId, storage)
    expect(shouldShowFirstRun({ ...ready, storage })).toBe(false)
  })

  it('stands in for the tour starting by itself', () => {
    const storage = memory()
    markFirstRunSeen(profileId, storage)
    expect(storage.getItem(tourSeenKey(profileId))).not.toBeNull()
  })

  it('is not shown to a profile that already saw the tour (wallets from before the welcome)', () => {
    const storage = memory()
    markTourSeen(profileId, storage)
    expect(shouldShowFirstRun({ ...ready, storage })).toBe(false)
  })

  it('waits for the balance, and skips funded wallets, added profiles and unknown profiles', () => {
    const storage = memory()
    expect(shouldShowFirstRun({ ...ready, loading: true, storage })).toBe(false)
    expect(shouldShowFirstRun({ ...ready, balance: null, storage })).toBe(false)
    expect(shouldShowFirstRun({ ...ready, balance: 1, storage })).toBe(false)
    expect(shouldShowFirstRun({ ...ready, defaultProfile: false, storage })).toBe(false)
    expect(shouldShowFirstRun({ ...ready, profileId: null, storage })).toBe(false)
  })

  it('is not shown when storage is unavailable, so it cannot repeat on every launch', () => {
    const storage = { getItem: () => { throw new Error('blocked') } }
    expect(shouldShowFirstRun({ ...ready, storage })).toBe(false)
  })

  it('opens on request (the first load, or Show welcome in Settings) until unsubscribed', () => {
    const listener = vi.fn()
    const off = onOpenFirstRun(listener)
    openFirstRun()
    expect(listener).toHaveBeenCalledOnce()
    off()
    openFirstRun()
    expect(listener).toHaveBeenCalledOnce()
  })
})
