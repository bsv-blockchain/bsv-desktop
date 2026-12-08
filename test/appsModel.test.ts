import { describe, expect, it } from 'vitest'
import {
  ALL_CATEGORIES, appCardShortcut, appDomainFromPath, appCategories, catalogCards, connectedCards, connectedDomains, effectiveCategory,
  inCategory, launchableUrl, matchesSearch, relativeTime, splitPinned, type AppCard,
} from '../src/lib/pages/Dashboard/Apps/appsModel'

const listing = (name: string, category?: string, extra: Record<string, unknown> = {}) => ({
  metadata: { version: '0.1.0', name, description: `${name} app`, icon: '', domain: `${name.toLowerCase()}.example`, release_date: '', category, ...extra },
  token: { txid: '', outputIndex: 0, lockingScript: '', satoshis: 1 },
}) as any

describe('connected apps', () => {
  it('lists pinned apps first, then the most recently used', () => {
    const cards = connectedCards([
      { name: 'Old', domain: 'old.example', timestamp: 1 },
      { name: 'New', domain: 'new.example', timestamp: 5 },
      { name: 'Pin', domain: 'pin.example', timestamp: 0, isPinned: true },
    ])
    expect(cards.map(card => card.domain)).toEqual(['pin.example', 'new.example', 'old.example'])
    expect(splitPinned(cards).pinned.map(card => card.domain)).toEqual(['pin.example'])
    expect(splitPinned(cards).recent).toHaveLength(2)
  })

  it('falls back to the domain for a nameless app, and matches domains without protocol or case', () => {
    expect(connectedCards([{ name: '', domain: 'x.example', timestamp: 1 }])[0].name).toBe('x.example')
    expect(connectedDomains([{ domain: 'https://X.example/' }]).has('x.example')).toBe(true)
  })
})

describe('the directory', () => {
  it('counts categories ignoring case, largest first, and drops blanks', () => {
    const cards = catalogCards([listing('A', 'Games'), listing('B', 'games'), listing('C', 'Tools'), listing('D', '  ')])
    expect(cards[3].category).toBeUndefined()
    expect(appCategories(cards)).toEqual([{ key: 'games', label: 'Games', count: 2 }, { key: 'tools', label: 'Tools', count: 1 }])
  })

  it('falls back to all categories when the chosen one is gone', () => {
    const categories = [{ key: 'games', label: 'Games', count: 1 }]
    expect(effectiveCategory('games', categories)).toBe('games')
    expect(effectiveCategory('music', categories)).toBe(ALL_CATEGORIES)
    expect(inCategory({ name: 'a', description: '', domain: 'a', category: 'Games' }, 'games')).toBe(true)
    expect(inCategory({ name: 'a', description: '', domain: 'a' }, ALL_CATEGORIES)).toBe(true)
  })
})

describe('search', () => {
  const app: AppCard = { name: 'Pixel Foxes', description: 'Collect foxes', domain: 'foxes.example', category: 'Games', tags: ['nft'] }
  it('needs every word, in any field, ignoring case', () => {
    expect(matchesSearch(app, '')).toBe(true)
    expect(matchesSearch(app, 'PIXEL games')).toBe(true)
    expect(matchesSearch(app, 'nft')).toBe(true)
    expect(matchesSearch(app, 'pixel music')).toBe(false)
  })
})

describe('opening an app', () => {
  it('only opens web addresses', () => {
    expect(launchableUrl({ domain: 'example.com' })).toBe('https://example.com/')
    expect(launchableUrl({ domain: 'x', url: 'http://example.com/app' })).toBe('http://example.com/app')
    expect(launchableUrl({ domain: 'x', url: 'javascript:alert(1)' })).toBeNull()
    expect(launchableUrl({ domain: 'x', url: 'file:///etc/passwd' })).toBeNull()
  })
})

describe('last used', () => {
  const now = Date.UTC(2026, 0, 10)
  it('reads as a relative time, and is empty without one', () => {
    expect(relativeTime(undefined, now)).toBe('')
    expect(relativeTime(now - 2 * 24 * 3600_000, now)).toBe('2 days ago')
    expect(relativeTime(now - 24 * 3600_000, now)).toBe('yesterday')
    expect(relativeTime(now - 1000, now)).toBe('now')
    expect(relativeTime(now - 3 * 3600_000, now, 'not-a-locale!!')).toBe('3 hours ago')
  })
})

