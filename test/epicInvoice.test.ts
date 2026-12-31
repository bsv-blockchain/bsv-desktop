import { describe, expect, it, vi } from 'vitest'
import { encodeCode } from '@bsv/epic/core'
import { epicLookupQuestion } from '@bsv/epic/overlay'
import { openAccount } from '../integrations/epic-fixed-invoice/wallet.mjs'
import { mainnet, requireLive, verifyAncestry } from '../integrations/epic-fixed-invoice/chain.mjs'

const identity = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const digest = new Uint8Array(20).fill(0xab)
const code = encodeCode(digest, 'epic-unsafe')
const marker = 'cd'.repeat(32)

// Use the published client and its journal. The test wallet has no signer or funds.
async function account(role = 'payer', state?: object) {
  const key = `epic-unsafe/${mainnet}/${role}/${identity}`
  const records = new Map<string, string>()
  if (state) records.set(key, JSON.stringify(state))
  const wallet = {
    getPublicKey: vi.fn(async () => ({ publicKey: identity })),
    getServices: () => ({ getChainTracker: async () => ({}) }),
    createHmac: async () => ({ hmac: Array(32).fill(0) }),
    createAction: vi.fn(),
    internalizeAction: vi.fn(),
    pendingSignActions: {}
  }
  const request = vi.fn(async (_path: string, _options?: RequestInit) => ({
    result: {} as Record<string, unknown>
  }))
  const api = await openAccount({
    role, wallet, originator: 'localhost', expectedIdentity: identity, isCurrent: () => true,
    store: {
      getItem: (name: string) => records.get(name) ?? null,
      setItem: (name: string, value: string) => records.set(name, value),
      removeItem: (name: string) => records.delete(name)
    }
  }, {
    chain: { genesis: mainnet, branch: 'bsv-mainnet' },
    events: { read: async () => [] },
    request
  })
  return { api, wallet, request }
}

describe('EPIC fixed-key invoices', () => {
  it('rejects a certified code and a changed identity before discovery or signing', async () => {
    const { api, wallet, request } = await account()
    const approve = vi.fn()
    await expect(api.pay(encodeCode(digest, 'epic'), approve)).rejects.toThrow('epic-unsafe')
    wallet.getPublicKey.mockResolvedValue({ publicKey: '03' + identity.slice(2) })
    await expect(api.pay(code, approve)).rejects.toThrow('wallet changed')
    expect(approve).not.toHaveBeenCalled()
    expect(wallet.createAction).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
    expect(api.read()).toBeNull()
  })

  it('retains the prior receipt if the next lookup has conflicting matches', async () => {
    const receipt = { code: encodeCode(new Uint8Array(20).fill(1), 'epic-unsafe'), paid: marker, amount: 123 }
    const { api, request, wallet } = await account('payer', receipt)
    request.mockResolvedValue({ result: { type: 'output-list', outputs: [{ outputIndex: 0 }, { outputIndex: 0 }] } })
    await expect(api.pay(code, vi.fn())).rejects.toThrow('one active fixed-key invoice')
    expect(request).toHaveBeenCalledWith('/lookup', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify(epicLookupQuestion('ab'.repeat(20)))
    }))
    expect(wallet.createAction).not.toHaveBeenCalled()
    expect(api.read()).toEqual(receipt)
  })

  it('treats a submitted txid without evidence as pending and never credits it', async () => {
    const { api, request, wallet } = await account('issuer', { code, marker, amount: 1000 })
    const submitted = '12'.repeat(32)
    request.mockResolvedValue({ result: { pending: true, submitted } })
    await api.receive()
    expect(api.read()).toEqual({ code, marker, amount: 1000, submitted })
    expect(wallet.internalizeAction).not.toHaveBeenCalled()
  })

  it('rejects spendability evidence for a different amount and unresolved ancestry', async () => {
    const tx = { id: () => marker, inputs: [{}], outputs: [{ satoshis: 1, lockingScript: { toHex: () => '51' } }], lockTime: 0 }
    const services = { getUtxoStatus: async () => ({
      status: 'success', isUtxo: true, details: [{ txid: marker, index: 0, satoshis: 2 }]
    }) }
    await expect(requireLive(services, tx, 0)).rejects.toThrow('spendability')
    await expect(verifyAncestry(tx, {})).rejects.toThrow('ancestry')
  })
})
