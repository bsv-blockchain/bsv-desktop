import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  appLabel, approvalNotice, createPaymentNotifier, diffApprovals, freshPaymentRequests, paymentNotice,
  paymentRequestNotice, senderLabel, shouldNotify, windowInFront, PAYMENTS_RECEIVE_ROUTE, PAYMENTS_ROUTE, type OsNotice,
} from '../src/lib/utils/osNotifications'
import {
  NOTIFICATIONS_EVENT, NOTIFICATIONS_KEY, readNotificationsEnabled, subscribeNotificationsEnabled, writeNotificationsEnabled,
} from '../src/lib/utils/notificationSettings'

const sats = (n: number) => `${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')} sats`
const KEY = '02' + 'ab'.repeat(32)

describe('when to notify', () => {
  it('notifies only when on, supported and the window is not in front', () => {
    expect(shouldNotify({ enabled: true, supported: true, inFront: false })).toBe(true)
    expect(shouldNotify({ enabled: false, supported: true, inFront: false })).toBe(false)
    expect(shouldNotify({ enabled: true, supported: false, inFront: false })).toBe(false)
    expect(shouldNotify({ enabled: true, supported: true, inFront: true })).toBe(false)
  })

  it('treats a hidden, minimized or unfocused window as not in front', () => {
    expect(windowInFront({ hidden: false, visibilityState: 'visible', hasFocus: () => true })).toBe(true)
    expect(windowInFront({ hidden: true, visibilityState: 'hidden', hasFocus: () => true })).toBe(false)
    expect(windowInFront({ hidden: false, visibilityState: 'visible', hasFocus: () => false })).toBe(false)
    expect(windowInFront({ hasFocus: () => { throw new Error('gone') } })).toBe(false)
    expect(windowInFront(undefined)).toBe(false)
  })
})

describe('names', () => {
  it('prefers the contact name, then the overlay name, then a short key', () => {
    expect(senderLabel(KEY, ' Alice ', 'alice@overlay')).toBe('Alice')
    expect(senderLabel(KEY, '', 'Bob')).toBe('Bob')
    expect(senderLabel(KEY)).toBe(`${KEY.slice(0, 10)}…${KEY.slice(-4)}`)
  })

  it('shows apps by host', () => {
    expect(appLabel('https://Market.App/checkout')).toBe('market.app')
    expect(appLabel('localhost:3000')).toBe('localhost:3000')
    expect(appLabel(undefined)).toBe('')
  })
})

describe('approvals', () => {
  it('finds requests that joined a queue, and forgets answered ones', () => {
    const first = diffApprovals(new Set(), { spending: [{ requestID: 's1', originator: 'market.app' }] })
    expect(first.fresh.map(f => f.request.requestID)).toEqual(['s1'])
    const again = diffApprovals(first.ids, { spending: [{ requestID: 's1' }], protocol: [{ requestID: 'p1' }] })
    expect(again.fresh.map(f => [f.kind, f.request.requestID])).toEqual([['protocol', 'p1']])
    const answered = diffApprovals(again.ids, { protocol: [{ requestID: 'p1' }] })
    expect(answered.fresh).toEqual([])
    expect([...answered.ids]).toEqual(['p1'])
  })

  it.each(['Create a spending limit', 'Increase spending limit'])('announces an itemized "%s" as a payment', description => {
    const request = { requestID: '1', originator: 'market.app', authorizationAmount: 500, description }
    const lineItems = [{ type: 'output', satoshis: 495 }, { type: 'fee', satoshis: 5 }]
    expect(approvalNotice({ kind: 'spending', request: { ...request, lineItems } }, sats).body.key).toBe('notify_approval_spend')
    expect(approvalNotice({ kind: 'spending', request: { ...request, lineItems: [] } }, sats).body.key).toBe('notify_approval_limit')
  })

  it('names the app and what it asks for', () => {
    const text = (n: OsNotice) => [n.body.key, n.body.params]
    expect(text(approvalNotice({ kind: 'spending', request: { requestID: '1', originator: 'https://market.app', authorizationAmount: 2000 } }, sats)))
      .toEqual(['notify_approval_spend', { app: 'market.app', amount: '2,000 sats' }])
    expect(text(approvalNotice({ kind: 'spending', request: { requestID: '1', originator: 'market.app', authorizationAmount: 50000, description: 'Increase spending limit' } }, sats))[0]).toBe('notify_approval_limit')
    expect(text(approvalNotice({ kind: 'certificate', request: { requestID: '1', originator: 'id.app' } }, sats))).toEqual(['notify_approval_identity', { app: 'id.app' }])
    expect(text(approvalNotice({ kind: 'protocol', request: { requestID: '1', originator: 'id.app', type: 'identity' } }, sats))[0]).toBe('notify_approval_identity')
    expect(text(approvalNotice({ kind: 'basket', request: { requestID: '1', originator: 'a.app' } }, sats))[0]).toBe('notify_approval_tokens')
    expect(text(approvalNotice({ kind: 'group', request: { requestID: '1', originator: 'a.app' } }, sats))[0]).toBe('notify_approval_group')
    expect(text(approvalNotice({ kind: 'counterparty', request: { requestID: '1', originator: 'a.app' } }, sats))[0]).toBe('notify_approval_generic')
    expect(text(approvalNotice({ kind: 'protocol', request: { requestID: '1' } }, sats))).toEqual(['notify_approval_generic_unknown', {}])
  })

  it('shares one tag and has no route (the prompt is already open)', () => {
    const n = approvalNotice({ kind: 'protocol', request: { requestID: '1', originator: 'a.app' } }, sats)
    expect(n.tag).toBe('approval')
    expect(n.title.key).toBe('notify_approval_title')
    expect(n.route).toBeUndefined()
  })
})

