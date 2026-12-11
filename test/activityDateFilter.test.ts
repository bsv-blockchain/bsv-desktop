/**
 * Activity's When filter (by local calendar day, actions with no time only for "Any time"), its
 * chip, and keeping the Filters sheet's choices on this computer per wallet and network.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { WalletAction } from '@bsv/sdk'
import { NO_ADVANCED_FILTER, advancedCount, dateFilterOn, dateOfDay, dateRangeBad, dayOfDate, localDay, matchesAdvanced, matchesWhen, parseAdvanced, visibleActivity, type AdvancedFilter } from '../src/lib/pages/Dashboard/activity/activityModel'
import { whenChipLabel } from '../src/lib/pages/Dashboard/activity/ActivityFilterSheet'
import { readLocal, scopedViewKey, writeChoice } from '../src/lib/pages/Dashboard/viewState'

const read = (file: string) => readFileSync(join(__dirname, '../src/lib', file), 'utf8')
/** A local moment (the machine's time zone, like the app). */
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const action = (txid: string, labels: string[] = []) => ({ txid, satoshis: 100, status: 'completed', description: txid, labels, isOutgoing: false, version: 1, lockTime: 0 }) as unknown as WalletAction
const when = (filter: Partial<AdvancedFilter>): AdvancedFilter => ({ ...NO_ADVANCED_FILTER, ...filter })

describe('activity: the When filter', () => {
  const now = at(2026, 3, 12, 9, 30)

  it('reads date fields as local days, and only real dates', () => {
    expect(dayOfDate('2026-03-12')).toBe(localDay(at(2026, 3, 12, 0, 0)))
    expect(dayOfDate('2026-03-12')).toBe(localDay(at(2026, 3, 12, 23, 59)))
    expect(dateOfDay(dayOfDate('2026-03-12')!)).toBe('2026-03-12')
    for (const bad of ['2026-02-30', '2026-13-01', '12/03/2026', '', null, undefined]) expect(dayOfDate(bad)).toBeNull()
  })

  it('keeps today from midnight to midnight, local time', () => {
    const today = when({ when: 'today' })
    expect(matchesWhen(at(2026, 3, 12, 0, 0), today, now)).toBe(true)
    expect(matchesWhen(at(2026, 3, 12, 23, 59), today, now)).toBe(true)
    expect(matchesWhen(at(2026, 3, 11, 23, 59), today, now)).toBe(false)
  })

  it('counts today in the last 7 and 30 days', () => {
    const week = when({ when: '7d' }), month = when({ when: '30d' })
    expect(matchesWhen(at(2026, 3, 6, 0, 1), week, now)).toBe(true) // 6 days back
    expect(matchesWhen(at(2026, 3, 5, 23, 59), week, now)).toBe(false) // 7 days back
    expect(matchesWhen(at(2026, 2, 11, 0, 1), month, now)).toBe(true) // 29 days back
    expect(matchesWhen(at(2026, 2, 10, 23, 59), month, now)).toBe(false)
  })

  it('takes a custom range with both ends included, or open at one end', () => {
    const range = when({ when: 'custom', from: '2026-03-01', to: '2026-03-05' })
    expect(matchesWhen(at(2026, 3, 1, 0, 0), range, now)).toBe(true)
    expect(matchesWhen(at(2026, 3, 5, 23, 59), range, now)).toBe(true)
    expect(matchesWhen(at(2026, 2, 28, 23, 59), range, now)).toBe(false)
    expect(matchesWhen(at(2026, 3, 6, 0, 0), range, now)).toBe(false)
    expect(matchesWhen(at(2030, 1, 1), when({ when: 'custom', from: '2026-03-01' }), now)).toBe(true)
    expect(matchesWhen(at(2020, 1, 1), when({ when: 'custom', to: '2026-03-01' }), now)).toBe(true)
    expect(dateRangeBad(when({ when: 'custom', from: '2026-03-05', to: '2026-03-01' }))).toBe(true)
    expect(dateRangeBad(range)).toBe(false)
  })

  it('is off for Any time and for a custom range with no dates', () => {
    expect(dateFilterOn(NO_ADVANCED_FILTER)).toBe(false)
    expect(dateFilterOn(when({ when: 'custom' }))).toBe(false)
    expect(advancedCount(when({ when: 'custom' }))).toBe(0)
    expect(advancedCount(when({ when: '7d' }))).toBe(1)
  })

  it('leaves out actions with no time unless it is Any time', () => {
    const times = new Map([['new', at(2026, 3, 12, 8)], ['old', at(2025, 1, 1)]])
    const list = [action('new'), action('old'), action('undated'), action('labelled', ['action time ' + at(2026, 3, 10)])]
    const dates = { timeOf: (a: WalletAction) => times.get(a.txid!) ?? (a.labels?.[0] ? Number(a.labels[0].slice(12)) : undefined), now }
    expect(visibleActivity(list, 'all', '', undefined, NO_ADVANCED_FILTER, undefined, dates).map(a => a.txid)).toEqual(['new', 'old', 'undated', 'labelled'])
    expect(visibleActivity(list, 'all', '', undefined, when({ when: '7d' }), undefined, dates).map(a => a.txid)).toEqual(['new', 'labelled'])
    expect(visibleActivity(list, 'all', '', undefined, when({ when: 'custom', to: '2025-12-31' }), undefined, dates).map(a => a.txid)).toEqual(['old'])
    // without times given, an action's own time label is used
    expect(matchesAdvanced(action('labelled', ['action time ' + at(2026, 3, 10)]), when({ when: 'custom', from: '2026-03-10', to: '2026-03-10' }))).toBe(true)
    expect(matchesAdvanced(action('undated'), when({ when: 'custom', from: '2026-03-10' }))).toBe(false)
  })

  it('says the date on its chip', () => {
    const t = (key: string, options?: Record<string, unknown>) => `${key}${options ? JSON.stringify(options) : ''}`
    expect(whenChipLabel(when({ when: '7d' }), t, 'en')).toBe('datetrust_when_7d')
    expect(whenChipLabel(when({ when: 'today' }), t, 'en')).toBe('actx_today')
    expect(whenChipLabel(NO_ADVANCED_FILTER, t, 'en')).toBe('')
    expect(whenChipLabel(when({ when: 'custom', from: '2026-03-12', to: '2026-03-20' }), t, 'en-GB')).toBe('datetrust_when_chip_range{"from":"12 Mar 2026","to":"20 Mar 2026"}')
    expect(whenChipLabel(when({ when: 'custom', from: '2026-03-12' }), t, 'en-GB')).toBe('datetrust_when_chip_from{"date":"12 Mar 2026"}')
  })
})

