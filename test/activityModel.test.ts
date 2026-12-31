import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_FILTERS, STATUS_KEYS, activityDirection, activityState, countByFilter, fallbackTitleKey, isCopyShortcut,
  matchesFilter, matchesSearch, parseFilter, selectedActivity, shortTxid, statusKeys, visibleActivity,
} from '../src/lib/pages/Dashboard/activity/activityModel'

const txid = (c: string) => c.repeat(64)
const action = (satoshis: number, status: string, description = '', id = 'a', labels?: string[]) =>
  ({ satoshis, status, description, txid: txid(id), labels }) as any

const received = action(1500, 'completed', 'Coffee refund', 'a')
const sent = action(-2500, 'unproven', 'Tip for article', 'b')
const token = action(0, 'completed', 'Ticket moved', 'c')
const broken = action(-700, 'failed', 'Failed send', 'd')
const held = action(-100, 'nosend', '', 'e', ['app:example.com'])
const all = [received, sent, token, broken, held]

describe('activity: direction and state', () => {
  it('reads money in, money out, and nothing moved from the amount', () => {
    expect(activityDirection(received)).toBe('in')
    expect(activityDirection(sent)).toBe('out')
    expect(activityDirection(token)).toBe('neutral')
  })
  it('keeps the saved recorded filter independent of block inclusion', () => {
    expect(activityState('completed')).toBe('confirmed')
    expect(activityState('failed')).toBe('failed')
    expect(activityState('unproven')).toBe('confirmed')
    for (const status of ['sending', 'unsigned', 'unprocessed', 'nosend', 'nonfinal', 'something-new']) expect(activityState(status)).toBe('pending')
  })
  it('keeps the selected payment when a refresh reorders groups or removes it from Pending', () => {
    const before = { ...sent, status: 'sending' }
    const after = [received, { ...sent }, token]
    expect(visibleActivity(after, 'pending', '')).toEqual([])
    expect(selectedActivity(before, after)).toBe(after[1])
    expect(selectedActivity(before, [received])).toBeNull()
    expect(selectedActivity(before, [sent, { ...sent }])).toBeNull()
    const unnamed = { ...held, txid: '' }
    expect(selectedActivity(unnamed, [unnamed])).toBe(unnamed)
    expect(selectedActivity(unnamed, [{ ...unnamed }])).toBeNull()
  })
  it('names a row without a description by its direction', () => {
    expect(fallbackTitleKey(received)).toBe('activity_v2_title_received')
    expect(fallbackTitleKey(sent)).toBe('activity_v2_title_sent')
    expect(fallbackTitleKey(held)).toBe('activity_v2_title_neutral')
    expect(fallbackTitleKey(broken)).toBe('activity_v2_title_neutral')
    expect(fallbackTitleKey(token)).toBe('activity_v2_title_neutral')
  })
  it('has a label and an explanation for every status, and none for unknown ones', () => {
    for (const keys of Object.values(STATUS_KEYS)) { expect(keys.label).toMatch(/^activity_v2_status_/); expect(keys.explain).toMatch(/_explain$/) }
    for (const status of ['unproven', 'completed']) {
      expect(statusKeys(status, { ...sent, labels: ['peerpay', 'outbound'] })?.label).toBe('activity_v2_status_submitted')
      expect(statusKeys(status, sent)?.label).toBe('activity_v2_status_completed')
      expect(statusKeys(status, received)?.label).toBe('activity_v2_direction_in')
      expect(statusKeys(status, token)?.label).toBe('activity_v2_status_completed')
      expect(statusKeys(status, { ...held, labels: ['admin originator example.com'] })?.label).toBe('activity_v2_status_completed')
    }
    expect(statusKeys('toString')).toBeNull()
    expect(statusKeys('something-new')).toBeNull()
  })
})

