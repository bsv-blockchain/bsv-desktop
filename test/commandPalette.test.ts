import { describe, it, expect } from 'vitest'
import { dedupeCommands, fieldScore, groupCommands, loadRecent, pushRecent, rememberRecent, scoreCommand, searchCommands, RECENT_COMMANDS_KEY, RECENT_LIMIT } from '../src/lib/components/shell/paletteSearch'
import { pageNameKey, parentRoute } from '../src/lib/components/shell/routes'
import { ariaKeyShortcuts, formatShortcut, isBackKey, isSubmitShortcut, matchShortcut, type KeyLike } from '../src/lib/components/shell/shortcuts'
import type { Command } from '../src/lib/components/shell/commands'

const noop = () => {}
const cmd = (id: string, title: string, extra: Partial<Command> = {}): Command => ({ id, title, section: 'navigate', perform: noop, ...extra })
const ids = (list: { id: string }[]) => list.map(c => c.id)

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } }
}

describe('palette search', () => {
  it('ranks prefix, then word start, then all words, then substring, then fuzzy', () => {
    expect(fieldScore('Payments', 'pay')).toBe(5)
    expect(fieldScore('Switch network', 'net')).toBe(4)
    expect(fieldScore('Switch network', 'sw net')).toBe(3)
    expect(fieldScore('Switch network', 'work')).toBe(2)
    const fuzzy = fieldScore('Backup and recovery', 'bkup')
    expect(fuzzy).toBeGreaterThan(1)
    expect(fuzzy).toBeLessThan(2)
    expect(fieldScore('Payments', 'xyz')).toBe(0)
    expect(fieldScore('Payments', '')).toBe(0)
  })

  it('ignores case and accents', () => {
    expect(fieldScore('Paramètres', 'PARAMETRES')).toBe(5)
    expect(fieldScore('ACTIVITY', 'activ')).toBe(5)
  })

  it('tighter fuzzy matches score higher', () => {
    expect(fieldScore('trust network', 'trst')).toBeGreaterThan(fieldScore('the rust storage', 'trst'))
  })

  it('matches subtitle and keywords, below the title at the same tier', () => {
    const byTitle = cmd('a', 'Send money')
    const byKeyword = cmd('b', 'Payments', { keywords: ['send'] })
    const bySubtitle = cmd('c', 'Other', { subtitle: 'send things' })
    expect(scoreCommand(byTitle, 'send')).toBeGreaterThan(scoreCommand(byKeyword, 'send'))
    expect(scoreCommand(byKeyword, 'send')).toBeGreaterThan(scoreCommand(bySubtitle, 'send'))
    expect(ids(searchCommands([bySubtitle, byKeyword, byTitle], 'send'))).toEqual(['a', 'b', 'c'])
  })

  it('puts prefix and word-start matches before substring and fuzzy ones', () => {
    const list = [cmd('fuzzy', 'Settings'), cmd('sub', 'Bootstrap'), cmd('word', 'Go to Stats'), cmd('prefix', 'Status')]
    expect(ids(searchCommands(list, 'st'))).toEqual(['prefix', 'word', 'sub', 'fuzzy'])
  })

  it('drops non-matches and keeps the given order on ties', () => {
    const list = [cmd('1', 'Go to Wallet'), cmd('2', 'Go to Payments'), cmd('3', 'Lock wallet')]
    expect(ids(searchCommands(list, 'go to'))).toEqual(['1', '2'])
    expect(ids(searchCommands(list, 'zzz'))).toEqual([])
  })

  it('lists everything with recent commands first when the query is empty', () => {
    const list = [cmd('a', 'A'), cmd('b', 'B'), cmd('c', 'C')]
    expect(ids(searchCommands(list, '', ['c', 'b']))).toEqual(['c', 'b', 'a'])
    expect(ids(searchCommands(list, '   '))).toEqual(['a', 'b', 'c'])
  })
})

