import { describe, expect, it, vi } from 'vitest'
import { canFindReceived, contactTotals, readContactPayments, receivedLabels, sentLabels } from '../src/lib/pages/Dashboard/Contacts/contactPayments'
import { fromAddressLabel, toAddressLabel } from '../src/lib/components/sigil/sigilModel'
import { isTagLabel } from '../src/lib/pages/Dashboard/activity/activityModel'

const KEY = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const ADDRESS = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH'
const person = { kind: 'identity' as const, recipient: KEY.toUpperCase().replace(/^0/, '0') }
const shop = { kind: 'address' as const, recipient: ADDRESS }
const action = (satoshis: number, status = 'completed', n = 0) => ({ txid: String(n).padStart(64, '0'), satoshis, status, isOutgoing: satoshis < 0, description: '', labels: [], version: 1, lockTime: 0 }) as any

describe('contact payments: which labels find them', () => {
  it('finds payments to a person by their key, and none from them (no sender label)', () => {
    expect(sentLabels(person)).toEqual([KEY.toLowerCase()])
    expect(receivedLabels(person)).toEqual([])
    expect(canFindReceived(person)).toBe(false)
  })
  it('finds payments to and from an address by its hex labels (and the older to-address form)', () => {
    expect(sentLabels(shop)).toEqual([toAddressLabel(ADDRESS), `to-address:${ADDRESS}`])
    expect(receivedLabels(shop)).toEqual([fromAddressLabel(ADDRESS)])
    expect(canFindReceived(shop)).toBe(true)
  })
  it('a from-address label is not a tag', () => {
    expect(isTagLabel(fromAddressLabel(ADDRESS))).toBe(false)
  })
})

describe('contact payments: totals', () => {
  it('adds up what went out and came in, leaving out what failed and what moved nothing', () => {
    expect(contactTotals([action(-12_400), action(3_000), action(-100, 'failed'), action(0), action(-600, 'unproven')])).toEqual({ sent: 13_000, received: 3_000, payments: 3 })
    expect(contactTotals([])).toEqual({ sent: 0, received: 0, payments: 0 })
  })
})

describe('contact payments: reading the newest', () => {
  it('reads them in one call when there are few, newest first, with times for the fee', async () => {
    const listActions = vi.fn(async () => ({ totalActions: 2, actions: [action(-1, 'completed', 1), action(2, 'completed', 2)] }))
    const result = await readContactPayments({ listActions } as any, 'admin', ['a', 'b'])
    expect(listActions).toHaveBeenCalledTimes(1)
    expect((listActions.mock.calls[0] as any)[0]).toMatchObject({ labels: ['action time from 0', 'a', 'b'], labelQueryMode: 'any', includeLabels: true, limit: 25, offset: 0 })
    expect(result.actions.map(row => row.satoshis)).toEqual([2, -1])
    expect(result).toMatchObject({ total: 2, capped: false })
  })
  it('reads the newest from the end when there are more, and says it is capped', async () => {
    const listActions = vi.fn(async (args: any) => ({ totalActions: 40, actions: Array.from({ length: 25 }, (_, i) => action(-1, 'completed', args.offset + i)) }))
    const result = await readContactPayments({ listActions } as any, 'admin', ['a'])
    expect(listActions).toHaveBeenCalledTimes(2)
    expect((listActions.mock.calls[1] as any)[0].offset).toBe(15)
    expect(result.actions[0].txid).toBe(String(39).padStart(64, '0'))
    expect(result).toMatchObject({ total: 40, capped: true })
  })
  it('asks again without the time label when the wallet refuses it', async () => {
    const listActions = vi.fn().mockRejectedValueOnce(new Error('labels')).mockResolvedValueOnce({ totalActions: 0, actions: [] })
    await expect(readContactPayments({ listActions } as any, 'admin', ['a'])).resolves.toMatchObject({ actions: [], total: 0 })
    expect(listActions.mock.calls[1][0].labels).toEqual(['a'])
  })
  it('makes no call with nothing to look for', async () => {
    const listActions = vi.fn()
    await readContactPayments({ listActions } as any, 'admin', [])
    expect(listActions).not.toHaveBeenCalled()
  })
})