describe('payments received', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('says who paid and how much, and opens Get paid', () => {
    const n = paymentNotice({ amount: 2000, from: 'Alice' }, sats)
    expect(n.body).toEqual({ key: 'notify_paid_by', params: { name: 'Alice', amount: '2,000 sats' } })
    expect(n.route).toBe(PAYMENTS_RECEIVE_ROUTE)
    expect(paymentNotice({ amount: 5 }, sats).body.key).toBe('notify_paid')
  })

  it('shows each payment once, and folds a burst into one summary', () => {
    const show = vi.fn()
    const notifier = createPaymentNotifier(show, sats, 10_000)
    notifier.push({ amount: 1000, from: 'Alice' })
    notifier.push({ amount: 500, from: 'Bob' })
    notifier.push({ amount: 250, from: 'Carol' })
    expect(show).toHaveBeenCalledTimes(3)
    expect(show.mock.calls.map(([n]) => n.tag)).toEqual(['payment', 'payment', 'payment'])
    expect(show.mock.calls[2][0].body).toEqual({ key: 'notify_paid_several', params: { amount: '1,750 sats', count: 3 } })
    expect(show.mock.calls[2][0].silent).toBe(true)

    vi.advanceTimersByTime(10_000)
    notifier.push({ amount: 42, from: 'Dan' })
    expect(show.mock.calls[3][0].body).toEqual({ key: 'notify_paid_by', params: { name: 'Dan', amount: '42 sats' } })
  })

  it('gives a payment not yet in the wallet its own notice, and ignores bad amounts', () => {
    const show = vi.fn()
    const notifier = createPaymentNotifier(show, sats)
    notifier.push({ amount: 0, from: 'x' })
    notifier.push({ amount: Number.NaN, from: 'x' })
    expect(show).not.toHaveBeenCalled()
    notifier.push({ amount: 300, from: 'Alice', pending: true })
    expect(show.mock.calls[0][0]).toMatchObject({ tag: 'payment-pending', body: { key: 'notify_paid_pending', params: { amount: '300 sats' } } })
  })
})

