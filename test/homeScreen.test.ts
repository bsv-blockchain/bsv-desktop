import { describe, expect, it } from 'vitest'
import { AUTO_LOCK_DISMISSED_KEY, HIDE_BALANCE_CHANGED_EVENT, homeAttention, readFlag, readHideBalance, writeFlag, writeHideBalance } from '../src/lib/pages/Dashboard/home/homeState'
import { SIDEBAR_RAIL_WIDTH, SIDEBAR_WIDTH, contentOffset, readSidebarCollapsed, sidebarLayout, writeSidebarCollapsed } from '../src/lib/navigation/sidebarState'
import { homeApps } from '../src/lib/pages/Dashboard/home/RecentAppsCard'

const memory = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } } }

describe('home: needs attention', () => {
  const base = { paymentsWaiting: 0, backedUpAt: '2026-12-01T10:00:00.000Z', autoLockMinutes: 15, autoLockDismissed: false }
  it('is empty for a set-up wallet with nothing waiting, so the card is not drawn', () => {
    expect(homeAttention(base)).toEqual([])
  })
  it('puts waiting payments first, then backing up, then auto-lock', () => {
    const items = homeAttention({ paymentsWaiting: 2, backedUpAt: null, autoLockMinutes: 0, autoLockDismissed: false })
    expect(items.map(i => i.id)).toEqual(['payments', 'backup', 'auto-lock'])
    expect(items[0]).toMatchObject({ labelKey: 'home_attention_payments_many', values: { count: 2 }, to: '/dashboard/payments', dismissible: false })
    expect(items[1].dismissible).toBe(false)
    expect(items[2].dismissible).toBe(true)
  })
  it('uses the singular for one payment and treats a corrupt backup marker as not backed up', () => {
    const items = homeAttention({ ...base, paymentsWaiting: 1, backedUpAt: 'not a date' })
    expect(items.map(i => i.labelKey)).toEqual(['home_attention_payments_one', 'home_attention_backup'])
  })
  it('drops auto-lock after "Not now", but never the backup', () => {
    expect(homeAttention({ ...base, backedUpAt: null, autoLockMinutes: 0, autoLockDismissed: true }).map(i => i.id)).toEqual(['backup'])
  })
  it('remembers flags such as "Not now"', () => {
    const storage = memory()
    expect(readFlag(AUTO_LOCK_DISMISSED_KEY, storage)).toBe(false)
    writeFlag(AUTO_LOCK_DISMISSED_KEY, true, storage)
    expect(readFlag(AUTO_LOCK_DISMISSED_KEY, storage)).toBe(true)
  })
})

describe('sidebar layout', () => {
  it('is a drawer up to 900px, a rail below 1200px and docked from 1200px', () => {
    expect(sidebarLayout(640)).toBe('drawer')
    expect(sidebarLayout(900)).toBe('drawer')
    expect(sidebarLayout(901)).toBe('rail')
    expect(sidebarLayout(1199)).toBe('rail')
    expect(sidebarLayout(1200)).toBe('docked')
  })
  it('pushes the page by the rail or the full width, never for the drawer or a floating rail', () => {
    expect(contentOffset('drawer', false)).toBe(0)
    expect(contentOffset('rail', false)).toBe(SIDEBAR_RAIL_WIDTH)
    expect(contentOffset('docked', false)).toBe(SIDEBAR_WIDTH)
    expect(contentOffset('docked', true)).toBe(SIDEBAR_RAIL_WIDTH)
  })
  it('saves the docked collapsed choice', () => {
    const storage = memory()
    expect(readSidebarCollapsed(storage)).toBe(false)
    writeSidebarCollapsed(true, storage)
    expect(readSidebarCollapsed(storage)).toBe(true)
    writeSidebarCollapsed(false, storage)
    expect(readSidebarCollapsed(storage)).toBe(false)
  })
})

