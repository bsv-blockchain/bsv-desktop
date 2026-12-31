import { describe, expect, it, vi } from 'vitest'
import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'
import { WalletSessionError, type WalletInterface } from '@bsv/sdk'
import { guardWalletSessionEffects } from '../src/lib/services/walletSessionEffects'

const identityKey = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'

/** Actual permission-manager one-use approval, without a transaction or token write. */
function fixture() {
  const rawRead = vi.fn(async () => ({ publicKey: identityKey }))
  let generation = 1
  let currentManager: WalletPermissionsManager
  let manager: WalletPermissionsManager
  const guarded = guardWalletSessionEffects({ getPublicKey: rawRead } as unknown as WalletInterface, () => {
    if (generation !== 1 || currentManager !== manager) throw new WalletSessionError()
  })
  manager = new WalletPermissionsManager(guarded, 'internal.example', { seekGroupedPermission: false })
  currentManager = manager
  vi.spyOn(manager as any, 'findProtocolToken').mockResolvedValue(undefined)
  let requestID: string | undefined
  manager.bindCallback('onProtocolPermissionRequested', request => { requestID = request.requestID })
  const run = async () => {
    const result = manager.getPublicKey({ identityKey: true }, 'shop.example')
    // Observe any rejection immediately while the real approval remains pending.
    const observed = result.then(value => ({ value }), error => ({ error }))
    await vi.waitFor(() => expect(requestID).toBeTypeOf('string'))
    return {
      observed,
      approve: () => manager.grantPermission({ requestID: requestID!, ephemeral: true } as any),
    }
  }
  return {
    run, rawRead,
    changeProfile: () => { generation++ },
    replaceManager: () => { currentManager = new WalletPermissionsManager(guarded, 'internal.example', { seekGroupedPermission: false }) },
  }
}

describe('concrete raw wallet beneath the published permissions manager', () => {
  it.each(['changeProfile', 'replaceManager'] as const)('refuses after %s while the real permission prompt waits', async change => {
    const f = fixture()
    const pending = await f.run()
    f[change]()
    await pending.approve()
    const outcome = await pending.observed
    expect('error' in outcome && outcome.error).toMatchObject({ code: 'WALLET_SESSION_CHANGED' })
    expect(f.rawRead).not.toHaveBeenCalled()
  })

  it('finishes the same profile one-use approval with exactly one raw call', async () => {
    const f = fixture()
    const pending = await f.run()
    await pending.approve()
    expect(await pending.observed).toEqual({ value: { publicKey: identityKey } })
    expect(f.rawRead).toHaveBeenCalledOnce()
  })
})
