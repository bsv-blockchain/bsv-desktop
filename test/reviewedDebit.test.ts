import { describe, expect, it, vi } from 'vitest'
import { Beef, CachedKeyDeriver, P2PKH, PrivateKey, Transaction, Utils } from '@bsv/sdk'
import { ScriptTemplateBRC29, Wallet, WalletPermissionsManager, type PermissionToken, type PermissionActionReview } from '@bsv/wallet-toolbox-client'
import { AccessChangeCancelled, reviewRevocations } from '../src/lib/services/reviewedDebit'
import { disconnectApps } from '../src/lib/pages/Dashboard/Apps/disconnectApps'
import { AddressPaymentUncertain, sendToAddress } from '../src/lib/pages/Dashboard/Payments/paymentCost'
import { prepareMessageBoxPayment } from '../src/lib/pages/Dashboard/Payments/messageBoxPayments'

const origin = 'wallet.example'
const recipient = PrivateKey.fromRandom().toPublicKey()
const reference = Utils.toBase64([1, 2, 3, 4])
const token = { txid: 'a'.repeat(64), outputIndex: 1, originator: 'app.example' } as PermissionToken
const quote = Object.freeze({ reference, requestedOutputs: 0, recoveredInputs: 1, networkFee: 1, storageFee: 10, total: 10 })

describe('one reviewed access change', () => {
  function setup() {
    let current = true
    const submit = vi.fn(async (tokens: PermissionToken[], review: PermissionActionReview) => {
      if (!await review.confirm(quote)) throw Object.assign(Error(), { code: 'PERMISSION_ACTION_CANCELLED' })
      expect(await review.beforeSubmit(Object.freeze({ ...quote }))).toBe(false)
      expect(await review.beforeSubmit(quote)).toBe(true)
      expect(await review.beforeSubmit(quote)).toBe(false)
      return tokens
    })
    const revokeSessionPermissions = vi.fn()
    const manager = {
      signReviewedAction: vi.fn(), revokePermissions: submit, revokeSessionPermissions,
      listProtocolPermissions: vi.fn(async () => [token]), listBasketAccess: async () => [],
      listCertificateAccess: async () => [], listSpendingAuthorizations: async () => []
    } as unknown as WalletPermissionsManager
    const ask = vi.fn(async () => true)
    reviewRevocations(manager, () => current, ask)
    return { ask, manager, submit, revokeSessionPermissions, lock: () => { current = false } }
  }

  it('binds single and grouped revocations to a one-use frozen quote', async () => {
    const f = setup()
    await f.manager.revokePermission(token)
    expect(f.ask).toHaveBeenCalledExactlyOnceWith(f.manager, { kind: 'revoke', recipient: token.originator, count: 1, cost: quote })
    expect(f.submit).toHaveBeenCalledOnce()
    await expect(f.manager.revokePermissions([token, token])).rejects.toThrow('Refresh')
    await expect(f.manager.revokePermissions([token, { ...token, outputIndex: 2, originator: 'other.example' }])).rejects.toThrow('Refresh')
    await expect(f.manager.revokePermissions(Array.from({ length: 16 }, (_, outputIndex) => ({ ...token, outputIndex })))).rejects.toThrow('15')
    expect(f.submit).toHaveBeenCalledOnce()
  })

  it('a cancel stops a bulk operation without forgetting approvals or funding another transaction', async () => {
    const f = setup()
    f.ask.mockResolvedValueOnce(false)
    const results = await disconnectApps(f.manager, ['app.example', 'other.example'])
    expect(results).toMatchObject([{ cancelled: true, done: false }])
    expect(f.submit).toHaveBeenCalledOnce()
    expect(f.revokeSessionPermissions).not.toHaveBeenCalled()
  })

  it('rejects concurrent approvals and invalidates an old profile before signing', async () => {
    const f = setup()
    f.ask.mockImplementationOnce(async () => {
      await expect(f.manager.revokePermission(token)).rejects.toThrow('Finish')
      f.lock()
      return true
    })
    await expect(f.manager.revokePermission(token)).rejects.toBeInstanceOf(AccessChangeCancelled)
    expect(f.submit).toHaveBeenCalledOnce()
  })
})