describe('payment requests', () => {
  const r = (messageId: string, amount = 100) => ({ messageId, sender: KEY, amount })

  it('treats the first listing as already seen', () => {
    const first = freshPaymentRequests(null, [r('a'), r('b')])
    expect(first.fresh).toEqual([])
    const next = freshPaymentRequests(first.seen, [r('a'), r('b'), r('c')])
    expect(next.fresh.map(x => x.messageId)).toEqual(['c'])
    const gone = freshPaymentRequests(next.seen, [r('c')])
    expect(gone.fresh).toEqual([])
    expect([...gone.seen]).toEqual(['c'])
    // A request that left and came back is new again.
    expect(freshPaymentRequests(gone.seen, [r('a'), r('c')]).fresh.map(x => x.messageId)).toEqual(['a'])
  })

  it('says who asks and how much, and summarises several', () => {
    expect(paymentRequestNotice([], sats)).toBeNull()
    const one = paymentRequestNotice([{ name: 'Alice', amount: 2000 }], sats)!
    expect(one).toMatchObject({ tag: 'payment-request', route: PAYMENTS_ROUTE, body: { key: 'notify_request_body', params: { name: 'Alice', amount: '2,000 sats' } } })
    expect(paymentRequestNotice([{ name: 'Alice', amount: 0 }], sats)!.body.key).toBe('notify_request_body_any')
    expect(paymentRequestNotice([{ name: 'A', amount: 1 }, { name: 'B', amount: 2 }], sats)!.body).toEqual({ key: 'notify_requests_several', params: { count: 2 } })
  })
})

describe('notifications preference', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
  }
  let target: EventTarget
  beforeEach(() => { target = new EventTarget(); vi.stubGlobal('window', target); vi.stubGlobal('localStorage', memoryStorage()) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('is on by default, and remembers off', () => {
    expect(readNotificationsEnabled()).toBe(true)
    writeNotificationsEnabled(false)
    expect(localStorage.getItem(NOTIFICATIONS_KEY)).toBe('off')
    expect(readNotificationsEnabled()).toBe(false)
    writeNotificationsEnabled(true)
    expect(readNotificationsEnabled()).toBe(true)
  })

  it('stays on when storage is blocked', () => {
    expect(readNotificationsEnabled({ getItem: () => { throw new Error('blocked') }, setItem: () => {} })).toBe(true)
    expect(readNotificationsEnabled(null)).toBe(true)
  })

  it('announces changes to subscribers until they unsubscribe', () => {
    const fn = vi.fn()
    const stop = subscribeNotificationsEnabled(fn)
    writeNotificationsEnabled(false)
    expect(fn).toHaveBeenLastCalledWith(false)
    target.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT, { detail: true }))
    expect(fn).toHaveBeenLastCalledWith(true)
    stop()
    writeNotificationsEnabled(false)
    expect(fn).toHaveBeenCalledTimes(2)
  })
})

describe('wiring', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')

  it('is mounted once, next to the payment toasts', () => {
    const ui = read('src/lib/UserInterface.tsx')
    expect(ui).toMatch(/import SystemNotifications from '\.\/components\/shell\/SystemNotifications'/)
    expect(ui.match(/<SystemNotifications \/>/g)).toHaveLength(1)
  })

  it('listens to the same payment events as the toasts, checks the preference and focus, and translates every key it uses', () => {
    const component = read('src/lib/components/shell/SystemNotifications.tsx')
    expect(component).toMatch(/window\.addEventListener\('direct-payment-received', onLive\)/)
    expect(component).toMatch(/window\.addEventListener\('messagebox-payment-received', onMessageBox\)/)
    expect(component).toMatch(/shouldNotify\(\{ enabled: readNotificationsEnabled\(\) && !notificationsMuted\(\), inFront: windowInFront\(/)
    expect(component).toMatch(/onFocusRequested\(\)/)

    // Every key used has all 12 languages in translations.ts (merged from keys-notify.json), with the same {{placeholders}}.
    const translations = read('src/lib/i18n/translations.ts')
    const used = new Set([...read('src/lib/utils/osNotifications.ts').matchAll(/'(notify_[a-z_]+)'/g)].map(m => m[1]))
    for (const key of [...used]) if (key.startsWith('notify_approval_') && key !== 'notify_approval_title') used.add(`${key}_unknown`)
    for (const key of [...read('src/lib/components/shell/NotificationsSwitch.tsx').matchAll(/t\('(notify_[a-z_]+)'/g)].map(m => m[1])) used.add(key)
    const placeholders = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]).sort().join(',')
    for (const key of used) {
      const values = [...translations.matchAll(new RegExp(`^\\s+${key}: (["'])(.*)\\1,?$`, 'gm'))].map(m => m[2])
      expect(values.length, key).toBe(12)
      expect(new Set(values.map(placeholders)).size, key).toBe(1)
    }
  })
})
