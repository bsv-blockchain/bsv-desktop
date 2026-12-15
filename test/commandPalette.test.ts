import { describe, it, expect } from 'vitest'
import { dedupeCommands, fieldScore, groupCommands, loadRecent, pushRecent, rememberRecent, scoreCommand, searchCommands, RECENT_COMMANDS_KEY, RECENT_LIMIT } from '../src/lib/components/shell/paletteSearch'
import { pageNameKey, parentRoute } from '../src/lib/components/shell/routes'
import { ariaKeyShortcuts, formatShortcut, isBackKey, isSubmitShortcut, matchShortcut, type KeyLike } from '../src/lib/components/shell/shortcuts'
import type { Command } from '../src/lib/components/shell/commands'
import { activityItems, activityPath, appItems, appLaunchUrl, chatItems, collectibleItems, contactItems, contactPath, excerptAround, groupContent, messageItems, payPath, prefixScore, scoreContent, searchContent, showAllPath, supersededCommandIds, SECTION_LIMIT, type ContentItem, type ContentSection } from '../src/lib/components/shell/paletteContent'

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

  it('matches keywords and subtitles only where a word starts (QA: "collect" listed unrelated settings)', () => {
    const setting = { ...cmd('settings-index.fees', 'Settings: Transaction fees', { subtitle: 'Settings › Advanced', keywords: ['fee', 'rate', 'Choose how much each transaction pays the network to be collected into a block quickly'] }), searchOnly: true }
    const hinted = { ...cmd('settings-index.apps', 'Settings: Connected apps', { keywords: ['Apps that can see your wallet, listed with what they are allowed to do'] }), searchOnly: true }
    expect(scoreCommand(setting, 'collect')).toBeGreaterThan(0) // "collected" starts a word
    expect(scoreCommand(hinted, 'collect')).toBe(0) // only the letters in order: no match
    expect(scoreCommand(cmd('x', 'Other', { keywords: ['recollection'] }), 'collect')).toBe(0) // inside a keyword word
    expect(scoreCommand(cmd('y', 'Recollect'), 'collect')).toBeGreaterThan(0) // the title still matches loosely
    expect(scoreCommand({ ...cmd('z', 'Settings: Recollect'), searchOnly: true }, 'collect')).toBe(0) // not a search-only one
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
    expect(parentRoute('/dashboard/collectibles/seasons-abc')).toBe('/dashboard/collectibles')
  })

  it('does nothing on top-level pages and outside the dashboard', () => {
    for (const path of ['/dashboard', '/dashboard/', '/dashboard/payments', '/dashboard/activity', '/dashboard/apps', '/dashboard/collectibles', '/dashboard/settings', '/dashboard/wallet-settings', '/', '/recovery/wallet-data']) {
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

describe('palette content (contacts, apps, activity)', () => {
  const KEY_A = '02' + 'ab'.repeat(32)
  const KEY_B = '03' + 'cd'.repeat(32)
  const words = { pay: 'Pay', address: 'Address' }
  const appWords = { manage: 'Manage access', details: 'View details', connected: 'Connected' }

  const people = contactItems([
    { kind: 'identity', recipient: KEY_A, name: 'Alice Smith', certifiedName: 'Alice S.' },
    { kind: 'identity', recipient: KEY_B, name: 'Bob', favourite: true },
    { kind: 'address', recipient: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', name: '' },
  ], words)

  it('finds contacts by name, certified name and the start of a key or address', () => {
    expect(ids(searchContent(people, 'ali'))).toEqual([`contact:${KEY_A}`])
    expect(ids(searchContent(people, 'alice s.'))).toEqual([`contact:${KEY_A}`])
    expect(ids(searchContent(people, KEY_B.slice(0, 6)))).toEqual([`contact:${KEY_B}`])
    expect(ids(searchContent(people, '1boat'))).toHaveLength(1)
  })

  it('never matches a key from its middle, or from too short a start', () => {
    expect(searchContent(people, 'abab')).toEqual([])
    expect(searchContent(people, '02')).toEqual([])
    expect(searchContent(people, '02a')).toEqual([])
  })

  it('opens a contact, and pays them as the second action', () => {
    const alice = people[0]
    expect(alice.action).toEqual({ type: 'route', path: `/dashboard/contacts?open=${KEY_A}` })
    expect(alice.secondary).toEqual({ title: 'Pay', action: { type: 'route', path: `/dashboard/payments?tab=send&to=${KEY_A}` } })
    expect(contactPath('a b')).toBe('/dashboard/contacts?open=a%20b')
    expect(payPath(KEY_A)).toBe(`/dashboard/payments?tab=send&to=${KEY_A}`)
  })

  it('a nameless contact is titled by its short address and marked as an address', () => {
    const row = people[2]
    expect(row.title).toBe('1BoatSLR…ETtpyT')
    expect(row.subtitle).toBe('Address')
  })

  it('favourites win a tie', () => {
    const list = contactItems([
      { kind: 'identity', recipient: KEY_A, name: 'Sam One' },
      { kind: 'identity', recipient: KEY_B, name: 'Sam Two', favourite: true },
    ], words)
    expect(ids(searchContent(list, 'sam'))).toEqual([`contact:${KEY_B}`, `contact:${KEY_A}`])
  })

  it('fuzzy matches count only on a title', () => {
    const list = activityItems([{ txid: 'f'.repeat(64), satoshis: -10, title: 'Payment sent', description: 'zebra quagga yak' }])
    expect(searchContent(list, 'zqy')).toEqual([])
    expect(searchContent(list, 'pymt')).toHaveLength(1)
  })

  it('apps: connected first, a directory listing of a connected app left out, unsafe addresses refused', () => {
    const rows = appItems(
      [{ name: 'Coin Flip', domain: 'coinflip.app' }],
      [
        { name: 'Coin Flip', domain: 'https://CoinFlip.app/', url: 'https://coinflip.app' },
        { name: 'Coin Market', domain: 'coinmarket.io', category: 'Finance' },
        { name: 'Bad', domain: 'bad.app', url: 'javascript:alert(1)' },
      ],
      appWords,
    )
    expect(ids(rows)).toEqual(['app:coinflip.app', 'app:coinmarket.io'])
    expect(ids(searchContent(rows, 'coin'))).toEqual(['app:coinflip.app', 'app:coinmarket.io'])
    expect(rows[0].action).toEqual({ type: 'url', url: 'https://coinflip.app/' })
    expect(rows[0].secondary).toEqual({ title: 'Manage access', action: { type: 'route', path: '/dashboard/manage-app/coinflip.app' } })
    expect(rows[1].secondary?.action).toEqual({ type: 'route', path: '/dashboard/apps?search=Coin%20Market' })
    expect(ids(searchContent(rows, 'finance'))).toEqual(['app:coinmarket.io'])
    expect(appLaunchUrl({ domain: 'x.app', url: 'file:///etc/passwd' })).toBeNull()
  })

  it('activity: by who, description, amount (only when shown) and txid start; newest wins a tie', () => {
    const tx1 = 'aa11' + '0'.repeat(60), tx2 = 'bb22' + '0'.repeat(60)
    const rows = activityItems([
      { txid: tx1, satoshis: -1500, title: 'Alice Smith', who: 'Alice Smith', description: 'Coffee', amount: '-1,500 sats' },
      { txid: tx2, satoshis: 2500, title: 'Payment received', who: 'Bob', description: 'Payment received', amount: '' },
    ])
    expect(ids(searchContent(rows, 'coffee'))).toEqual([`activity:${tx1}`])
    expect(ids(searchContent(rows, 'bob'))).toEqual([`activity:${tx2}`])
    expect(ids(searchContent(rows, '1,500'))).toEqual([`activity:${tx1}`])
    expect(searchContent(rows, '2500')).toEqual([]) // amounts hidden
    expect(ids(searchContent(rows, 'bb22'))).toEqual([`activity:${tx2}`])
    expect(rows[0].subtitle).toBe('Coffee · -1,500 sats')
    expect(rows[0].face).toEqual({ kind: 'activity', direction: 'out' })
    expect(rows[0].action).toEqual({ type: 'route', path: activityPath(tx1) })
    expect(activityPath('abc')).toBe('/dashboard/activity?search=abc&open=abc')
  })

  it('groups sections in order, five each, then "Show all", and nothing without a query', () => {
    const many = contactItems(Array.from({ length: 8 }, (_, i) => ({ kind: 'identity' as const, recipient: `02${String(i).repeat(64)}`.slice(0, 66), name: `Sam ${i}` })), words)
    const apps = appItems([{ name: 'Sam Pay', domain: 'sampay.app' }], [], appWords)
    const recent = activityItems([{ txid: 'c'.repeat(64), satoshis: 5, title: 'Sam 1', amount: '' }])
    const more = (section: ContentSection, query: string, total: number): ContentItem => ({ id: `more:${section}`, section, title: `all ${total}`, more: true, action: { type: 'route', path: showAllPath(section, query) } })
    // Given activity first: the order is still Contacts, Apps, Activity.
    const groups = groupContent([...recent, ...apps, ...many], 'sam', more)
    expect(groups.map(g => g.id)).toEqual(['contacts', 'appResults', 'activity'])
    expect(groups[0].items).toHaveLength(SECTION_LIMIT + 1)
    expect(groups[0].total).toBe(8)
    expect(groups[0].items[SECTION_LIMIT]).toMatchObject({ more: true, title: 'all 8', action: { path: '/dashboard/contacts?search=sam' } })
    expect(groups[1].items).toHaveLength(1)
    expect(groupContent([...many], '   ', more)).toEqual([])
    expect(groupContent([...many], 'zzzz', more)).toEqual([])
  })

  it('show-all links search the section for what was typed', () => {
    expect(showAllPath('contacts', ' al ')).toBe('/dashboard/contacts?search=al')
    expect(showAllPath('appResults', 'coin flip')).toBe('/dashboard/apps?search=coin%20flip')
    expect(showAllPath('activity', '1500')).toBe('/dashboard/activity?search=1500')
  })

  it('an app listed under Apps replaces its "Open <app>" command', () => {
    const groups = groupContent(appItems([{ name: 'Coin Flip', domain: 'coinflip.app' }], [], appWords), 'coin')
    expect([...supersededCommandIds(groups)]).toEqual(['apps.open.coinflip.app'])
    expect(supersededCommandIds(groupContent(people, 'ali')).size).toBe(0)
  })

  it('prefix scoring: amounts from two digits, ignoring separators and sign', () => {
    expect(prefixScore(['1500'], '15')).toBeGreaterThan(0)
    expect(prefixScore(['1500'], '1')).toBe(0)
    expect(prefixScore(['1500'], '+1 500')).toBeGreaterThan(0)
    expect(prefixScore(['deadbeef'], 'dead')).toBeGreaterThan(0)
    expect(prefixScore(['deadbeef'], 'dea')).toBe(0)
    expect(scoreContent({ id: 'x', title: 'Payments' }, 'pay')).toBe(scoreCommand({ id: 'x', title: 'Payments' }, 'pay'))
  })
})

describe('palette: chats, messages and collectibles', () => {
  const chats = chatItems([
    { id: 'w1', kind: 'workspace', title: 'Agent Lab' },
    { id: 'c1', kind: 'channel', title: '#general', subtitle: 'Agent Lab', lastAt: '2026-12-15T10:00:00Z' },
    { id: 'd1', kind: 'dm', title: 'Bitden Hocdex', keywords: ['Bitden Hocdex'], lastAt: '2026-12-14T10:00:00Z' },
  ])

  it('finds workspaces, channels (also by their workspace) and chats, and links to them in Messages', () => {
    const [group] = groupContent(chats, 'agent')
    expect(group.id).toBe('chats')
    expect(group.items.map(i => i.title)).toEqual(['Agent Lab', '#general'])
    expect(group.items[0].action).toEqual({ type: 'route', path: '/dashboard/messages?ws=w1' })
    expect(group.items[1].action).toEqual({ type: 'route', path: '/dashboard/messages?chat=c1' })
    expect(groupContent(chats, 'general')[0].items.map(i => i.id)).toEqual(['chat:c1'])
    expect(groupContent(chats, 'bitden')[0].items.map(i => i.id)).toEqual(['chat:d1'])
  })

  it('keeps found messages as found, newest first, and links to the message or its thread', () => {
    const found = messageItems([
      { chat: 'c1', id: 'm2', text: 'the invoice is   ready', who: 'You', where: '#general', when: '9:56 AM' },
      { chat: 'c1', id: 'm1', thread: 'p1', text: 'about that invoice', who: 'Bitden Hocdex', where: '#general', when: 'Dec 14' },
    ])
    expect(found[0]).toMatchObject({ title: 'the invoice is ready', subtitle: 'You · #general · 9:56 AM', action: { type: 'route', path: '/dashboard/messages?chat=c1&msg=m2' } })
    expect(found[1].action).toEqual({ type: 'route', path: '/dashboard/messages?chat=c1&thread=p1' })
    // Matched by their own search: shown whatever the palette's own scoring would say, in order, with no "Show all".
    const many = messageItems(Array.from({ length: 12 }, (_, i) => ({ chat: 'c', id: `m${i}`, text: `x${i}`, who: '', where: '', when: '' })))
    const [group] = groupContent(many, 'zzz', (section, q, total) => ({ id: `more:${section}`, section, title: 'more', more: true, action: { type: 'route', path: showAllPath(section, q) } }) as ContentItem)
    expect(group.items.map(i => i.id)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map(id => `message:c:${id}`))
  })

  it('finds collectibles by name, collection or txid, and opens the item in its collection', () => {
    const items = collectibleItems([
      { outpoint: 'ab12cd34ef.0', txid: 'ab12cd34ef', name: 'Rare Frog #7', collectionId: 'frogs-1x', collectionName: 'Frogs', tags: ['green'] },
      { outpoint: 'ff00.1', txid: 'ff00', name: 'Moon', collectionId: 'sky-2', collectionName: 'Sky' },
    ], 'main')
    expect(groupContent(items, 'frogs')[0].items.map(i => i.title)).toEqual(['Rare Frog #7'])
    expect(groupContent(items, 'green')[0].items.map(i => i.title)).toEqual(['Rare Frog #7'])
    expect(groupContent(items, 'ab12')[0].items.map(i => i.title)).toEqual(['Rare Frog #7'])
    expect(items[0].action).toEqual({ type: 'route', path: '/dashboard/collectibles/frogs-1x?item=ab12cd34ef.0' })
    expect(items[1].subtitle).toBe('Sky')
  })

  it('shows the part of a long message that matched', () => {
    const text = `${'a'.repeat(100)} the word needle sits here ${'b'.repeat(100)}`
    const cut = excerptAround(text, 'NEEDLE', 40)
    expect(cut.startsWith('…') && cut.endsWith('…')).toBe(true)
    expect(cut).toContain('needle')
    expect(excerptAround('short one', 'one')).toBe('short one')
  })
})
