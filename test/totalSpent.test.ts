import { describe, expect, it } from 'vitest'
import { readTotalSpent, spentOf } from '../src/lib/pages/Dashboard/home/totalSpent'

const act = (satoshis: number, status = 'completed', time?: number) => ({ satoshis, status, labels: time ? [`action time ${time}`] : [] }) as any

describe('spentOf', () => {
  it('adds up what left the wallet, once it has gone', () => {
    expect(spentOf([act(-186), act(-156, 'unproven'), act(-10, 'sending')])).toBe(352)
  })
  it('leaves out money received, nothing-moved actions, and spends that failed or never went', () => {
    expect(spentOf([act(1000), act(0), act(-500, 'failed'), act(-40, 'unsigned'), act(-30, 'nosend'), act(-20)])).toBe(20)
  })
})

describe('readTotalSpent', () => {
  it('reads every page, not just the newest, and says since when', async () => {
    const all = [...Array.from({ length: 1500 }, (_, i) => act(-1, 'completed', 2_000_000 + i)), act(-100, 'completed', 1_000_000), act(5000, 'completed', 3_000_000)]
    const calls: number[] = []
    const wallet = {
      listActions: async ({ limit, offset }: { limit: number; offset: number }) => {
        calls.push(offset)
        return { totalActions: all.length, actions: all.slice(offset, offset + limit) }
      },
    }
    expect(await readTotalSpent(wallet as any, 'admin')).toEqual({ spent: 1600, since: 1_000_000 })
    expect(calls).toEqual([0, 1000])
  })
  it('a wallet with nothing yet: nothing spent, no date', async () => {
    const wallet = { listActions: async () => ({ totalActions: 0, actions: [] }) }
    expect(await readTotalSpent(wallet as any, 'admin')).toEqual({ spent: 0, since: undefined })
  })
})