describe('app card keys', () => {
  const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; code: string }> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods })
  it('mod+Enter manages access and mod+Shift+P pins, by platform', () => {
    expect(appCardShortcut(key('Enter', { metaKey: true }), true)).toBe('manage')
    expect(appCardShortcut(key('Enter', { ctrlKey: true }), false)).toBe('manage')
    expect(appCardShortcut(key('Enter', { ctrlKey: true }), true)).toBeNull()
    expect(appCardShortcut(key('P', { metaKey: true, shiftKey: true }), true)).toBe('pin')
    expect(appCardShortcut(key('з', { metaKey: true, shiftKey: true, code: 'KeyP' }), true)).toBe('pin')
    expect(appCardShortcut(key('Enter'), true)).toBeNull()
    expect(appCardShortcut(key('p', { metaKey: true }), true)).toBeNull()
  })
})

import { appCategories as cats, categoryLabel, splitCategories } from '../src/lib/pages/Dashboard/Apps/appsModel'

describe('apps: tidy categories in one row', () => {
  it('capitalises all-lower-case words and counts spellings once', () => {
    expect(categoryLabel('  news ')).toBe('News')
    expect(categoryLabel('AI')).toBe('AI')
    expect(categoryLabel('books &  publishing')).toBe('Books & Publishing')
    const list = cats([{ category: 'news' }, { category: 'News' }, { category: 'Games' }] as any)
    expect(list).toEqual([{ key: 'news', label: 'News', count: 2 }, { key: 'games', label: 'Games', count: 1 }])
  })
  it('shows categories with a few apps as chips and puts the rest under More', () => {
    const list = [8, 7, 5, 5, 4, 4, 3, 2, 1].map((count, i) => ({ key: `c${i}`, label: `C${i}`, count }))
    const { shown, more } = splitCategories(list)
    expect(shown.map(c => c.count)).toEqual([8, 7, 5, 5, 4, 4])
    expect(more.map(c => c.count)).toEqual([3, 2, 1])
  })
})

import { isNew, newestApps, safeImage, subtitleOf } from '../src/lib/pages/Dashboard/Apps/appsModel'

describe('apps: store tiles', () => {
  const day = 86_400_000, now = Date.UTC(2026, 11, 7)
  it('takes the first sentence as the subtitle', () => {
    expect(subtitleOf({ description: 'Pay friends fast. Also splits bills.' })).toBe('Pay friends fast.')
    expect(subtitleOf({ description: 'No full stop here' })).toBe('No full stop here')
  })
  it('marks apps released in the last 30 days as new, newest first', () => {
    const cards = [{ name: 'a', releasedAt: now - 2 * day }, { name: 'b', releasedAt: now - 40 * day }, { name: 'c', releasedAt: now - day }, { name: 'd' }] as any[]
    expect(cards.map(card => isNew(card, now))).toEqual([true, false, true, false])
    expect(newestApps(cards, 8, now).map(card => card.name)).toEqual(['c', 'a'])
  })
  it('only shows listing pictures over https', () => {
    expect(safeImage('https://x.example/a.png')).toBe('https://x.example/a.png')
    expect(safeImage('file:///etc/passwd')).toBeUndefined()
    expect(safeImage('javascript:alert(1)')).toBeUndefined()
  })
})

import { countConnected, isStale as stale, matchesConnected, sortDiscover } from '../src/lib/pages/Dashboard/Apps/appsModel'

describe('apps: sorting and connected filters', () => {
  const day = 86_400_000, now = Date.UTC(2026, 11, 7)
  it('sorts the directory newest first or by name, or leaves its order', () => {
    const cards = [{ name: 'beta', releasedAt: 1 }, { name: 'Alpha', releasedAt: 3 }, { name: 'gamma' }] as any[]
    expect(sortDiscover(cards, 'newest').map(c => c.name)).toEqual(['Alpha', 'beta', 'gamma'])
    expect(sortDiscover(cards, 'name').map(c => c.name)).toEqual(['Alpha', 'beta', 'gamma'])
    expect(sortDiscover(cards, 'featured')).toBe(cards)
  })
  it('finds apps that can spend, see your identity, or have not been used in 3 months', () => {
    const apps = [{ domain: 'a.com', lastUsed: now - day }, { domain: 'b.com', lastUsed: now - 100 * day }, { domain: 'c.com' }] as any[]
    const access = { 'a.com': { spend: 10000, identity: true }, 'b.com': { spend: 0, identity: false } }
    expect(stale(apps[1], now)).toBe(true)
    expect(matchesConnected(apps[0], 'spend', access['a.com'], now)).toBe(true)
    expect(countConnected(apps, access, now)).toEqual({ all: 3, spend: 1, stale: 2, identity: 1 })
  })
})

import { disconnectCandidates, NEAR_LIMIT, readAppsLink, spendUsage } from '../src/lib/pages/Dashboard/Apps/appsModel'