// Published Wallet and WPM, local storage that records but never broadcasts.
function funded() {
  const root = PrivateKey.fromRandom()
  const pub = root.toPublicKey().toString()
  const keyDeriver = new CachedKeyDeriver(root)
  const derivationPrefix = Utils.toBase64([5]), derivationSuffix = Utils.toBase64([6])
  const lock = new ScriptTemplateBRC29({ derivationPrefix, derivationSuffix, keyDeriver }).lock(root.toString(), pub)
  const source = new Transaction()
  source.addOutput({ satoshis: 111, lockingScript: lock })
  const proof = new Beef()
  proof.mergeRawTx(source.toBinary())
  const createAction = vi.fn(async args => ({
    reference, derivationPrefix, inputBeef: proof.toBinary(),
    inputs: [{ vin: 0, sourceSatoshis: 111, sourceTxid: source.id('hex'), sourceVout: 0, sourceTransaction: source.toBinary(),
      sourceLockingScript: lock.toHex(), senderIdentityKey: pub, providedBy: 'storage', type: 'P2PKH', derivationPrefix, derivationSuffix }],
    outputs: [
      { ...args.outputs[0], vout: 0, purpose: 'payment', providedBy: 'you' },
      { vout: 1, purpose: 'service-charge', satoshis: 10, lockingScript: lock.toHex(), providedBy: 'storage' }
    ]
  }))
  const abortAction = vi.fn(async () => ({ aborted: true }))
  const processAction = vi.fn(async ({ rawTx }) => {
    const tx = Transaction.fromBinary(rawTx)
    expect(tx.inputs[0].unlockingScript.toHex()).toBeTruthy()
    return {}
  })
  const storage = { _authId: { identityKey: pub }, setWalletChain() {}, abortAction, createAction, processAction }
  const wallet = new Wallet({ chain: 'test', keyDeriver, storage: storage as any, lookupResolver: {} as any })
  wallet.setAdminOriginator(origin)
  const manager = new WalletPermissionsManager(wallet, origin)
  const confirm = vi.fn(async () => true)
  const current = () => true
  const persist = vi.fn()
  const identity = () => prepareMessageBoxPayment(manager, recipient.toString(), 100, origin, undefined, persist, { confirm, current })
  const address = () => sendToAddress(manager, origin, new P2PKH().lock(recipient.toAddress()).toHex(), 100, 'outbound-address', { confirm, current })
  return { abortAction, processAction, createAction, confirm, persist, identity, address }
}

describe('final wallet debit', () => {
  it.each(['identity', 'address'] as const)('binds the full %s total before the one signed action', async method => {
    const f = funded()
    await f[method]()
    expect(f.confirm).toHaveBeenCalledExactlyOnceWith({ reference, requestedOutputs: 100, networkFee: 1, storageFee: 10, recoveredInputs: 0, total: 111 })
    expect(f.processAction).toHaveBeenCalledOnce()
    expect(f.confirm.mock.invocationCallOrder[0]).toBeLessThan(f.processAction.mock.invocationCallOrder[0])
    if (method === 'identity') expect(f.persist).toHaveBeenCalledOnce()
  })

  it.each(['identity', 'address'] as const)('releases an unsigned %s on cancellation', async method => {
    const f = funded()
    f.confirm.mockResolvedValue(false)
    await expect(f[method]()).rejects.toThrow('Review cancelled')
    expect(f.processAction).not.toHaveBeenCalled()
    expect(f.persist).not.toHaveBeenCalled()
    expect(f.abortAction).toHaveBeenCalledOnce()
  })

  it('does not retry or abort after losing a signed address response', async () => {
    const f = funded()
    f.processAction.mockRejectedValueOnce(Error('lost reply'))
    await expect(f.address()).rejects.toBeInstanceOf(AddressPaymentUncertain)
    expect(f.createAction).toHaveBeenCalledOnce()
    expect(f.processAction).toHaveBeenCalledOnce()
    expect(f.abortAction).not.toHaveBeenCalled()
  })
})
