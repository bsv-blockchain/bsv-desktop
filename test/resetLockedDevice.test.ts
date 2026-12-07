import { beforeEach, describe, expect, it, vi } from 'vitest'

const vault = vi.hoisted(() => ({
  status: { hasVault: true, locked: true, methods: ['passphrase'], biometricsAvailable: false, needsMigration: false } as any,
  calls: [] as string[],
}))
vi.mock('../src/lib/services/secrets', () => ({
  vaultStatus: vi.fn(async () => vault.status),
  destroyVault: vi.fn(async () => { vault.calls.push('destroyVault') }),
  clearCache: vi.fn(() => { vault.calls.push('clearCache') }),
  endSession: vi.fn(async () => {}),
  getSnapshot: () => null,
  setSnapshot: () => {},
  persistSnapshot: async () => {},
  getKeyHex: () => null,
  getMnemonic: () => null,
}))
vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('../src/onWalletReady', () => ({ clearWalletForHttpRoute: vi.fn() }))
vi.mock('../src/lib/utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }))

import { clearLocalWalletStorage } from '../src/lib/services/WalletService'
import { ResetRefusedError, resetForgottenDevicePassword } from '../src/lib/services/resetLockedDevice'

const identity = `02${'12'.repeat(32)}`
const kept = {
  payReq_abc: 'request',
  [`direct-pay-retry-v1:${identity}:main`]: '[{"key":"k"}]',
}
const payments = {
  [`peerpay-outbox-v1:${identity}:main`]: '[{"id":"out-1"}]',
  [`nearby-payment-v1:${identity}:main`]: '{"id":"near-1"}',
  'direct-pay-seen-v1:abc': '["k1"]',
  'bsv-desktop-direct-pay-v3': '{"receiveEnabled":false}',
  [`messagebox-received-v1:${identity}:main`]: '[]',
}
const wallet = {
  snap: 'AAAA',
  permissionsConfig: '{}',
  lockScreenProfileName: 'Alice',
  userTheme: 'dark',
  [`brc100_recent_apps_${identity}`]: '[]',
  'peerpay-outbox-v2:x': '[]',
}

function memoryStorage(entries: Record<string, string>): Storage & { map: Map<string, string> } {
  const map = new Map(Object.entries(entries))
  return {
    map,
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    clear: () => map.clear(),
  }
}

let storage: ReturnType<typeof memoryStorage>
beforeEach(() => {
  storage = memoryStorage({ ...kept, ...payments, ...wallet })
  vault.status = { hasVault: true, locked: true, methods: ['passphrase'], biometricsAvailable: false, needsMigration: false }
  vault.calls = []
})

describe('clearLocalWalletStorage', () => {
  it('keeps payment requests, kept direct payments and payment state when asked, and clears the rest', () => {
    clearLocalWalletStorage({ preservePayments: true }, storage)
    expect(Object.fromEntries(storage.map)).toEqual({ ...kept, ...payments })
  })

  it('keeps only payment requests and kept direct payments otherwise', () => {
    clearLocalWalletStorage({ preservePayments: false }, storage)
    expect(Object.fromEntries(storage.map)).toEqual(kept)
  })
})

describe('resetForgottenDevicePassword', () => {
  it('destroys the vault, clears wallet storage keeping payments, then the secret cache', async () => {
    await resetForgottenDevicePassword(storage)
    expect(vault.calls).toEqual(['destroyVault', 'clearCache'])
    expect(Object.fromEntries(storage.map)).toEqual({ ...kept, ...payments })
  })

  it('refuses when the vault is unlocked, and changes nothing', async () => {
    vault.status = { ...vault.status, locked: false }
    await expect(resetForgottenDevicePassword(storage)).rejects.toBeInstanceOf(ResetRefusedError)
    expect(vault.calls).toEqual([])
    expect(Object.fromEntries(storage.map)).toEqual({ ...kept, ...payments, ...wallet })
  })

  it('refuses when there is no vault', async () => {
    vault.status = { ...vault.status, hasVault: false, locked: false }
    await expect(resetForgottenDevicePassword(storage)).rejects.toBeInstanceOf(ResetRefusedError)
    expect(vault.calls).toEqual([])
    expect(storage.map.size).toBe(Object.keys({ ...kept, ...payments, ...wallet }).length)
  })
})

describe('developer settings', () => {
  it('round-trip, and survive removing the wallet', async () => {
    const { SKIP_BACKUP_CHECK_KEY, readSkipBackupCheck, writeSkipBackupCheck } = await import('../src/lib/utils/devSettings')
    expect(readSkipBackupCheck(storage)).toBe(false)
    writeSkipBackupCheck(true, storage)
    expect(readSkipBackupCheck(storage)).toBe(true)
    clearLocalWalletStorage({ preservePayments: false }, storage)
    expect(storage.map.get(SKIP_BACKUP_CHECK_KEY)).toBe('1')
    writeSkipBackupCheck(false, storage)
    expect(readSkipBackupCheck(storage)).toBe(false)
  })
})
