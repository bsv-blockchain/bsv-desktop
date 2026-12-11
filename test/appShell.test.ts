import { describe, it, expect } from 'vitest'
import { COMMAND_PATHS, SHORTCUTS, hasOpenOverlay, isMacPlatform, isTypingTarget, matchShortcut, modifierSymbol, type KeyLike } from '../src/lib/components/shell/shortcuts'
import { initialBannerState, nextBannerState } from '../src/lib/components/shell/online'
import { LAST_VERSION_KEY, loadReleaseNotes, markWhatsNewSeen, releaseNotesKey, rememberReleaseNotes, takeWhatsNewDue, whatsNewSeenKey } from '../src/lib/components/shell/whatsNewStore'
import { countWaiting, requestsFor } from '../src/lib/components/shell/paymentsWaiting'
import { markWalletCreated, takeWalletCreated } from '../src/lib/components/firstRun/firstRunStore'

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size },
  }
}

const press = (key: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })

describe('keyboard shortcuts', () => {
  it('uses Cmd on macOS and Ctrl elsewhere', () => {
    expect(matchShortcut(press('1', { code: 'Digit1', metaKey: true }), true)).toBe('go-wallet')
    expect(matchShortcut(press('1', { code: 'Digit1', ctrlKey: true }), true)).toBeNull()
    expect(matchShortcut(press('1', { code: 'Digit1', ctrlKey: true }), false)).toBe('go-wallet')
    expect(matchShortcut(press('1', { code: 'Digit1', metaKey: true }), false)).toBeNull()
    expect(modifierSymbol(true)).toBe('⌘')
    expect(modifierSymbol(false)).toBe('Ctrl')
    expect(isMacPlatform('MacIntel')).toBe(true)
    expect(isMacPlatform('Win32')).toBe(false)
  })

  it('maps 1 to 8, comma, R and slash', () => {
    const mod = { metaKey: true }
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(n => matchShortcut(press(String(n), { code: `Digit${n}`, ...mod }), true))).toEqual(['go-wallet', 'go-payments', 'go-messages', 'go-contacts', 'go-activity', 'go-apps', 'go-collectibles', 'go-settings'])
    expect(COMMAND_PATHS['go-messages']).toBe('/dashboard/messages')
    expect(COMMAND_PATHS['go-collectibles']).toBe('/dashboard/collectibles')
    expect(matchShortcut(press(',', mod), true)).toBe('open-settings')
    expect(matchShortcut(press('r', mod), true)).toBe('refresh')
    expect(matchShortcut(press('/', mod), true)).toBe('shortcuts')
    // "/" needs Shift on some layouts.
    expect(matchShortcut(press('/', { ...mod, shiftKey: true }), true)).toBe('shortcuts')
    // Digits by position, so AZERTY's "&" on the 1 key works.
    expect(matchShortcut(press('&', { code: 'Digit1', ...mod }), true)).toBe('go-wallet')
  })

  it('leaves editing keys, unmodified keys and Shift variants alone', () => {
    for (const key of ['c', 'v', 'x', 'z', 'a', 'f', 's', '9', '0']) expect(matchShortcut(press(key, { metaKey: true }), true)).toBeNull()
    expect(matchShortcut(press('r'), true)).toBeNull()
    expect(matchShortcut(press('R', { metaKey: true, shiftKey: true }), true)).toBeNull()
    expect(matchShortcut(press(',', { metaKey: true, shiftKey: true }), true)).toBeNull()
    expect(matchShortcut(press('r', { metaKey: true, altKey: true }), true)).toBeNull()
  })

  it('lists every command, each with a destination or an action', () => {
    expect(SHORTCUTS.map(s => s.command)).toEqual(['go-wallet', 'go-payments', 'go-messages', 'go-contacts', 'go-activity', 'go-apps', 'go-collectibles', 'go-settings', 'open-settings', 'new-payment', 'request-payment', 'refresh', 'toggle-sidebar', 'lock', 'shortcuts'])
    expect(matchShortcut(press('b', { code: 'KeyB', metaKey: true }), true)).toBe('toggle-sidebar')
    expect(matchShortcut(press('b', { code: 'KeyB', ctrlKey: true }), false)).toBe('toggle-sidebar')
    expect(COMMAND_PATHS['new-payment']).toBe('/dashboard/payments?tab=send')
    expect(COMMAND_PATHS['request-payment']).toBe('/dashboard/payments?tab=receive')
    expect(matchShortcut(press('n', { code: 'KeyN', metaKey: true }), true)).toBe('new-payment')
    expect(matchShortcut(press('N', { code: 'KeyN', metaKey: true, shiftKey: true }), true)).toBe('request-payment')
    expect(matchShortcut(press('n', { code: 'KeyN', metaKey: true, altKey: true }), true)).toBeNull()
    expect(COMMAND_PATHS['open-settings']).toBe('/dashboard/settings')
  })

  it('knows when someone is typing', () => {
    const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra }) as unknown as EventTarget
    expect(isTypingTarget(el('INPUT', { type: 'text' }))).toBe(true)
    expect(isTypingTarget(el('INPUT', { type: 'checkbox' }))).toBe(false)
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true)
    expect(isTypingTarget(el('DIV', { isContentEditable: true }))).toBe(true)
    expect(isTypingTarget(el('BUTTON'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })

  it('waits while a sheet or dialog is open', () => {
    expect(hasOpenOverlay({ querySelector: () => null } as any)).toBe(false)
    expect(hasOpenOverlay({ querySelector: () => ({}) } as any)).toBe(true)
  })
})

