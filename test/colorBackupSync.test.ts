/**
 * Backup sync and the 1Color broadcast guard (contract §8.2).
 *
 * A req the guard withheld sits at `sending` until main's re-park sweep moves
 * it to `nosend`. A backup storage server's monitor posts `unsent`/`sending`
 * reqs it receives, so a sync inside that window would hand it a 1Color
 * transaction to broadcast. Backups sync only on an explicit action (Sync now,
 * add a backup, switch primary), and each of those first asks main for the
 * held list, which runs the sweep. A failing sweep is logged and the sync
 * still runs (the guard's own state is unchanged by it).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('../src/lib/utils/toast', () => ({ toast: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock('../src/lib/services/secrets', () => ({ getSnapshot: () => null, getKeyHex: () => null, getMnemonic: () => null, setSnapshot: vi.fn() }))

import { WalletDataSession } from '../src/lib/walletPortability/session'
import { WalletDataStorageManager } from '../src/lib/walletPortability/WalletDataStorageManager'
import { WalletService } from '../src/lib/services/WalletService'

const IDENTITY = '02' + '11'.repeat(32)

let order: string[]
let held: ReturnType<typeof vi.fn>

function service () {
  const s = new WalletService()
  const state = s as any
  state.walletData = { identityKey: IDENTITY, chain: 'test' }
  state._wallet = {}
  state._backupStorageUrls = ['https://store.example']
  state._managers = {
    walletManager: {},
    storageManager: {
      _authId: { identityKey: IDENTITY },
      isAvailable: () => true,
      updateBackups: vi.fn(async () => { order.push('sync') }),
      setActive: vi.fn(async () => { order.push('setActive') }),
      addWalletStorageProvider: vi.fn(async () => {}),
      getStores: vi.fn(() => [
        { isActive: true, isEnabled: true, storageIdentityKey: 'local', endpointURL: undefined },
        { isActive: false, isBackup: true, storageIdentityKey: 'remote', endpointURL: 'https://store.example' }
      ])
    }
  }
  vi.spyOn(state, 'saveEnhancedSnapshot').mockReturnValue('snapshot')
  return { s, state }
}

beforeEach(() => {
  order = []
  held = vi.fn(async () => { order.push('sweep'); return [] as string[] })
  vi.stubGlobal('window', { electronAPI: { colorGuard: { held }, walletData: { call: vi.fn(async () => undefined) } } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('every backup sync runs the color guard sweep first', () => {
  it('Sync now', async () => {
    const { s } = service()
    await s.syncBackupStorage()
    expect(held).toHaveBeenCalledWith(IDENTITY, 'test')
    expect(order).toEqual(['sweep', 'sync'])
  })

  it('switching the primary storage', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    const [local, remote] = manager.getStores()
    manager.setActive.mockImplementationOnce(async () => {
      order.push('setActive')
      manager.getStores.mockReturnValue([
        { ...remote, isActive: true, isEnabled: true, isBackup: false },
        { ...local, isActive: false, isEnabled: false, isBackup: true }
      ])
    })
    await s.setPrimaryStorage('https://store.example')
    expect(order).toEqual(['sweep', 'setActive'])
  })

  it('adding a backup', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    const [local, remote] = manager.getStores()
    const backup = { isActive: false, isBackup: true, storageIdentityKey: 'second', endpointURL: 'https://backup.example' }
    manager.addWalletStorageProvider.mockImplementationOnce(async () => {
      manager.getStores.mockReturnValue([{ ...local, isEnabled: false }, remote, { ...backup, isActive: true, isConflicting: true, isBackup: false }])
    })
    manager.setActive.mockImplementationOnce(async () => {
      order.push('setActive')
      manager.getStores.mockReturnValue([local, remote, backup])
    })
    vi.stubGlobal('window', { electronAPI: { colorGuard: { held } } })
    // StorageClient's handshake is not under test: the provider is added as given
    const { StorageClient } = await import('@bsv/wallet-toolbox-client')
    vi.spyOn(StorageClient.prototype, 'makeAvailable').mockResolvedValue({} as any)
    await s.addBackupStorageUrl('https://backup.example')
    expect(order).toEqual(['sweep', 'setActive'])
  })

  it('a failing sweep is logged and the sync still runs; no bridge skips it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    held.mockRejectedValueOnce(new Error('main unreachable'))
    const { s } = service()
    await s.syncBackupStorage()
    expect(order).toEqual(['sync'])
    expect(warn).toHaveBeenCalled()

    vi.stubGlobal('window', { electronAPI: {} })
    order = []
    await s.syncBackupStorage()
    expect(order).toEqual(['sync'])
  })
})

describe('sync all backups', () => {
  it('does not claim success when startup skipped the only configured backup', async () => {
    const { s, state } = service()
    const manager = new WalletDataStorageManager(IDENTITY, {
      isStorageProvider: () => false,
      makeAvailable: async () => ({ chain: 'test', storageName: 'local', storageIdentityKey: 'local' }),
      findOrInsertUser: async () => ({ user: { userId: 1, identityKey: IDENTITY, activeStorage: 'local' } })
    } as any)
    await manager.makeAvailable()
    state._managers.storageManager = manager
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
    expect(s.backupStorageUrls).toEqual(['https://store.example'])
    expect(manager.isActiveEnabled).toBe(true)
  })

  it('updates available backups but distinguishes a partial copy until the missing one reconnects', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    state._backupStorageUrls = ['https://store.example', 'https://offline.example']
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
    expect(manager.updateBackups).toHaveBeenCalledOnce()
    const stores = manager.getStores()
    manager.getStores.mockReturnValue([...stores, { ...stores[1], endpointURL: 'https://offline.example', storageIdentityKey: 'second' }])
    await expect(s.syncBackupStorage()).resolves.toBeUndefined()
    expect(manager.updateBackups).toHaveBeenCalledTimes(2)
  })

  it('never writes to a removed destination while the old storage session is attached', async () => {
    const { s, state } = service()
    state._backupStorageUrls = ['https://other.example']
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
    expect(state._managers.storageManager.updateBackups).not.toHaveBeenCalled()
  })

  it('refuses sync when the active source is disabled or still disputed', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    const [active, backup] = manager.getStores()
    manager.getStores.mockReturnValue([{ ...active, isEnabled: false }, backup])
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
    expect(manager.updateBackups).not.toHaveBeenCalled()
  })

  it('does not start a copy in a session closed during the color sweep', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    held.mockImplementationOnce(async () => { state._managers = {}; return [] })
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
    expect(manager.updateBackups).not.toHaveBeenCalled()
  })

  it('rejects stale completion when a different session opens during sync', async () => {
    const { s, state } = service()
    state._managers.storageManager.updateBackups.mockImplementationOnce(async () => { state._managers = {} })
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
  })

  it('does not substitute an automatic sync promise when the sync method is missing', async () => {
    const { s, state } = service()
    state._managers.storageManager.updateBackups = undefined
    await expect(s.syncBackupStorage()).rejects.toThrow('Reopen')
  })

  it('syncs a local backup of an active remote wallet', async () => {
    const { s, state } = service()
    state._backupStorageUrls = ['LOCAL_STORAGE']
    state._selectedStorageUrl = 'https://store.example'
    state._useRemoteStorage = true
    const manager = state._managers.storageManager
    const [active, backup] = manager.getStores()
    manager.getStores.mockReturnValue([{ ...active, endpointURL: 'https://store.example' }, { ...backup, endpointURL: undefined }])
    await s.syncBackupStorage()
    expect(manager.updateBackups).toHaveBeenCalledOnce()
  })

  it('preserves a configured offline backup across a primary switch', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    const [local, remote] = manager.getStores()
    state._backupStorageUrls.push('https://offline.example')
    manager.setActive.mockImplementationOnce(async () => {
      manager.getStores.mockReturnValue([
        { ...remote, isActive: true, isEnabled: true, isBackup: false },
        { ...local, isActive: false, isEnabled: false, isBackup: true }
      ])
    })
    await s.setPrimaryStorage('https://store.example')
    expect(s.backupStorageUrls).toEqual(['LOCAL_STORAGE', 'https://offline.example'])
  })
})

describe('changing backup settings', () => {
  it('never saves a primary if the manager did not enable that specific store', async () => {
    const { s, state } = service()
    await expect(s.setPrimaryStorage('https://store.example')).rejects.toThrow('Reopen')
    expect(state.saveEnhancedSnapshot).not.toHaveBeenCalled()
    expect(window.electronAPI.walletData.call).not.toHaveBeenCalled()
    expect(s.useRemoteStorage).toBe(false)
  })

  it('does not promote a configured but unavailable backup', async () => {
    const { s, state } = service()
    state._backupStorageUrls.push('https://offline.example')
    await expect(s.setPrimaryStorage('https://offline.example')).rejects.toThrow('Reopen')
    expect(state._managers.storageManager.setActive).not.toHaveBeenCalled()
    expect(state.saveEnhancedSnapshot).not.toHaveBeenCalled()
  })

  it('does not change preferences in a new wallet when the old switch completes', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    manager.setActive.mockImplementationOnce(async () => { state._managers = {} })
    await expect(s.setPrimaryStorage('https://store.example')).rejects.toThrow('Reopen')
    expect(state.saveEnhancedSnapshot).not.toHaveBeenCalled()
    expect(window.electronAPI.walletData.call).not.toHaveBeenCalled()
  })

  it('does not trigger a primary transition when the backup agrees with the active store', async () => {
    const { s, state } = service()
    const manager = state._managers.storageManager
    const stores = manager.getStores()
    manager.addWalletStorageProvider.mockImplementationOnce(async () => {
      manager.getStores.mockReturnValue([...stores, { ...stores[1], storageIdentityKey: 'second', endpointURL: 'https://backup.example' }])
    })
    const { StorageClient } = await import('@bsv/wallet-toolbox-client')
    vi.spyOn(StorageClient.prototype, 'makeAvailable').mockResolvedValue({} as any)
    await s.addBackupStorageUrl('https://backup.example')
    expect(manager.setActive).not.toHaveBeenCalled()
    expect(s.backupStorageUrls).toEqual(['https://store.example', 'https://backup.example'])
  })
})

describe('wallet file backup source', () => {
  it.each([
    { isEnabled: false, endpointURL: undefined },
    { isEnabled: true, endpointURL: 'https://other.example' }
  ])('refuses a stale local export with %o', async (view) => {
    const manager = {
      getStores: () => [{ ...view, isActive: true, storageIdentityKey: 'other' }],
      runAsSync: (operation: (reader: object) => Promise<unknown>) => operation({})
    }
    const call = vi.fn(async () => ({}))
    vi.stubGlobal('window', { electronAPI: { walletData: { call } } })
    const session = new WalletDataSession(IDENTITY, 'test', manager as any, true)
    await expect(session.export('synthetic passphrase')).rejects.toThrow('primary storage')
    expect(call).not.toHaveBeenCalled()
  })

  it('allows export of an enabled local primary after reopening', async () => {
    const manager = {
      getStores: () => [{ isActive: true, isEnabled: true, storageIdentityKey: 'local' }],
      runAsSync: (operation: (reader: object) => Promise<unknown>) => operation({})
    }
    const call = vi.fn(async (method: string) => method === 'capture' ? { id: 'synthetic' } : true)
    vi.stubGlobal('window', { electronAPI: { walletData: { call } } })
    const session = new WalletDataSession(IDENTITY, 'test', manager as any, true)
    await expect(session.export('synthetic passphrase')).resolves.toBe(true)
    expect(call.mock.calls.map(args => args[0])).toEqual(['capture', 'exportSnapshot'])
  })
})
