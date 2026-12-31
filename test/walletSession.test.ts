import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletSessionError, WALLET_SESSION_PROTOCOL, PrivateKey } from '@bsv/sdk'
import { guardWalletSessionEffects } from '../src/lib/services/walletSessionEffects'

const identity = `02${'12'.repeat(32)}`
const otherIdentity = new PrivateKey(42).toPublicKey().toString()
const send = vi.fn()
const listen = vi.fn()
let mod: typeof import('../src/onWalletReady')
const request = (path: string, body = '', headers: Record<string, string> = { origin: 'https://example.com' }, method = 'POST') =>
  ({ request_id: 42, path, body, headers, method })
const wallet = () => ({
  createAction: vi.fn(async () => ({ txid: 'original' })),
  internalizeAction: vi.fn(async () => ({ accepted: true })),
  getVersion: vi.fn(async () => ({ version: '1.0' })),
}) as any

beforeEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetModules()
  send.mockReset()
  listen.mockReset()
  ;(globalThis as any).window = { electronAPI: { onHttpRequest: listen, sendHttpResponse: send, approvals: { bridgeReady() {} } } }
  mod = await import('../src/onWalletReady')
  mod._test_reset()
})

async function connect(w = wallet(), assertCurrent = () => {}) {
  await mod.onWalletReady(w, { identityKey: identity, network: 'testnet', assertCurrent })
  const handler = listen.mock.calls[0][0]
  await handler(request('/walletSession', JSON.stringify({ protocol: WALLET_SESSION_PROTOCOL, identityKey: identity, network: 'testnet' })))
  const reply = send.mock.calls.at(-1)![0]
  expect(reply.status).toBe(200)
  return { handler, w, session: JSON.parse(reply.body) }
}

describe('profile-bound HTTP wallet sessions', () => {
  it('dispatches against the captured wallet and preserves JSON bytes', async () => {
    const { handler, w, session } = await connect()
    expect(session.sessionToken).toMatch(/^[0-9a-f]{64}$/)
    await handler(request('/createAction', JSON.stringify({ description: 'once', inputBEEF: [1, 2] }), { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(200)
    expect(w.createAction).toHaveBeenCalledWith({ description: 'once', inputBEEF: [1, 2] }, 'example.com')
  })

  it('rejects profile change before dispatch with no wallet call', async () => {
    const { handler, w, session } = await connect()
    const b = wallet()
    await mod.onWalletReady(b, { identityKey: otherIdentity, network: 'testnet', assertCurrent() {} })
    await handler(request('/internalizeAction', '{}', { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
    expect(JSON.parse(send.mock.calls.at(-1)![0].body).code).toBe('WALLET_SESSION_CHANGED')
    expect(w.internalizeAction).not.toHaveBeenCalled()
    expect(b.internalizeAction).not.toHaveBeenCalled()
  })

  it.each(['http://example.com', 'https://example.com:8443', 'https://elsewhere.com'])('binds the exact origin %s', async origin => {
    const { handler, w, session } = await connect()
    await handler(request('/createAction', '{}', { origin, 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
    expect(w.createAction).not.toHaveBeenCalled()
  })

  it('does not mix browser and native originator scope', async () => {
    const { handler, w, session } = await connect()
    await handler(request('/createAction', '{}', { originator: 'example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
    expect(w.createAction).not.toHaveBeenCalled()
  })

  it('supports native originator-only clients', async () => {
    await mod.onWalletReady(wallet(), { identityKey: identity, network: 'mainnet', assertCurrent() {} })
    await listen.mock.calls[0][0](request('/walletSession', JSON.stringify({ protocol: WALLET_SESSION_PROTOCOL, identityKey: identity, network: 'mainnet' }), { originator: 'example.com' }))
    expect(send.mock.calls.at(-1)![0].status).toBe(200)
  })

  it.each(['{}', '{', JSON.stringify({ protocol: WALLET_SESSION_PROTOCOL, identityKey: identity, network: 'ttn' })])('rejects malformed negotiation %s', async body => {
    await mod.onWalletReady(wallet(), { identityKey: identity, network: 'testnet', assertCurrent() {} })
    await listen.mock.calls[0][0](request('/walletSession', body))
    expect(send.mock.calls.at(-1)![0].status).toBe(400)
  })

  it('refuses GET negotiation and preserves legacy callers', async () => {
    const { handler, w } = await connect()
    await handler(request('/walletSession', '{}', undefined, 'GET'))
    expect(send.mock.calls.at(-1)![0].status).toBe(405)
    await handler(request('/createAction', '{}'))
    expect(w.createAction).toHaveBeenCalledOnce()
  })

  it('rejects expired admission', async () => {
    const clock = vi.spyOn(Date, 'now')
    clock.mockReturnValue(1000000)
    vi.resetModules()
    mod = await import('../src/onWalletReady')
    const { handler, w, session } = await connect()
    clock.mockReturnValue(1300001)
    await handler(request('/createAction', '{}', { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
    expect(w.createAction).not.toHaveBeenCalled()
  })

  it('rejects stale runtime even before React reconnects the bridge', async () => {
    let active = true
    const { handler, w, session } = await connect(wallet(), () => { if (!active) throw new WalletSessionError() })
    active = false
    await handler(request('/createAction', '{}', { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
    expect(w.createAction).not.toHaveBeenCalled()
  })

  it('rejects a profile change while permission waits, without signing either wallet', async () => {
    let active = true
    let approve!: () => void
    const raw = wallet()
    const guarded = guardWalletSessionEffects(raw, () => { if (!active) throw new WalletSessionError() })
    const pm = wallet()
    pm.createAction = vi.fn(async args => { await new Promise<void>(resolve => { approve = resolve }); return guarded.createAction(args) })
    const { handler, session } = await connect(pm)
    const pending = handler(request('/createAction', '{}', { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    await vi.waitFor(() => expect(approve).toBeTypeOf('function'))
    active = false
    approve()
    await pending
    expect(raw.createAction).not.toHaveBeenCalled()
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
  })

  it('invalidates logout and return to the same identity', async () => {
    const { handler, w, session } = await connect()
    mod.clearWalletForHttpRoute(w)
    await mod.onWalletReady(w, { identityKey: identity, network: 'testnet', assertCurrent() {} })
    await handler(request('/createAction', '{}', { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(send.mock.calls.at(-1)![0].status).toBe(409)
    expect(w.createAction).not.toHaveBeenCalled()
  })

  it('rejects same-profile permission-manager replacement', async () => {
    let manager = 'first'
    const raw = wallet()
    const guarded = guardWalletSessionEffects(raw, () => { if (manager !== 'first') throw new WalletSessionError() })
    manager = 'second'
    expect(() => guarded.internalizeAction({} as any)).toThrow('profile changed')
    expect(raw.internalizeAction).not.toHaveBeenCalled()
  })

  it('keeps an admitted successful result when TTL expires during approval', async () => {
    vi.useFakeTimers()
    let approve!: () => void
    const w = wallet()
    w.createAction = vi.fn(async () => { await new Promise<void>(r => { approve = r }); return { txid: 'once' } })
    const { handler, session } = await connect(w)
    const pending = handler(request('/createAction', '{}', { origin: 'https://example.com', 'x-bsv-wallet-session': session.sessionToken }))
    expect(approve).toBeTypeOf('function')
    vi.advanceTimersByTime(300001)
    approve()
    await pending
    expect(send.mock.calls.at(-1)![0].status).toBe(200)
    expect(JSON.parse(send.mock.calls.at(-1)![0].body).txid).toBe('once')
  })
})
