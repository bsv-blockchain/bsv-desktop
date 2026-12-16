/**
 * The pieces around the backup code that cannot be run without the Electron app: the storage
 * methods it calls through the bridge must be allowed, and the local keys it keeps must
 * survive logout and wallet removal.
 */
import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { BACKUP_LOCAL_KEY_PREFIXES } from '../src/lib/services/backupCache/constants'
import { clearLocalWalletStorage } from '../src/lib/services/WalletService'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf-8')

describe('storage bridge', () => {
  it('allows every storage method the backup adapter calls', () => {
    const adapter = read('src/lib/services/backupCache/storageAdapter.ts')
    const called = new Set([...adapter.matchAll(/call(?:<[^>]*>)?\(\s*'(\w+)'/g)].map(m => m[1]))
    // the adapter also calls the bridge's own makeAvailable, which has its own channel
    expect([...called].sort()).toEqual(['findOrInsertSyncStateAuth', 'findOrInsertUser', 'findProvenTxReqs', 'findProvenTxs', 'findTransactions', 'getSyncChunk', 'processSyncChunk', 'updateProvenTxReqWithNewProvenTx'])
    const main = read('electron/storage.ts')
    const list = main.slice(main.indexOf('ALLOWED_STORAGE_METHODS'), main.indexOf(']);', main.indexOf('ALLOWED_STORAGE_METHODS')))
    for (const method of called) expect(list, method).toContain(`'${method}'`)
  })
})

describe('local backup state across logout and removal', () => {
  const identity = `02${'12'.repeat(32)}`
  const state: Record<string, string> = {
    backupDeviceId: 'ab'.repeat(16),
    [`backupPushEnabled-${identity}`]: 'false',
    [`backupCursor-main-${identity}-${'ab'.repeat(16)}`]: '{"seq":3}',
    [`backupRestoreChecked-main-${identity}`]: 'true',
    [`backupRestorePending-test-${identity}`]: '{"failures":1}'
  }

  const fakeStorage = (initial: Record<string, string>): Storage => {
    const map = new Map(Object.entries(initial))
    return {
      get length() { return map.size },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v) },
      removeItem: (k: string) => { map.delete(k) },
      clear: () => map.clear()
    } as Storage
  }

  it('keeps every backup key, whichever way local state is cleared', () => {
    for (const preservePayments of [true, false]) {
      const storage = fakeStorage({ ...state, snap: 'x', permissionsConfig: '{}' })
      clearLocalWalletStorage({ preservePayments }, storage)
      const left: Record<string, string> = {}
      for (let i = 0; i < storage.length; i++) left[storage.key(i)!] = storage.getItem(storage.key(i)!)!
      expect(left).toEqual(state)
    }
  })

  it('names a prefix for every key family', () => {
    for (const key of Object.keys(state)) expect(BACKUP_LOCAL_KEY_PREFIXES.some(prefix => key.startsWith(prefix)), key).toBe(true)
  })
})