describe('palette groups', () => {
  const list: Command[] = [
    cmd('go.wallet', 'Go to Wallet'),
    cmd('help.tour', 'Take the tour', { section: 'help' }),
    cmd('page.copy', 'Copy transaction ID', { section: 'page' }),
    cmd('wallet.lock', 'Lock wallet', { section: 'wallet' }),
  ]

  it('shows Recent, then this page, then the other sections, with no query', () => {
    const groups = groupCommands(list, '', ['wallet.lock'])
    expect(groups.map(g => g.id)).toEqual(['recent', 'page', 'navigate', 'help'])
    expect(ids(groups[0].commands)).toEqual(['wallet.lock'])
    // A recent command appears once.
    expect(groups.flatMap(g => g.commands).filter(c => c.id === 'wallet.lock')).toHaveLength(1)
  })

  it('skips Recent ids that are no longer registered', () => {
    expect(groupCommands(list, '', ['gone']).map(g => g.id)).toEqual(['page', 'navigate', 'wallet', 'help'])
  })

  it('keeps page actions first and orders other groups by their best match', () => {
    const ordered = groupCommands([cmd('n', 'Something else', { keywords: ['tour'] }), cmd('h', 'Tour', { section: 'help' })], 'tour', [])
    expect(ordered.map(g => g.id)).toEqual(['help', 'navigate'])
    const withPage = groupCommands([...list, cmd('page.tour', 'Tour this page', { section: 'page' })], 'tour', [])
    expect(withPage[0].id).toBe('page')
  })
})

describe('recent commands', () => {
  it('moves an id to the front without duplicates, keeping 8', () => {
    expect(pushRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    const many = Array.from({ length: 10 }, (_, i) => `c${i}`)
    expect(pushRecent(many, 'new')).toHaveLength(RECENT_LIMIT)
    expect(pushRecent(many, 'new')[0]).toBe('new')
  })

  it('persists to storage and survives bad data', () => {
    const storage = memory()
    rememberRecent('go.wallet', storage)
    rememberRecent('wallet.lock', storage)
    expect(loadRecent(storage)).toEqual(['wallet.lock', 'go.wallet'])
    expect(loadRecent(memory({ [RECENT_COMMANDS_KEY]: 'not json' }))).toEqual([])
    expect(loadRecent(memory({ [RECENT_COMMANDS_KEY]: '{"a":1}' }))).toEqual([])
    expect(loadRecent(memory({ [RECENT_COMMANDS_KEY]: '["a", 2, "b"]' }))).toEqual(['a', 'b'])
    expect(loadRecent(undefined)).toEqual([])
  })
})

describe('Esc goes back one level', () => {
  it('maps nested routes to their parent', () => {
    // The wallet's own pages keep their addresses but sit under Wallet settings.
    expect(parentRoute('/dashboard/settings/backup')).toBe('/dashboard/wallet-settings')
    expect(parentRoute('/dashboard/settings/identity')).toBe('/dashboard/wallet-settings')
    expect(parentRoute('/dashboard/settings/trust')).toBe('/dashboard/wallet-settings')
    expect(parentRoute('/dashboard/wallet-settings/advanced')).toBe('/dashboard/wallet-settings')
    expect(parentRoute('/dashboard/settings/advanced/')).toBe('/dashboard/settings')
    expect(parentRoute('/dashboard/manage-app/example.com')).toBe('/dashboard/apps')
    expect(parentRoute('/dashboard/app/example.com')).toBe('/dashboard/apps')
    expect(parentRoute('/dashboard/app')).toBe('/dashboard/apps')
    expect(parentRoute('/dashboard/basket/todo')).toBe('/dashboard/settings')
    expect(parentRoute('/dashboard/protocol/abc/2')).toBe('/dashboard/settings')
    expect(parentRoute('/dashboard/counterparty/02ab')).toBe('/dashboard/settings')
    expect(parentRoute('/dashboard/certificate/xyz')).toBe('/dashboard/settings/identity')
  })

  it('does nothing on top-level pages and outside the dashboard', () => {
    for (const path of ['/dashboard', '/dashboard/', '/dashboard/payments', '/dashboard/activity', '/dashboard/apps', '/dashboard/settings', '/dashboard/wallet-settings', '/', '/recovery/wallet-data']) {
      expect(parentRoute(path)).toBeNull()
    }
  })

  it('names the page for the palette', () => {
    expect(pageNameKey('/dashboard')).toBe('a11y_page_wallet')
    expect(pageNameKey('/dashboard/activity')).toBe('a11y_page_activity')
    expect(pageNameKey('/dashboard/settings/trust')).toBe('cmd_go_trust')
    expect(pageNameKey('/dashboard/wallet-settings')).toBe('wallet_settings_title')
    expect(pageNameKey('/dashboard/wallet-settings/advanced')).toBe('wallet_settings_advanced_title')
    expect(pageNameKey('/dashboard/manage-app/x')).toBe('a11y_page_apps')
  })
})

const press = (key: string, extra: Partial<KeyLike> = {}): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...extra })

