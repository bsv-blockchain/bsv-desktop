import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { forgetRecipient, parseRecents, RECENT_LIMIT, recipientInitials, readForgotten, readRecents, rememberRecipient, updateRecents, withSavedPayments, type RecentRecipient } from '../src/lib/pages/Dashboard/Payments/recentRecipients'

const key = (n: number) => '02' + n.toString(16).padStart(2, '0').repeat(32)
const alice: RecentRecipient = { recipient: key(1), kind: 'identity', name: 'Alice Smith', lastAmount: 1000, lastPaidAt: 100 }
const bob: RecentRecipient = { recipient: key(2), kind: 'identity', name: '', lastAmount: 500, lastPaidAt: 50 }
const address: RecentRecipient = { recipient: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', kind: 'address', name: '', lastAmount: 42, lastPaidAt: 10 }
const memory = (init: Record<string, string> = {}) => { const data = { ...init }; return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v }, data } }

describe('Pay again (recent recipients)', () => {
  it('reads only valid rows, newest first, and survives broken storage', () => {
    expect(parseRecents(JSON.stringify([bob, alice, { recipient: 'nope', kind: 'identity', name: '', lastAmount: 1, lastPaidAt: 1 }, address]))).toEqual([alice, bob, address])
    expect(parseRecents('{')).toEqual([])
    expect(parseRecents(null)).toEqual([])
    expect(parseRecents(JSON.stringify([{ ...alice, lastAmount: -1 }]))).toEqual([])
  })

  it('moves a paid recipient to the front, keeps a name chosen before, and caps the list', () => {
    const list = rememberRecipient([alice, bob], { ...alice, name: '', lastAmount: 7, lastPaidAt: 200 })
    expect(list.map(row => row.recipient)).toEqual([alice.recipient, bob.recipient])
    expect(list[0]).toMatchObject({ name: 'Alice Smith', lastAmount: 7 })
    let many: RecentRecipient[] = []
    for (let i = 1; i <= RECENT_LIMIT + 3; i++) many = rememberRecipient(many, { ...bob, recipient: key(i), lastPaidAt: i })
    expect(many).toHaveLength(RECENT_LIMIT)
    expect(many[0].recipient).toBe(key(RECENT_LIMIT + 3))
    expect(rememberRecipient([alice], { ...alice, recipient: 'bad' })).toEqual([alice])
  })

  it('forgets case-insensitively', () => {
    expect(forgetRecipient([alice, bob], alice.recipient.toUpperCase())).toEqual([bob])
  })

  it('folds in saved payments, newest wins, without the wallet itself or forgotten people', () => {
    const own = key(9)
    const saved = [{ recipient: key(3), amount: 300, createdAt: 300 }, { recipient: own, amount: 1, createdAt: 400 }, { recipient: key(4), amount: 5, createdAt: 500 }, { recipient: alice.recipient, amount: 9, createdAt: 600 }]
    const list = withSavedPayments([alice, bob], saved, own, new Set([key(4)]))
    expect(list.map(row => row.recipient)).toEqual([alice.recipient, key(3), bob.recipient])
    expect(list[0]).toMatchObject({ name: 'Alice Smith', lastAmount: 9, lastPaidAt: 600 })
  })

  it('stores through updateRecents, remembers forgotten people, and never throws', () => {
    const store = memory()
    const keys = { recents: 'r', forgotten: 'f' }
    updateRecents(keys, list => rememberRecipient(list, alice), store)
    expect(readRecents('r', store)).toEqual([alice])
    updateRecents(keys, (list, gone) => { gone.add(alice.recipient); return forgetRecipient(list, alice.recipient) }, store)
    expect(readRecents('r', store)).toEqual([])
    expect(readForgotten('f', store).has(alice.recipient)).toBe(true)
    const full = { getItem: () => null, setItem: () => { throw new Error('quota') } }
    expect(() => updateRecents(keys, list => list, full)).not.toThrow()
    expect(() => updateRecents(keys, list => list, null)).not.toThrow()
  })

  it('draws initials from the name, or from the key', () => {
    expect(recipientInitials(alice)).toBe('AS')
    expect(recipientInitials({ ...alice, name: 'bob' })).toBe('BO')
    expect(recipientInitials(bob)).toBe('02')
    expect(recipientInitials(address)).toBe('1B')
  })

  it('only fills in the form: Pay again never opens the review or pays', () => {
    const page = fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments/index.tsx'), 'utf8')
    const pick = page.slice(page.indexOf('const pickRecent = '), page.indexOf('const showCard = '))
    expect(pick).not.toMatch(/send\(|setReview\(|openReview/)
    // remembered only after the payment went out
    expect(page).toMatch(/rememberPaid\(review\)\n[\s\S]{0,1400}?\n\s+setReview\(null\); setRecipient\(''\)/)
  })
})
