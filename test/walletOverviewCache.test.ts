/**
 * Instant start: the last balance and recent activity per identity and network, kept in
 * localStorage (utils/walletOverviewCache.ts), and the hook that shows it before the fresh read.
 */
import { describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  CACHED_ACTIONS_LIMIT, OVERVIEW_CACHE_PREFIX, overviewCacheKey, readOverviewCache, trimAction, writeOverviewCache,
} from '../src/lib/utils/walletOverviewCache'

// WalletService's imports, as in clearLocalWalletState.test.ts: only clearLocalWalletStorage is used.
vi.mock('../src/lib/services/secrets', () => ({ getSnapshot: () => null, setSnapshot: () => {}, persistSnapshot: async () => {}, getKeyHex: () => null, getMnemonic: () => null, endSession: async () => {}, clearCache: () => {} }))
vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('../src/onWalletReady', () => ({ clearWalletForHttpRoute: vi.fn() }))
vi.mock('../src/lib/utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
import { clearLocalWalletStorage } from '../src/lib/services/WalletService'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')
const identity = `02${'ab'.repeat(32)}`
const other = `03${'cd'.repeat(32)}`

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size },
  }
}

const action = (i: number, extra: Record<string, unknown> = {}) => ({
  txid: i.toString(16).padStart(64, '0'),
  satoshis: i % 2 ? 1000 : -500,
  status: 'completed',
  isOutgoing: i % 2 === 0,
  description: `Payment ${i}`,
  labels: ['payment'],
  version: 1,
  lockTime: 0,
  ...extra,
}) as any

describe('wallet overview cache', () => {
  it('round-trips the balance, actions and total, per identity and network', () => {
    const storage = memory()
    writeOverviewCache(identity, 'main', { balance: 12345, actions: [action(1), action(2)], totalActions: 40 }, storage, () => 1_700_000_000_000)
    expect(storage.map.has(`${OVERVIEW_CACHE_PREFIX}${identity}:main`)).toBe(true)
    expect(overviewCacheKey(identity, 'main')).toBe(`${OVERVIEW_CACHE_PREFIX}${identity}:main`)
    const saved = readOverviewCache(identity, 'main', storage)
    expect(saved).toEqual({ balance: 12345, actions: [trimAction(action(1)), trimAction(action(2))], totalActions: 40, savedAt: 1_700_000_000_000 })
    expect(readOverviewCache(identity, 'test', storage)).toBeNull()
    expect(readOverviewCache(other, 'main', storage)).toBeNull()
    expect(readOverviewCache(null, 'main', storage)).toBeNull()
  })

  it('keeps only the fields the UI shows: no inputs, outputs or anything else', () => {
    const storage = memory()
    const full = action(3, {
      inputs: [{ sourceOutpoint: 'x.0', sourceSatoshis: 1, sourceLockingScript: '00', unlockingScript: 'secret-ish', inputDescription: 'in', sequenceNumber: 0 }],
      outputs: [{ satoshis: 1, lockingScript: '76a9', spendable: true, customInstructions: '{"derivationPrefix":"x"}', tags: [], outputIndex: 0, outputDescription: 'o', basket: 'default' }],
      extra: 'dropped',
    })
    writeOverviewCache(identity, 'main', { balance: 1, actions: [full], totalActions: 1 }, storage)
    const raw = storage.getItem(overviewCacheKey(identity, 'main'))!
    expect(raw).not.toContain('customInstructions')
    expect(raw).not.toContain('unlockingScript')
    expect(raw).not.toContain('dropped')
    expect(Object.keys(JSON.parse(raw).actions[0]).sort()).toEqual(['description', 'isOutgoing', 'labels', 'lockTime', 'satoshis', 'status', 'txid', 'version'])
  })

  it(`keeps the newest ${CACHED_ACTIONS_LIMIT} actions and a total at least that long`, () => {
    const storage = memory()
    const many = Array.from({ length: 50 }, (_, i) => action(i + 1))
    writeOverviewCache(identity, 'main', { balance: 0, actions: many, totalActions: 3 }, storage)
    const saved = readOverviewCache(identity, 'main', storage)!
    expect(saved.actions).toHaveLength(CACHED_ACTIONS_LIMIT)
    expect(saved.actions[0].txid).toBe(many[0].txid)
    expect(saved.totalActions).toBe(CACHED_ACTIONS_LIMIT)
  })

  it('writes nothing without a wallet, a network or a balance', () => {
    const storage = memory()
    writeOverviewCache(undefined, 'main', { balance: 1, actions: [], totalActions: 0 }, storage)
    writeOverviewCache(identity, '', { balance: 1, actions: [], totalActions: 0 }, storage)
    writeOverviewCache(identity, 'main', { balance: null, actions: [], totalActions: 0 }, storage)
    expect(storage.map.size).toBe(0)
  })

  it('ignores anything it did not write: bad JSON, wrong shapes, too many actions', () => {
    const key = overviewCacheKey(identity, 'main')
    const good = { balance: 5, actions: [trimAction(action(1))], totalActions: 1, savedAt: 1 }
    const cases: unknown[] = [
      'not json',
      null,
      { ...good, balance: '5' },
      { ...good, balance: 1.5 },
      { ...good, savedAt: undefined },
      { ...good, actions: 'x' },
      { ...good, actions: [{ ...good.actions[0], txid: 'nothex' }] },
      { ...good, actions: [{ ...good.actions[0], labels: [1] }] },
      { ...good, actions: Array.from({ length: CACHED_ACTIONS_LIMIT + 1 }, (_, i) => trimAction(action(i + 1))) },
    ]
    for (const value of cases) {
      const storage = memory({ [key]: typeof value === 'string' ? value : JSON.stringify(value) })
      expect(readOverviewCache(identity, 'main', storage)).toBeNull()
    }
    expect(readOverviewCache(identity, 'main', memory({ [key]: JSON.stringify(good) }))).toEqual(good)
  })

  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
    expect(readOverviewCache(identity, 'main', broken)).toBeNull()
    expect(() => writeOverviewCache(identity, 'main', { balance: 1, actions: [], totalActions: 0 }, broken)).not.toThrow()
  })

  it('is cleared with the rest of the wallet on logout and removal, never kept', () => {
    for (const preservePayments of [true, false]) {
      const storage = memory()
      writeOverviewCache(identity, 'main', { balance: 9, actions: [action(1)], totalActions: 1 }, storage)
      storage.setItem('autoLockMinutes', '15')
      clearLocalWalletStorage({ preservePayments }, storage as unknown as Storage)
      expect(readOverviewCache(identity, 'main', storage)).toBeNull()
      expect(storage.getItem('autoLockMinutes')).toBe('15')
    }
  })
})

describe('useWalletOverview wiring', () => {
  const hook = read('src/lib/hooks/useWalletOverview.ts')
  it('seeds from the cache, marks it stale and saves each fresh read', () => {
    expect(hook).toMatch(/useState\(\(\) => readOverviewCache\(identityKey, chain\)\)/)
    expect(hook).toMatch(/writeOverviewCache\(identityKey, chain, \{ balance: amount, actions: recent\.actions, totalActions: recent\.totalActions \}\)/)
    expect(hook).toMatch(/loading: reading && !stale/)
    expect(hook).toMatch(/setCachedAt\(null\)/)
  })
})