describe('activity: filters', () => {
  it('keeps zero-satoshi actions out of Received and Sent, and pending excludes recorded payments', () => {
    expect(all.filter(a => matchesFilter(a, 'received'))).toEqual([received])
    expect(all.filter(a => matchesFilter(a, 'sent'))).toEqual([sent, broken, held])
    expect(all.filter(a => matchesFilter(a, 'pending'))).toEqual([held])
    expect(all.filter(a => matchesFilter(a, 'all'))).toEqual(all)
  })
  it('counts what each filter would show', () => {
    expect(countByFilter(all)).toEqual({ all: 5, received: 1, sent: 3, pending: 1 })
    expect(countByFilter([])).toEqual({ all: 0, received: 0, sent: 0, pending: 0 })
  })
  it('restores only filters it knows, falling back to All', () => {
    for (const filter of ACTIVITY_FILTERS) expect(parseFilter(filter)).toBe(filter)
    expect(parseFilter('')).toBe('all')
    expect(parseFilter(null)).toBe('all')
    expect(parseFilter('archived')).toBe('all')
  })
})

describe('activity: search', () => {
  it('matches description words in any order and case', () => {
    expect(matchesSearch(sent, 'ARTICLE tip')).toBe(true)
    expect(matchesSearch(sent, 'coffee')).toBe(false)
    expect(matchesSearch(sent, '   ')).toBe(true)
  })
  it('matches any part of a transaction ID, raw or shown status, and labels', () => {
    expect(matchesSearch(sent, 'bbbbbb')).toBe(true)
    expect(matchesSearch(sent, 'unproven')).toBe(true)
    expect(matchesSearch(sent, 'submitted', 'Submitted')).toBe(true)
    expect(matchesSearch(held, 'example.com')).toBe(true)
  })
  it('matches amounts in satoshis, ignoring sign and separators', () => {
    expect(matchesSearch(received, '1500')).toBe(true)
    expect(matchesSearch(received, '1,500')).toBe(true)
    expect(matchesSearch(sent, '-2500')).toBe(true)
    expect(matchesSearch(sent, '9999')).toBe(false)
  })
  it('filters, then searches, keeping the wallet order', () => {
    expect(visibleActivity(all, 'sent', 'f')).toEqual([sent, broken])
    expect(visibleActivity(all, 'all', '')).toEqual(all)
    expect(visibleActivity(all, 'received', 'tip')).toEqual([])
  })
})