describe('apps: spending against the monthly limit', () => {
  it('shows nothing without a limit, or when the month\'s spending is unknown', () => {
    expect(spendUsage(undefined)).toBeNull()
    expect(spendUsage({ spend: 0, identity: false, spent: 10 })).toBeNull()
    expect(spendUsage({ spend: 10_000, identity: false })).toBeNull()
    expect(spendUsage({ spend: 10_000, identity: false, spent: Number.NaN })).toBeNull()
  })
  it('reads spent of limit, calm below 80%', () => {
    expect(spendUsage({ spend: 10_000, identity: false, spent: 1_200 })).toEqual({ spent: 1_200, limit: 10_000, percent: 12, level: 'ok' })
    expect(spendUsage({ spend: 10_000, identity: false, spent: 7_999 })?.level).toBe('ok')
  })
  it('counts more received than spent as nothing spent', () => {
    expect(spendUsage({ spend: 10_000, identity: false, spent: -500 })).toMatchObject({ spent: 0, percent: 0, level: 'ok' })
  })
  it('is almost at the limit from 80%, and never shows a full meter before the limit', () => {
    expect(NEAR_LIMIT).toBe(0.8)
    expect(spendUsage({ spend: 10_000, identity: false, spent: 8_000 })?.level).toBe('near')
    expect(spendUsage({ spend: 10_000, identity: false, spent: 9_999 })).toMatchObject({ level: 'near', percent: 99 })
  })
  it('has reached the limit at 100% (the next payment asks again), and caps the meter', () => {
    expect(spendUsage({ spend: 10_000, identity: false, spent: 10_000 })).toMatchObject({ level: 'reached', percent: 100 })
    expect(spendUsage({ spend: 10_000, identity: false, spent: 25_000 })).toMatchObject({ level: 'reached', percent: 100, spent: 25_000 })
  })
})

describe('apps: disconnect unused apps', () => {
  const day = 86_400_000, now = Date.UTC(2026, 11, 7)
  it('offers the apps not used for 3 months, with pinned ones unticked', () => {
    const apps = [
      { name: 'Recent', description: '', domain: 'recent.example', lastUsed: now - day },
      { name: 'Old', description: '', domain: 'old.example', lastUsed: now - 120 * day },
      { name: 'Never', description: '', domain: 'never.example' },
      { name: 'Kept', description: '', domain: 'kept.example', lastUsed: now - 200 * day, isPinned: true },
    ]
    const { apps: offered, ticked } = disconnectCandidates(apps, now)
    expect(offered.map(app => app.domain)).toEqual(['old.example', 'never.example', 'kept.example'])
    expect(ticked).toEqual(['old.example', 'never.example'])
  })
  it('the stale filter and the offer agree (just over 90 days)', () => {
    const edge = [{ name: 'a', description: '', domain: 'a', lastUsed: now - 90 * day }, { name: 'b', description: '', domain: 'b', lastUsed: now - 90 * day - 1 }]
    expect(disconnectCandidates(edge, now).apps.map(app => app.domain)).toEqual(['b'])
    expect(countConnected(edge, {}, now).stale).toBe(1)
  })
})

describe('apps: links into the Connected tab', () => {
  it('opens a tab, or the Connected tab filtered', () => {
    expect(readAppsLink('?tab=discover')).toEqual({ tab: 'discover' })
    expect(readAppsLink('?tab=connected&filter=stale')).toEqual({ tab: 'connected', filter: 'stale' })
    expect(readAppsLink('?filter=spend')).toEqual({ tab: 'connected', filter: 'spend' })
    expect(readAppsLink('?tab=discover&filter=identity')).toEqual({ tab: 'connected', filter: 'identity' })
  })
  it('ignores anything else', () => {
    expect(readAppsLink('')).toEqual({})
    expect(readAppsLink('?tab=nope&filter=all')).toEqual({})
    expect(readAppsLink('?tab=connected&filter=everything')).toEqual({ tab: 'connected' })
  })
})

describe('appDomainFromPath', () => {
  it('reads the app from the address, so links without state open the right app', () => {
    expect(appDomainFromPath('/dashboard/app/seasonsgreetings-bsva.vercel.app')).toBe('seasonsgreetings-bsva.vercel.app')
    expect(appDomainFromPath(`/dashboard/app/${encodeURIComponent('https://peck.shop:3000')}`)).toBe('https://peck.shop:3000')
    expect(appDomainFromPath('/dashboard/app')).toBeUndefined()
    expect(appDomainFromPath('/dashboard/apps')).toBeUndefined()
    expect(appDomainFromPath('/dashboard/app/%E0%A4%A')).toBeUndefined()
  })
})
