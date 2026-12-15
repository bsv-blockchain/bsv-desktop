import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addLocalDays, buildBalanceHistory, chartCoords, countsTowardBalance, daySlot, smoothPath, startOfLocalDay, worthDrawing } from '../src/lib/pages/Dashboard/home/balanceHistory'

// Day boundaries are local; pin a zone with a DST change inside the tests' windows.
const savedTz = process.env.TZ
beforeAll(() => { process.env.TZ = 'America/New_York' })
afterAll(() => { process.env.TZ = savedTz })

const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const act = (txid: string, satoshis: number, status = 'completed') => ({ txid, satoshis, status } as any)

describe('balanceHistory', () => {
  it('counts only completed and unproven actions', () => {
    expect(countsTowardBalance('completed')).toBe(true)
    expect(countsTowardBalance('unproven')).toBe(true)
    expect(countsTowardBalance('failed')).toBe(false)
    expect(countsTowardBalance('sending')).toBe(false)
  })

  it('has no history without times (storage without the time label)', () => {
    expect(buildBalanceHistory({ balance: 1000, actions: [act('a', 500)], times: new Map(), now: local(2026, 12, 7) })).toBeNull()
    expect(buildBalanceHistory({ balance: null, actions: [act('a', 500)], times: new Map([['a', local(2026, 12, 1)]]), now: local(2026, 12, 7) })).toBeNull()
  })

  it('walks back from today, carrying days with no actions (gaps) forward', () => {
    const now = local(2026, 12, 7, 15)
    const times = new Map([['a', local(2026, 11, 20)], ['b', local(2026, 12, 3, 9)], ['c', local(2026, 12, 3, 18)]])
    // newest first, as the wallet lists them; 3 of 5 loaded, so capped
    const history = buildBalanceHistory({ balance: 4500, actions: [act('c', -300), act('b', 1200), act('a', 2000)], times, totalActions: 5, now })!
    expect(history.full).toBe(false)
    // Capped: starts on the oldest loaded action's day, not 30 days back.
    expect(history.points[0]).toEqual({ day: local(2026, 11, 20, 0), balance: 3600 })
    const byDay = new Map(history.points.map(p => [p.day, p.balance]))
    expect(byDay.get(local(2026, 11, 25, 0))).toBe(3600) // a gap: the same as the day before
    expect(byDay.get(local(2026, 12, 2, 0))).toBe(3600)
    expect(byDay.get(local(2026, 12, 3, 0))).toBe(4500) // both of the 3rd's actions in its end
    expect(history.points[history.points.length - 1]).toEqual({ day: local(2026, 12, 7, 0), balance: 4500 })
    expect(history.change).toBe(900)
  })

  it('covers the whole 30 days when every action is loaded and older ones exist', () => {
    const now = local(2026, 12, 7)
    const times = new Map([['a', local(2026, 9, 1)], ['b', local(2026, 12, 1)]])
    const history = buildBalanceHistory({ balance: 1500, actions: [act('b', 500), act('a', 1000)], times, totalActions: 2, now })!
    expect(history.points).toHaveLength(30)
    expect(history.full).toBe(true)
    expect(history.points[0]).toEqual({ day: local(2026, 11, 8, 0), balance: 1000 })
    expect(history.change).toBe(500)
  })

  it('starts the day before the first ever action, at zero, when everything is loaded', () => {
    const now = local(2026, 12, 7)
    const history = buildBalanceHistory({ balance: 800, actions: [act('a', 800)], times: new Map([['a', local(2026, 12, 5)]]), now })!
    expect(history.points.map(p => p.balance)).toEqual([0, 800, 800, 800])
    expect(history.points[0].day).toBe(local(2026, 12, 4, 0))
    expect(history.change).toBe(800)
  })

  it('skips failed and still-sending actions', () => {
    const now = local(2026, 12, 7)
    const times = new Map([['a', local(2026, 10, 1)], ['f', local(2026, 12, 5)], ['s', local(2026, 12, 6)], ['u', local(2026, 12, 6)]])
    const history = buildBalanceHistory({ balance: 1000, actions: [act('u', 200, 'unproven'), act('s', -400, 'sending'), act('f', 5000, 'failed'), act('a', 800)], times, now })!
    expect(history.points[0].balance).toBe(800)
    expect(history.change).toBe(200)
  })

  it('takes an action without a time as made just now', () => {
    const now = local(2026, 12, 7)
    const times = new Map([['a', local(2026, 10, 1)]])
    const history = buildBalanceHistory({ balance: 1300, actions: [act('new', 300), act('a', 1000)], times, now })!
    expect(history.points[history.points.length - 2].balance).toBe(1000)
    expect(history.points[history.points.length - 1].balance).toBe(1300)
  })

  it('gives an untimed older action the time of the nearest newer timed one, not "now"', () => {
    // QA: untimed older actions all landed on today, so the line sat at zero and shot up at the end.
    const now = local(2026, 12, 7, 15)
    const times = new Map([['b', local(2026, 12, 2)], ['d', local(2026, 11, 20)]])
    const history = buildBalanceHistory({ balance: 1000, actions: [act('a', 100), act('b', 200), act('c', 300), act('d', 400)], times, now })!
    const byDay = new Map(history.points.map(p => [p.day, p.balance]))
    expect(byDay.get(local(2026, 11, 19, 0))).toBe(0)
    expect(byDay.get(local(2026, 11, 20, 0))).toBe(400)
    expect(byDay.get(local(2026, 12, 2, 0))).toBe(900) // c (untimed, older than b) counts on b's day
    expect(byDay.get(local(2026, 12, 6, 0))).toBe(900)
    expect(history.points[history.points.length - 1].balance).toBe(1000) // a (untimed, newest): just now
    expect(history.steps).toBe(3)
  })

  it('draws only a line that moves on two days or more (not one step: a flat line and a cliff)', () => {
    const now = local(2026, 12, 7, 15)
    // One payment today, nothing before: flat at zero, then a jump.
    const oneStep = buildBalanceHistory({ balance: 1_459_917, actions: [act('a', -156), act('b', 1_460_073), act('old', 0)], times: new Map([['a', local(2026, 12, 7, 10)], ['b', local(2026, 12, 7, 9)], ['old', local(2026, 11, 30)]]), totalActions: 20, now })
    expect(oneStep?.steps).toBe(1)
    expect(worthDrawing(oneStep)).toBe(false)
    expect(worthDrawing(null)).toBe(false)
    const flat = buildBalanceHistory({ balance: 500, actions: [act('a', 500)], times: new Map([['a', local(2026, 9, 1)]]), now })
    expect(flat?.steps).toBe(0)
    expect(worthDrawing(flat)).toBe(false)
    const twoSteps = buildBalanceHistory({ balance: 1500, actions: [act('b', 500), act('a', 1000)], times: new Map([['a', local(2026, 12, 1)], ['b', local(2026, 12, 4)]]), now })
    expect(twoSteps?.steps).toBe(2)
    expect(worthDrawing(twoSteps)).toBe(true)
  })

  it('never shows a balance below zero', () => {
    const now = local(2026, 12, 7)
    const history = buildBalanceHistory({ balance: 100, actions: [act('a', 500), act('b', 10)], times: new Map([['a', local(2026, 12, 6)], ['b', local(2026, 9, 1)]]), now })!
    expect(Math.min(...history.points.map(p => p.balance))).toBe(0)
  })

  it('has no line when the only data is from today', () => {
    const now = local(2026, 12, 7, 20)
    expect(buildBalanceHistory({ balance: 100, actions: [act('a', 100)], times: new Map([['a', local(2026, 12, 7, 8)]]), totalActions: 9, now })).toBeNull()
  })

  it('uses local midnight, also across a DST change', () => {
    // 1 Nov 2026: clocks go back in New York (a 25-hour day).
    expect(startOfLocalDay(local(2026, 11, 1, 23, 30))).toBe(local(2026, 11, 1, 0))
    expect(addLocalDays(local(2026, 11, 1, 0), 1)).toBe(local(2026, 11, 2, 0))
    expect(addLocalDays(local(2026, 11, 2, 0), 1) - local(2026, 11, 2, 0)).toBe(24 * 3600_000)
    expect(local(2026, 11, 2, 0) - local(2026, 11, 1, 0)).toBe(25 * 3600_000)
    // An action at 23:30 local belongs to that day, not the next (UTC would say the next).
    const now = local(2026, 11, 3, 12)
    const history = buildBalanceHistory({ balance: 700, actions: [act('late', 200), act('old', 500)], times: new Map([['late', local(2026, 11, 1, 23, 30)], ['old', local(2026, 9, 1)]]), now })!
    const byDay = new Map(history.points.map(p => [p.day, p.balance]))
    expect(byDay.get(local(2026, 10, 31, 0))).toBe(500)
    expect(byDay.get(local(2026, 11, 1, 0))).toBe(700)
    expect(history.points.every(p => new Date(p.day).getHours() === 0)).toBe(true)
  })
})

describe('balance chart geometry', () => {
  it('places a cut-short line part-way along and today at the right edge', () => {
    const now = local(2026, 12, 7)
    const history = buildBalanceHistory({ balance: 800, actions: [act('a', 800)], times: new Map([['a', local(2026, 12, 5)]]), now })!
    const pts = chartCoords(history, 290, 64)
    expect(pts[0].x).toBeCloseTo(260)
    expect(pts[pts.length - 1].x).toBe(290)
    expect(pts[0].y).toBeGreaterThan(pts[1].y) // zero at the bottom
    expect(daySlot(local(2026, 11, 1, 0), local(2026, 11, 2, 0))).toBe(28) // a 25-hour day is still one day
  })

  it('draws a smooth path that stays within the points (no overshoot on a step)', () => {
    const d = smoothPath([{ x: 0, y: 60 }, { x: 10, y: 60 }, { x: 20, y: 4 }, { x: 30, y: 4 }])
    expect(d.startsWith('M0,60C')).toBe(true)
    const ys = d.replace(/^M/, '').split(/[C,]/).filter((_, i) => i % 2 === 1).map(Number)
    expect(Math.max(...ys)).toBeLessThanOrEqual(60)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(4)
    expect(smoothPath([])).toBe('')
  })
})
