/**
 * Regression tests for anointing the Message Box host.
 *
 * In @bsv/message-box-client 1.x, `init()` also advertised the host on the
 * overlay. From 2.x it only selects the host and loads the identity key; the
 * advertisement needs an explicit `anointHost()`. PeerPayManager still relied on
 * `init()`, so the "Anoint Host" button spun briefly and the host stayed
 * "Not Anointed" with no transaction ever created.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const HOST = 'https://messagebox.babbage.systems'
const IDENTITY = `02${'42'.repeat(32)}`

const client = {
  acceptPayment: vi.fn(),
  findIncomingPaymentsByMessageId: vi.fn(),
  listMessages: vi.fn(),
  listMessagesLite: vi.fn(),
  listenForLiveMessages: vi.fn(),
  acknowledgeMessage: vi.fn(),
  init: vi.fn(async () => {}),
  anointHost: vi.fn(async () => ({ txid: 'ab'.repeat(32) })),
  getIdentityKey: vi.fn(async () => IDENTITY),
  queryAdvertisements: vi.fn(async (): Promise<any[]> => []),
  revokeHostAdvertisement: vi.fn(async () => {}),
}

vi.mock('@bsv/message-box-client', () => ({
  PeerPayClient: vi.fn(function () { return Object.assign(client, { authFetch: { fetch: vi.fn() } }) }),
}))

async function managerWithClient() {
  const { PeerPayManager } = await import('../src/lib/services/PeerPayManager')
  const manager = new PeerPayManager()
  await manager.createClient({ listOutputs: async () => ({ outputs: [], totalOutputs: 0 }) }, HOST, 'admin.local')
  return manager
}

describe('PeerPayManager.anointCurrentHost', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    client.queryAdvertisements.mockResolvedValue([])
  })

  it('advertises the host on the overlay, not just init()', async () => {
    const manager = await managerWithClient()
    client.queryAdvertisements.mockResolvedValue([{ host: HOST }])

    await manager.anointCurrentHost(HOST)

    expect(client.anointHost).toHaveBeenCalledWith(HOST)
    expect(manager.getSnapshot().isHostAnointed).toBe(true)
    expect(manager.getSnapshot().anointmentLoading).toBe(false)
  })

  it('keeps an unconfirmed advertisement pending and rechecks without spending again', async () => {
    const manager = await managerWithClient()
    await expect(manager.anointCurrentHost(HOST)).rejects.toThrow('couldn’t verify')
    client.queryAdvertisements.mockResolvedValue([{ host: HOST }, { host: 'https://another.example.org' }])
    await expect(manager.anointCurrentHost(HOST)).rejects.toThrow('couldn’t verify')
    client.queryAdvertisements.mockResolvedValue([{ host: HOST + '/' }])
    await manager.anointCurrentHost(HOST)
    expect(client.anointHost).toHaveBeenCalledTimes(1)
    expect(manager.getSnapshot().isHostAnointed).toBe(true)
  })

  it('does not advertise an already bound host again after a lookup outage', async () => {
    client.queryAdvertisements.mockResolvedValueOnce([{ host: HOST }])
    const manager = await managerWithClient()
    client.queryAdvertisements.mockRejectedValueOnce(new Error('offline'))
    await manager.checkAnointmentStatus(HOST)
    await expect(manager.anointCurrentHost(HOST)).rejects.toThrow('couldn’t verify')
    expect(client.anointHost).not.toHaveBeenCalled()
  })

  it('cannot publish on a replaced service or restore its status after reset', async () => {
    const manager = await managerWithClient()
    await expect(manager.anointCurrentHost(HOST + '/other')).rejects.toThrow('changed')
    expect(client.anointHost).not.toHaveBeenCalled()
    let finish!: (ads: any[]) => void
    client.queryAdvertisements.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const lookup = manager.checkAnointmentStatus(HOST)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    manager.reset()
    finish([{ host: HOST }])
    await lookup
    expect(manager.getSnapshot().isHostAnointed).toBe(false)
  })

  it('does not create a transaction while only creating the client', async () => {
    await managerWithClient()
    expect(client.anointHost).not.toHaveBeenCalled()
  })

  it('refuses to pay after an incomplete inventory, then allows a fresh choice after a read-only refresh', async () => {
    const { PeerPayManager } = await import('../src/lib/services/PeerPayManager')
    const manager = new PeerPayManager()
    const listOutputs = vi.fn(async () => ({ totalOutputs: 0, outputs: [] }))
      .mockResolvedValueOnce({ totalOutputs: 1, outputs: [] })
    await manager.createClient({ listOutputs }, HOST, 'admin.local')
    expect(manager.getSnapshot().registrationPending).toBe(true)
    await manager.checkAnointmentStatus(HOST)
    expect(manager.getSnapshot().registrationPending).toBe(false)
    expect(client.anointHost).not.toHaveBeenCalled()
    expect(client.queryAdvertisements).toHaveBeenCalledWith(IDENTITY, undefined, { requireComplete: true })
    expect(listOutputs).toHaveBeenCalledWith({ basket: 'overlay advertisements', limit: 1000 }, 'admin.local')
  })

  it('surfaces a failed advertisement and clears the loading state', async () => {
    const manager = await managerWithClient()
    client.anointHost.mockRejectedValueOnce(new Error('Insufficient funds'))

    await expect(manager.anointCurrentHost(HOST)).rejects.toThrow('Insufficient funds')
    expect(manager.getSnapshot().anointmentLoading).toBe(false)
  })
})

describe('PeerPayManager drops old clients cleanly (desktop review minor 11)', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('disconnects the old client\'s websocket when the client is replaced or destroyed', async () => {
    const disconnectWebSocket = vi.fn(async () => {})
    ;(client as any).disconnectWebSocket = disconnectWebSocket
    try {
      const manager = await managerWithClient()
      await manager.replaceClient({}, HOST, 'admin.local')
      expect(disconnectWebSocket).toHaveBeenCalledTimes(1)
      await manager.destroyClient(HOST)
      expect(disconnectWebSocket).toHaveBeenCalledTimes(2)
      expect(manager.getSnapshot().peerPayClient).toBeNull()
    } finally { delete (client as any).disconnectWebSocket }
  })

  it('still replaces the client when the disconnect fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(client as any).disconnectWebSocket = vi.fn(async () => { throw new Error('socket gone') })
    try {
      const manager = await managerWithClient()
      await manager.replaceClient({}, HOST, 'admin.local')
      expect(manager.getSnapshot().peerPayClient).toBe(client)
    } finally { delete (client as any).disconnectWebSocket; warn.mockRestore() }
  })
})