describe('activity: the sheet\'s filters are kept on this computer', () => {
  const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } } }

  it('round-trips every filter, the date as chosen (relative stays relative)', () => {
    const store = memory()
    const key = scopedViewKey('view.activity.advanced', { chain: 'main', identityKey: '02aa' })
    const chosen: AdvancedFilter = { states: ['pending'], kinds: ['address'], apps: ['a.com'], tags: ['x'], min: 5, max: 900, when: '30d', from: null, to: null }
    writeChoice(key, JSON.stringify(chosen), store)
    expect(parseAdvanced(readLocal(key, store))).toEqual(chosen)
    const custom = { ...NO_ADVANCED_FILTER, when: 'custom' as const, from: '2026-03-01', to: '2026-03-05' }
    writeChoice(key, JSON.stringify(custom), store)
    expect(parseAdvanced(readLocal(key, store))).toEqual(custom)
    // Clear writes nothing back
    writeChoice(key, '', store)
    expect(parseAdvanced(readLocal(key, store))).toEqual(NO_ADVANCED_FILTER)
    // another wallet or network never sees them
    expect(readLocal(scopedViewKey('view.activity.advanced', { chain: 'test', identityKey: '02aa' }), store)).toBe('')
  })

  it('drops what this version does not know', () => {
    expect(parseAdvanced('{"when":"yesterday","from":"2026-02-30","to":"soon"}')).toEqual(NO_ADVANCED_FILTER)
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } }
    expect(readLocal('k', broken)).toBe('')
  })

  it('is read from and written to localStorage by the page, per wallet and network', () => {
    const page = read('pages/Dashboard/Activity.tsx')
    expect(page).toMatch(/advancedKey = scopedViewKey\(ACTIVITY_ADVANCED_VIEW_KEY, \{ chain, identityKey: activeProfile\?\.identityKey \}\)/)
    expect(page).toMatch(/parseAdvanced\(readLocal\(advancedKey\)\)/)
    expect(page).toMatch(/writeChoice\(advancedKey, advancedCount\(value\) \? JSON\.stringify\(value\) : ''\)/)
    // the CSV takes the same filters, the date included
    expect(page).toMatch(/const rows = visibleActivity\(everything, filter, search, statusLabel, advanced, searchText, \{ timeOf:/)
  })
})