describe('palette and sheet keys', () => {
  it('Cmd/Ctrl+K opens the palette, by letter or on non-Latin layouts by position', () => {
    expect(matchShortcut(press('k', { metaKey: true }), true)).toBe('palette')
    expect(matchShortcut(press('k', { ctrlKey: true }), false)).toBe('palette')
    expect(matchShortcut(press('л', { code: 'KeyK', metaKey: true }), true)).toBe('palette')
    // Dvorak's T sits on KeyK: that stays T.
    expect(matchShortcut(press('t', { code: 'KeyK', metaKey: true }), true)).toBeNull()
    expect(matchShortcut(press('k', { metaKey: true, shiftKey: true }), true)).toBeNull()
    expect(matchShortcut(press('k'), true)).toBeNull()
  })

  it('Esc on its own is the back key', () => {
    expect(isBackKey(press('Escape'))).toBe(true)
    expect(isBackKey(press('Escape', { metaKey: true }))).toBe(false)
    expect(isBackKey(press('Enter'))).toBe(false)
  })

  it('Cmd+Enter on macOS, Ctrl+Enter elsewhere submits', () => {
    expect(isSubmitShortcut(press('Enter', { metaKey: true }), true)).toBe(true)
    expect(isSubmitShortcut(press('Enter', { ctrlKey: true }), true)).toBe(false)
    expect(isSubmitShortcut(press('Enter', { ctrlKey: true }), false)).toBe(true)
    expect(isSubmitShortcut(press('Enter'), false)).toBe(false)
    expect(isSubmitShortcut(press('Enter', { ctrlKey: true, shiftKey: true }), false)).toBe(false)
  })

  it('formats hints per platform and for aria-keyshortcuts', () => {
    expect(formatShortcut('mod+K', true)).toEqual(['⌘', 'K'])
    expect(formatShortcut('mod+k', false)).toEqual(['Ctrl', 'K'])
    expect(formatShortcut('mod+shift+,', true)).toEqual(['⌘', '⇧', ','])
    expect(formatShortcut('mod+shift+,', false)).toEqual(['Ctrl', 'Shift', ','])
    expect(formatShortcut('esc', true)).toEqual(['esc'])
    expect(ariaKeyShortcuts('mod+2', true)).toBe('Meta+2')
    expect(ariaKeyShortcuts('mod+r', false)).toBe('Control+R')
    expect(ariaKeyShortcuts('esc', false)).toBe('Escape')
  })
})

describe('palette duplicates', () => {
  it('keeps the page action when a global command has the same title', () => {
    const list = [
      { id: 'go.pay', title: 'Pay', section: 'wallet' },
      { id: 'home.pay', title: 'Pay', section: 'page' },
      { id: 'go.apps', title: 'Apps', section: 'navigate' },
      { id: 'go.apps.again', title: 'apps ', section: 'navigate' },
    ]
    expect(dedupeCommands(list).map(c => c.id)).toEqual(['home.pay', 'go.apps'])
  })
})
