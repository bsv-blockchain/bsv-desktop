import { describe, expect, it } from 'vitest'
import { appUrl, errorKindOf, parseTrayAction, recentItems, requesterName, trayProfileId, waitingItems } from '../src/lib/components/shell/trayModel'
import { muteDeadline, notificationsMuted, readMutedUntil, writeMutedUntil, MUTE_UNTIL_HOUR } from '../src/lib/utils/notificationSettings'
import { createIdleLock } from '../src/lib/components/shell/autoLock'
import { profileCommandId } from '../src/lib/components/shell/profileCommands'

const KEY = '02' + 'ab'.repeat(32)
const format = (sats: number) => `${sats.toLocaleString('en-US')} sats`

function memory() {
  const map = new Map<string, string>()
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } }
}

describe('tray model: waiting items', () => {
  it('names apps and people, spending first, then requests; at most five', () => {
    const items = waitingItems({
      queues: { protocol: [{ requestID: 'p', originator: 'https://social.app/x' }], spending: [{ requestID: 's', originator: 'peck.shop', authorizationAmount: 500 }] },
      requests: [{ sender: KEY, amount: 2000 }],
      nameOf: key => requesterName(key, key === KEY ? 'Alice' : undefined), format, hidden: false,
    })
    expect(items).toEqual([
      { kind: 'spend', who: 'peck.shop', amount: '500 sats' },
      { kind: 'access', who: 'social.app' },
      { kind: 'request', who: 'Alice', amount: '2,000 sats' },
    ])
    const many = waitingItems({ queues: { basket: Array.from({ length: 9 }, (_, i) => ({ requestID: String(i), originator: 'a.com' })) }, requests: [], nameOf: () => '', format, hidden: false })
    expect(many).toHaveLength(5)
  })

  it('leaves amounts out while the balance is hidden, and shortens unknown requesters', () => {
    const items = waitingItems({ queues: { spending: [{ requestID: 's', originator: 'peck.shop', authorizationAmount: 500 }] }, requests: [{ sender: KEY, amount: 10 }], nameOf: key => requesterName(key), format, hidden: true })
    expect(items).toEqual([{ kind: 'spend', who: 'peck.shop' }, { kind: 'request', who: `${KEY.slice(0, 10)}…${KEY.slice(-4)}` }])
  })
})

describe('tray model: recent activity', () => {
  it('signs amounts, marks pending, and drops actions without a txid', () => {
    const txid = 'cd'.repeat(32)
    const rows = recentItems([
      { txid, satoshis: 1200, status: 'completed' },
      { txid: 'ef'.repeat(32), satoshis: -50, status: 'sending' },
      { satoshis: 1, status: 'completed' },
    ], { who: action => (action.satoshis > 0 ? 'Alice' : ''), timeOf: () => 1000, format, hidden: false })
    expect(rows).toEqual([
      { txid, amount: '+1,200 sats', who: 'Alice', at: 1000, pending: false },
      { txid: 'ef'.repeat(32), amount: '−50 sats', at: 1000, pending: true },
    ])
    expect(recentItems([{ txid, satoshis: 5, status: 'completed' }], { who: () => '', timeOf: () => undefined, format, hidden: true })[0].amount).toBeUndefined()
  })
})

describe('tray model: apps, status, actions', () => {
  it('opens apps over http(s) only', () => {
    expect(appUrl('peck.shop')).toBe('https://peck.shop/')
    expect(appUrl('http://localhost:8080')).toBe('http://localhost:8080/')
    expect(appUrl('javascript:alert(1)')).toBeUndefined()
    expect(appUrl('')).toBeUndefined()
    expect(appUrl('user:pw@evil.com')).toBeUndefined()
  })

  it('tells offline from a network that did not answer', () => {
    expect(errorKindOf('', false)).toBe('offline')
    expect(errorKindOf('timeout', true)).toBe('unreachable')
    expect(errorKindOf('', true)).toBeUndefined()
  })

  it('accepts only the three tray actions with the right values', () => {
    expect(parseTrayAction({ action: 'hide-balance', value: true })).toEqual({ action: 'hide-balance', value: true })
    expect(parseTrayAction({ action: 'mute', value: 'tomorrow' })).toEqual({ action: 'mute', value: 'tomorrow' })
    expect(parseTrayAction({ action: 'switch-profile', value: '0,12,255' })).toEqual({ action: 'switch-profile', value: '0,12,255' })
    expect(parseTrayAction({ action: 'switch-profile', value: '1;rm' })).toBeNull()
    expect(parseTrayAction({ action: 'mute', value: 'forever' })).toBeNull()
    expect(parseTrayAction({ action: 'lock', value: true })).toBeNull()
    expect(parseTrayAction(null)).toBeNull()
  })

  it('carries profile ids the way the palette names its switch commands', () => {
    const id = [0, 12, 255]
    expect(profileCommandId({ id: trayProfileId(id).split(',').map(Number) })).toBe(profileCommandId({ id }))
  })
})

describe('notification mute', () => {
  it('mutes for an hour or until tomorrow morning, and ends by itself', () => {
    const now = new Date(2026, 11, 7, 15, 30).getTime()
    expect(muteDeadline('1h', now)).toBe(now + 3_600_000)
    const tomorrow = new Date(muteDeadline('tomorrow', now))
    expect([tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()]).toEqual([8, MUTE_UNTIL_HOUR, 0])
    expect(muteDeadline('off', now)).toBe(0)
    const store = memory()
    writeMutedUntil(now + 1000, store)
    expect(readMutedUntil(store, now)).toBe(now + 1000)
    expect(notificationsMuted(store, now)).toBe(true)
    expect(notificationsMuted(store, now + 2000)).toBe(false)
    writeMutedUntil(0, store)
    expect(readMutedUntil(store, now)).toBe(0)
  })

  it('is respected by system notifications', async () => {
    const { readFileSync } = await import('fs')
    const source = readFileSync('src/lib/components/shell/SystemNotifications.tsx', 'utf8')
    expect(source).toMatch(/readNotificationsEnabled\(\) && !notificationsMuted\(\)/)
  })
})

describe('auto-lock deadline', () => {
  it('reports when the idle timer will lock, and nothing once stopped', () => {
    let time = 1_000_000
    const idle = createIdleLock({ limitMs: 60_000, isBlocked: () => false, lock: () => {}, now: () => time, setTimer: () => 1, clearTimer: () => {} })
    expect(idle.lockAt()).toBe(1_060_000)
    time += 10_000
    idle.activity()
    expect(idle.lockAt()).toBe(1_070_000)
    idle.stop()
    expect(idle.lockAt()).toBeNull()
  })
})