describe('hide balance preference', () => {
  it('round-trips and tells listeners', () => {
    const storage = memory(); const events: string[] = []
    const target = { dispatchEvent: (e: Event) => { events.push(e.type); return true } }
    expect(readHideBalance(storage)).toBe(false)
    writeHideBalance(true, storage, target)
    expect(readHideBalance(storage)).toBe(true)
    writeHideBalance(false, storage, target)
    expect(readHideBalance(storage)).toBe(false)
    expect(events).toEqual([HIDE_BALANCE_CHANGED_EVENT, HIDE_BALANCE_CHANGED_EVENT])
  })
})

describe('recent apps on home', () => {
  it('puts pinned apps first, then the most recent, up to the limit', () => {
    const apps = [
      { name: 'Old', domain: 'old.example', timestamp: 1 },
      { name: 'New', domain: 'new.example', timestamp: 9 },
      { name: 'Pinned', domain: 'pin.example', timestamp: 2, isPinned: true },
    ]
    expect(homeApps(apps, 2).map(a => a.domain)).toEqual(['pin.example', 'new.example'])
  })
})

describe('pinning a saved app', () => {
  it('keeps its place and last-used time, and refuses an unknown app', async () => {
    const { setRecentAppPinned } = await import('../src/lib/pages/Dashboard/Apps/getApps')
    const storage = memory()
    const key = 'brc100_recent_apps_profile'
    storage.setItem(key, JSON.stringify({ apps: [{ name: 'A', domain: 'a.example', timestamp: 5 }, { name: 'B', domain: 'b.example', timestamp: 3 }] }))
    const updated = setRecentAppPinned('profile', 'https://b.example', true, storage)
    expect(updated.map(a => [a.domain, a.timestamp, !!a.isPinned])).toEqual([['a.example', 5, false], ['b.example', 3, true]])
    expect(JSON.parse(storage.getItem(key)!).apps[1].isPinned).toBe(true)
    expect(setRecentAppPinned('profile', 'nope.example', true, storage)).toEqual([])
  })
})

describe('wallet discovery suggestion', () => {
  const base = { paymentsWaiting: 0, backedUpAt: '2026-12-01T10:00:00.000Z', autoLockMinutes: 15, autoLockDismissed: false }
  it('is suggested (never automatic) while a message box is used without discovery, and can be put off', () => {
    expect(homeAttention({ ...base, discoveryOff: true }).map(i => i.id)).toEqual(['discovery'])
    expect(homeAttention({ ...base, discoveryOff: true })[0].dismissible).toBe(true)
    expect(homeAttention({ ...base, discoveryOff: true, discoveryDismissed: true })).toEqual([])
    expect(homeAttention({ ...base, discoveryOff: false })).toEqual([])
  })
  it('comes after backing up and before auto-lock', () => {
    expect(homeAttention({ ...base, backedUpAt: null, autoLockMinutes: 0, discoveryOff: true }).map(i => i.id)).toEqual(['backup', 'discovery', 'auto-lock'])
  })
})

describe('try-out wallets', () => {
  const base = { paymentsWaiting: 0, backedUpAt: null, autoLockMinutes: 5, autoLockDismissed: false }
  it('names a try-out wallet and offers to make it yours', () => {
    const [first] = homeAttention({ ...base, tryOut: true })
    expect(first).toMatchObject({ id: 'backup', labelKey: 'home_attention_tryout', actionKey: 'home_attention_tryout_action', dismissible: false })
  })
  it('puts a funded, unbacked try-out wallet above everything, payments included', () => {
    const items = homeAttention({ ...base, paymentsWaiting: 2, tryOut: true, hasFunds: true })
    expect(items[0]).toMatchObject({ id: 'backup', labelKey: 'home_attention_tryout_funded' })
    expect(items.filter(item => item.id === 'backup')).toHaveLength(1)
  })
  it('says nothing once it is backed up', () => {
    expect(homeAttention({ ...base, backedUpAt: new Date().toISOString(), tryOut: true, hasFunds: true }).some(item => item.id === 'backup')).toBe(false)
  })
})