describe('activity: small helpers', () => {
  it('shortens a transaction ID to its ends, and leaves short ones alone', () => {
    expect(shortTxid('0123456789abcdef0123')).toBe('012345…ef0123')
    expect(shortTxid('abc')).toBe('abc')
    expect(shortTxid(undefined)).toBe('')
  })
  it('takes ⌘C on macOS and Ctrl+C elsewhere, with no other modifier', () => {
    const key = (k: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods })
    expect(isCopyShortcut(key('c', { metaKey: true }), true)).toBe(true)
    expect(isCopyShortcut(key('C', { metaKey: true }), true)).toBe(true)
    expect(isCopyShortcut(key('c', { ctrlKey: true }), true)).toBe(false)
    expect(isCopyShortcut(key('c', { ctrlKey: true }), false)).toBe(true)
    expect(isCopyShortcut(key('c', { metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(isCopyShortcut(key('c'), true)).toBe(false)
  })
})

describe('activity page source', () => {
  const read = (file: string) => readFileSync(join(__dirname, '../src/lib', file), 'utf8')
  it('masks amounts with the home "Hide balance" and follows it as it changes', () => {
    const page = read('pages/Dashboard/Activity.tsx')
    expect(page).toMatch(/const \[masked, setMasked\] = useHideBalance\(\)/)
    expect(page).toMatch(/<ActivityList [^\n]*masked=\{masked\}/)
    expect(read('pages/Dashboard/activity/useHideBalance.ts')).toMatch(/addEventListener\(HIDE_BALANCE_CHANGED_EVENT, changed\)/)
    // the details sheet hides the amount too, on the home screen as well as here
    expect(page).toMatch(/<ActivityDetails action=\{selected\}[^\n]*masked=\{masked\}/)
  })
  it('makes the filters labelled tabs that control the list, and announces result counts', () => {
    const filters = read('pages/Dashboard/activity/ActivityFilters.tsx')
    expect(filters).toMatch(/<Tabs value=\{value\}[^\n]*aria-label=\{t\('activity_v2_filter_label'\)\}/)
    expect(filters).toMatch(/aria-controls=\{ACTIVITY_PANEL_ID\}/)
    expect(read('pages/Dashboard/Activity.tsx')).toMatch(/id=\{ACTIVITY_PANEL_ID\} role="tabpanel" aria-labelledby=\{activityTabId\(filter\)\}/)
    expect(read('pages/Dashboard/Activity.tsx')).toMatch(/<Box role="status" sx=\{visuallyHidden\}>\{announcement\}<\/Box>/)
  })
  it('keeps the filter per wallet and network for the session', () => {
    const page = read('pages/Dashboard/Activity.tsx')
    expect(page).toMatch(/filterKey = scopedViewKey\(ACTIVITY_FILTER_VIEW_KEY, \{ chain, identityKey: activeProfile\?\.identityKey \}\)/)
    expect(page).toMatch(/if \(filterFor !== filterKey\) \{ setFilterFor\(filterKey\); setFilterState\(parseFilter\(readSession\(filterKey\)\)\) \}/)
  })
})

import { NO_ADVANCED_FILTER, activityApp, activityKind, activityTags, advancedCount, filterOptions, isTagLabel, matchesAdvanced, parseAdvanced, toggleAdvanced } from '../src/lib/pages/Dashboard/activity/activityModel'

describe('activity: advanced filters', () => {
  const addressIn = action(5000, 'completed', 'Received BSV at address', 'f', ['legacy', 'inbound', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', 'ts:1796633439801'])
  const peer = action(-800, 'unproven', 'Sent BSV', 'g', ['peerpay', 'outbound', '02' + 'a'.repeat(64)])
  const topUp = action(10000, 'completed', 'Funding', 'h', ['wallet-funding', 'inbound'])
  const card = action(-1, 'completed', 'Advent calendar card, door 3', 'i', ['advent calendar card', 'admin originator https://advent.example/', 'admin month 2026-12', '1ltxge1jqy9kcdheuiqppswmqr1ctapuvm'])
  const plain = action(0, 'failed', 'Something', 'j')
  const list = [addressIn, peer, topUp, card, plain]

  it('sorts actions into types from the labels the wallet writes', () => {
    expect(list.map(activityKind)).toEqual(['address', 'identity', 'funding', 'app', 'other'])
    expect(activityApp(card)).toBe('advent.example')
  })
  it('shows only labels people would recognise as tags', () => {
    expect(activityTags(card)).toEqual(['advent calendar card'])
    expect(activityTags(addressIn)).toEqual([])
    for (const label of ['inbound', 'ts:1', 'to-address:1abc', 'admin month 2026-12', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', '02' + 'b'.repeat(64), '1ltxge1jqy9kcdheuiqppswmqr1ctapuvm', 'reference 56ad6796a7521e']) expect(isTagLabel(label)).toBe(false)
    expect(isTagLabel('game reward')).toBe(true)
  })
  it('counts every choice in what is loaded', () => {
    const options = filterOptions(list)
    expect(options.states).toEqual({ confirmed: 4, pending: 0, failed: 1 })
    expect(options.kinds).toEqual({ address: 1, identity: 1, funding: 1, app: 1, other: 1 })
    expect(options.apps).toEqual([{ value: 'advent.example', count: 1 }])
    expect(options.tags).toEqual([{ value: 'advent calendar card', count: 1 }])
  })
  it('matches any choice within a group and all groups together', () => {
    const payments = toggleAdvanced(toggleAdvanced(NO_ADVANCED_FILTER, 'kinds', 'address'), 'kinds', 'identity')
    expect(list.filter(a => matchesAdvanced(a, payments))).toEqual([addressIn, peer])
    const confirmedPayments = toggleAdvanced(payments, 'states', 'confirmed')
    expect(list.filter(a => matchesAdvanced(a, confirmedPayments))).toEqual([addressIn, peer])
    expect(advancedCount(confirmedPayments)).toBe(3)
    expect(toggleAdvanced(payments, 'kinds', 'address').kinds).toEqual(['identity'])
  })
  it('bounds the amount either way', () => {
    expect(list.filter(a => matchesAdvanced(a, { ...NO_ADVANCED_FILTER, min: 800, max: 5000 }))).toEqual([addressIn, peer])
  })
  it('filters by app and tag', () => {
    expect(list.filter(a => matchesAdvanced(a, { ...NO_ADVANCED_FILTER, apps: ['advent.example'] }))).toEqual([card])
    expect(list.filter(a => matchesAdvanced(a, { ...NO_ADVANCED_FILTER, tags: ['advent calendar card'] }))).toEqual([card])
  })
  it('restores only what this version knows from the session', () => {
    expect(parseAdvanced('{"states":["pending","nope"],"kinds":["app",3],"apps":["a.com"],"tags":["x"],"min":-1,"max":12.7}')).toEqual({ states: ['pending'], kinds: ['app'], apps: ['a.com'], tags: ['x'], min: null, max: 12, when: 'any', from: null, to: null })
    expect(parseAdvanced('not json')).toEqual(NO_ADVANCED_FILTER)
    expect(parseAdvanced(null)).toEqual(NO_ADVANCED_FILTER)
  })
})

import { knownDescriptionKey } from '../src/lib/pages/Dashboard/activity/activityModel'

describe('activity: library descriptions in plain words', () => {
  it('names what libraries do for the wallet, and leaves app descriptions alone', () => {
    expect(knownDescriptionKey('Anoint host for overlay routing')).toBe('activity_known_findable_on')
    expect(knownDescriptionKey('Grant 3 permissions')).toBe('activity_known_permission_granted')
    expect(knownDescriptionKey('Grant protocol permission')).toBe('activity_known_permission_granted')
    expect(knownDescriptionKey('Add Contact')).toBe('activity_known_contact_added')
    expect(knownDescriptionKey('Advent calendar card, door 5 #7')).toBeNull()
    expect(knownDescriptionKey(undefined)).toBeNull()
  })
})

import { ACTION_TIME_QUERY_LABEL, actionTimeOf, amountDigits, dayHeading, groupByDay, localDay } from '../src/lib/pages/Dashboard/activity/activityModel'
import { readActionTimes } from '../src/lib/pages/Dashboard/activity/readActionTimes'

describe('activity: search by name, plain description and amount', () => {
  it('matches the words the screen adds (a contact or app name, a plain description)', () => {
    expect(matchesSearch(sent, 'alice', '', ['Alice Smith'])).toBe(true)
    expect(matchesSearch(sent, 'alice tip', '', ['Alice Smith'])).toBe(true)
    expect(matchesSearch(sent, 'bob', '', ['Alice Smith'])).toBe(false)
    expect(matchesSearch(token, 'findable', '', [null, undefined, 'Findable on the network'])).toBe(true)
  })
  it('matches a name and an amount together, with or without separators', () => {
    expect(matchesSearch(sent, 'alice 2,500', '', ['Alice'])).toBe(true)
    expect(matchesSearch(sent, 'alice 2500', '', ['Alice'])).toBe(true)
    expect(matchesSearch(sent, 'alice 9,999', '', ['Alice'])).toBe(false)
    expect(matchesSearch(received, '1 500')).toBe(true)
    expect(matchesSearch(received, "1'500")).toBe(true)
  })
  it('matches a transaction ID prefix', () => {
    const one = { ...sent, txid: '3f2a9c' + '0'.repeat(58) }
    expect(matchesSearch(one, '3F2A9C')).toBe(true)
    expect(matchesSearch(one, '3f2a9d')).toBe(false)
  })
  it('reads a typed number without its separators and sign', () => {
    expect(amountDigits('1,500')).toBe('1500')
    expect(amountDigits('-2 500')).toBe('2500')
    expect(amountDigits('1.5k')).toBeNull()
    expect(amountDigits('')).toBeNull()
  })
  it('only asks for extra words while searching, and passes each action to them', () => {
    let calls = 0
    const words = (a: any) => { calls++; return a === sent ? ['Alice'] : [] }
    expect(visibleActivity(all, 'all', '', undefined, undefined, words)).toEqual(all)
    expect(calls).toBe(0)
    expect(visibleActivity(all, 'all', 'alice', undefined, undefined, words)).toEqual([sent])
    expect(visibleActivity(all, 'received', 'alice', undefined, undefined, words)).toEqual([])
  })
})

describe('activity: times and days', () => {
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime()
  it('reads the BRC-114 time label and the address-payment ts: label', () => {
    expect(ACTION_TIME_QUERY_LABEL).toBe('action time from 0')
    expect(actionTimeOf({ labels: ['legacy', 'action time 1741770000000'] })).toBe(1741770000000)
    expect(actionTimeOf({ labels: ['ts:1741770000001'] })).toBe(1741770000001)
    expect(actionTimeOf({ labels: ['action time soon', 'ts:', 'ts:0'] })).toBeUndefined()
    expect(actionTimeOf({})).toBeUndefined()
  })
  it('never shows the time label as a tag', () => {
    expect(isTagLabel('action time 1741770000000')).toBe(false)
  })
  it('counts days in local time', () => {
    expect(localDay(at(2026, 3, 12, 0)) ).toBe(localDay(at(2026, 3, 12, 23)))
    expect(localDay(at(2026, 3, 13, 0)) - localDay(at(2026, 3, 12, 23))).toBe(1)
  })
  it('groups runs of one day, keeping the order and the flat index of each first row', () => {
    const items = [
      { id: 'a', t: at(2026, 3, 12, 18) }, { id: 'b', t: at(2026, 3, 12, 9) },
      { id: 'c', t: undefined }, { id: 'd', t: at(2026, 3, 10) }, { id: 'e', t: at(2025, 12, 31) },
    ]
    const groups = groupByDay(items, item => item.t)
    expect(groups.map(g => g.items.map(i => i.id))).toEqual([['a', 'b', 'c'], ['d'], ['e']])
    expect(groups.map(g => g.start)).toEqual([0, 3, 4])
    expect(groups[0].day).toBe(localDay(at(2026, 3, 12)))
  })
  it('puts undated rows at the top with the first dated day, and makes one headless group when nothing is dated', () => {
    const top = groupByDay([{ t: undefined }, { t: at(2026, 3, 12) }], item => item.t)
    expect(top).toHaveLength(1)
    expect(top[0].time).toBe(at(2026, 3, 12))
    const none = groupByDay([{ t: undefined }, { t: undefined }], item => item.t)
    expect(none).toEqual([{ day: null, time: null, start: 0, items: [{ t: undefined }, { t: undefined }] }])
    expect(groupByDay([], () => 1)).toEqual([])
  })
  it('names days: Today, Yesterday, the weekday this past week, then the date (with the year when not this year)', () => {
    const now = at(2026, 3, 12, 10) // a Thursday
    const words = { today: 'Today', yesterday: 'Yesterday' }
    expect(dayHeading(at(2026, 3, 12, 1), now, 'en-GB', words)).toBe('Today')
    expect(dayHeading(at(2026, 3, 13), now, 'en-GB', words)).toBe('Today') // clock skew
    expect(dayHeading(at(2026, 3, 11, 23), now, 'en-GB', words)).toBe('Yesterday')
    expect(dayHeading(at(2026, 3, 10), now, 'en-GB', words)).toBe('Tuesday')
    expect(dayHeading(at(2026, 3, 6), now, 'en-GB', words)).toBe('Friday')
    expect(dayHeading(at(2026, 3, 5), now, 'en-GB', words)).toBe('5 March')
    expect(dayHeading(at(2025, 11, 2), now, 'en-GB', words)).toBe('2 November 2025')
  })
  it('follows the language, capitalising a weekday as a heading', () => {
    const now = at(2026, 3, 12, 10)
    const words = { today: 'Hoy', yesterday: 'Ayer' }
    expect(dayHeading(at(2026, 3, 10), now, 'es', words)).toBe('Martes')
    expect(dayHeading(at(2026, 3, 5), now, 'es', words)).toBe('5 de marzo')
    expect(dayHeading(at(2026, 3, 5), now, 'en', words)).toBe('March 5')
    expect(dayHeading(at(2026, 3, 5), now, 'not a locale!!', words)).toMatch(/5/)
  })
})

describe('activity: reading times from the wallet', () => {
  const fakeWallet = (total: number, labelFor: (i: number) => string[] = i => [`action time ${1_000_000 + i}`]) => {
    const calls: any[] = []
    const wallet = {
      calls,
      listActions: async (args: any) => {
        calls.push(args)
        const from = args.offset ?? 0, to = Math.min(total, from + args.limit)
        const actions = Array.from({ length: Math.max(0, to - from) }, (_, k) => ({ txid: `tx${from + k}`, labels: labelFor(from + k) }))
        return { totalActions: total, actions }
      },
    }
    return wallet
  }
  it('asks with the BRC-114 label and labels, for the newest `count` actions', async () => {
    const wallet = fakeWallet(50)
    const times = await readActionTimes(wallet as any, 'admin.test', 10)
    expect(wallet.calls[0]).toMatchObject({ labels: ['action time from 0'], includeLabels: true })
    expect([...times.keys()]).toEqual(Array.from({ length: 10 }, (_, k) => `tx${40 + k}`))
    expect(times.get('tx49')).toBe(1_000_049)
  })
  it('reads everything in one page when it fits, and nothing when the wallet has no times', async () => {
    const small = fakeWallet(5)
    expect((await readActionTimes(small as any, 'admin.test', 30)).size).toBe(5)
    expect(small.calls).toHaveLength(1)
    expect((await readActionTimes(fakeWallet(5, () => ['legacy']) as any, 'admin.test', 30)).size).toBe(0)
    expect((await readActionTimes(fakeWallet(0) as any, 'admin.test', 30)).size).toBe(0)
  })
  it('pages past 1000', async () => {
    const wallet = fakeWallet(2500)
    const times = await readActionTimes(wallet as any, 'admin.test', 2500)
    expect(times.size).toBe(2500)
    expect(wallet.calls.every((c: any) => c.limit <= 1000)).toBe(true)
  })
})

describe('activity page: days, search link and export', () => {
  const page = () => readFileSync(join(__dirname, '../src/lib/pages/Dashboard/Activity.tsx'), 'utf8')
  it('groups the page list by day, in labelled groups', () => {
    expect(page()).toMatch(/const times = useActionTimes\(actions\)/)
    expect(page()).toMatch(/<ActivityList [^\n]*times=\{times\}/)
    expect(page()).toMatch(/role="group" aria-labelledby=\{id\}/)
  })
  it('opens ?search=… once, alongside ?filter=…', () => {
    expect(page()).toMatch(/params\.get\('search'\)/)
    expect(page()).toMatch(/params\.get\('filter'\)/)
    expect(page()).toMatch(/historyNav\.replace\(\{ pathname: location\.pathname, search: '' \}\)/)
  })
  it('exports through the app\'s save path, reading all activity first, and offers it in the palette', () => {
    expect(page()).toMatch(/readRecentActions\(wallet, adminOriginator, totalActions\)/)
    expect(page()).toMatch(/onDownloadFile\(new Blob\(\[csv\], \{ type: 'text\/csv;charset=utf-8' \}\)/)
    expect(page()).toMatch(/id: 'activity\.export-csv'/)
  })
})