describe('offline banner', () => {
  it('shows offline, then back online, then nothing', () => {
    expect(initialBannerState(false)).toBe('offline')
    expect(initialBannerState(undefined)).toBe('online')
    expect(nextBannerState('online', true)).toBe('online')
    expect(nextBannerState('online', false)).toBe('offline')
    expect(nextBannerState('offline', true)).toBe('back-online')
    expect(nextBannerState('back-online', false)).toBe('offline')
  })
})

describe("what's new", () => {
  it('never shows on a fresh install, and records the version', () => {
    const storage = memory()
    expect(takeWhatsNewDue('2.0.0', storage)).toBe(false)
    expect(storage.getItem(LAST_VERSION_KEY)).toBe('2.0.0')
    expect(takeWhatsNewDue('2.0.0', storage)).toBe(false)
  })

  it('shows once after an update', () => {
    const storage = memory({ [LAST_VERSION_KEY]: '1.9.0' })
    expect(takeWhatsNewDue('2.0.0', storage)).toBe(true)
    markWhatsNewSeen('2.0.0', storage)
    expect(storage.getItem(whatsNewSeenKey('2.0.0'))).not.toBeNull()
    expect(takeWhatsNewDue('2.0.0', memory({ [LAST_VERSION_KEY]: '1.9.0', [whatsNewSeenKey('2.0.0')]: 'x' }))).toBe(false)
  })

  it('treats an earlier version without a record as an update', () => {
    expect(takeWhatsNewDue('2.0.0', memory({ tourSeen_AQID: 'x' }))).toBe(true)
  })

  it('uses notes kept from the update, then GitHub, and nothing on failure', async () => {
    const storage = memory()
    rememberReleaseNotes({ version: '2.0.0', releaseNotes: '## Fixed\n\n- Things' }, storage)
    expect(await loadReleaseNotes('2.0.0', { storage, fetcher: (() => { throw new Error('no network') }) as any })).toContain('Fixed')
    markWhatsNewSeen('2.0.0', storage)
    expect(storage.getItem(releaseNotesKey('2.0.0'))).toBeNull()

    const urls: string[] = []
    const github = (async (url: string) => { urls.push(url); return { ok: true, json: async () => ({ body: 'From GitHub' }) } }) as any
    expect(await loadReleaseNotes('2.1.0', { storage, fetcher: github })).toBe('From GitHub')
    expect(urls[0]).toContain('/releases/tags/v2.1.0')

    const failing = (async () => { throw new Error('offline') }) as any
    expect(await loadReleaseNotes('2.2.0', { storage, fetcher: failing })).toBe('')
    const missing = (async () => ({ ok: false })) as any
    expect(await loadReleaseNotes('2.3.0', { storage, fetcher: missing })).toBe('')
  })
})

describe('payments waiting badge', () => {
  it('counts requests, undelivered saved payments, kept payments needing attention and failed receipts', () => {
    expect(countWaiting({})).toBe(0)
    expect(countWaiting({
      requests: 2,
      outbox: [{ delivered: false }, { delivered: true }],
      kept: [{ needsAttention: { since: 1 } }, {}],
      received: [{ status: 'failed' }, { status: 'received' }],
    })).toBe(5)
    expect(countWaiting({ outbox: null, kept: null })).toBe(0)
  })

  it('counts payment requests announced for this wallet and network, even before the identity is known', () => {
    expect(requestsFor(null, 'abc', 'main')).toBe(0)
    // Announced before the menu has resolved the identity: counted once it has, if it matches.
    expect(requestsFor({ count: 3, identity: 'abc', chain: 'main' }, '', 'main')).toBe(3)
    expect(requestsFor({ count: 3, identity: 'abc', chain: 'main' }, 'abc', 'main')).toBe(3)
    expect(requestsFor({ count: 3, identity: 'abc', chain: 'main' }, 'xyz', 'main')).toBe(0)
    expect(requestsFor({ count: 3, identity: 'abc', chain: 'main' }, 'abc', 'test')).toBe(0)
    expect(requestsFor({ count: 2 }, 'abc', 'test')).toBe(2)
  })
})

describe('wallet created', () => {
  it('celebrates once', () => {
    expect(takeWalletCreated()).toBe(false)
    markWalletCreated()
    expect(takeWalletCreated()).toBe(true)
    expect(takeWalletCreated()).toBe(false)
  })
})

describe('What\'s new when the notes are out of reach', () => {
  const memory = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) }, map } }
  it('stays owed after an offline launch, and clears once shown', async () => {
    const { markWhatsNewPending, WHATS_NEW_PENDING_KEY } = await import('../src/lib/components/shell/whatsNewStore')
    const storage = memory()
    storage.setItem(LAST_VERSION_KEY, '1.0.0')
    expect(takeWhatsNewDue('2.0.0', storage)).toBe(true)
    let unreachable = false
    const notes = await loadReleaseNotes('2.0.0', { storage, fetcher: (async () => { throw new Error('offline') }) as any, onUnreachable: () => { unreachable = true } })
    expect(notes).toBe('')
    expect(unreachable).toBe(true)
    markWhatsNewPending('2.0.0', storage)
    // Next launch: same version, but still due.
    expect(takeWhatsNewDue('2.0.0', storage)).toBe(true)
    markWhatsNewSeen('2.0.0', storage)
    expect(storage.getItem(WHATS_NEW_PENDING_KEY)).toBeNull()
    expect(takeWhatsNewDue('2.0.0', storage)).toBe(false)
  })
  it('does not count a release with no notes as unreachable', async () => {
    let unreachable = false
    const notes = await loadReleaseNotes('2.0.0', { storage: memory(), fetcher: (async () => ({ ok: false })) as any, onUnreachable: () => { unreachable = true } })
    expect(notes).toBe('')
    expect(unreachable).toBe(false)
  })
})
