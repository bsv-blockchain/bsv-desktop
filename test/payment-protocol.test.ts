import { describe, expect, it, vi } from 'vitest'
import { PeerPayClient } from '@bsv/message-box-client'
import { acceptVerifiedPayment, paymentBody } from '../src/lib/services/peerPayNotice'
import { AuthFetch } from '@bsv/sdk/auth/clients/AuthFetch'
import { PeerPayManager } from '../src/lib/services/PeerPayManager'
import { Beef, DEFAULT_SLAP_TRACKERS, DEFAULT_TESTNET_SLAP_TRACKERS, DEFAULT_TTN_SLAP_TRACKERS, HTTPSOverlayLookupFacilitator, P2PKH, PrivateKey, Transaction, UnlockingScript, Utils } from '@bsv/sdk'
import { encodeAnswerCode, encodeOfferCode } from '@bsv/webrtpay'
import { identityKey, parsePaymentTarget, peerPayLink, validAmount } from '../src/lib/pages/Dashboard/Payments/paymentProtocol'
import { deliverMessageBoxPayment, prepareMessageBoxPayment, prepareRoutedPayment, redeliverReceipt, relayed, resolvePaymentHost, canShareReceipt } from '../src/lib/pages/Dashboard/Payments/messageBoxPayments'

const key = new PrivateKey(1).toPublicKey().toString()
const address = new PrivateKey(1).toPublicKey().toAddress()
const testAddress = new PrivateKey(1).toPublicKey().toAddress('testnet')
const host = 'https://messagebox.bsvblockchain.tech'
const prefix = Utils.toBase64([1, 2, 3, 4])
const suffix = Utils.toBase64([5, 6, 7, 8])
const wireSession = (fields: Record<string, unknown>) => 'bsvpay1:' + Buffer.from(JSON.stringify(fields)).toString('base64url')
const mobileRequest = { v: 1, c: 4, s: Buffer.from(new Uint8Array(16).fill(1)).toString('base64url'), k: Buffer.from(new Uint8Array(32).fill(2)).toString('base64url'), i: key, a: 1200, n: 'main', p: prefix, x: suffix, o: 'i' }

function atomicPayment(amount = 1200) {
  const tx = new Transaction(1, [], [{ lockingScript: new P2PKH().lock(address), satoshis: amount }], 0)
  return { tx, bytes: tx.toAtomicBEEF() }
}
function walletMock() {
  const { bytes, tx } = atomicPayment()
  return {
    getPublicKey: vi.fn(async () => ({ publicKey: key })),
    createAction: vi.fn(async () => ({ signableTransaction: { reference: 'ref', tx: bytes } })),
    signAction: vi.fn(async () => ({ txid: tx.id('hex'), tx: bytes })),
    abortAction: vi.fn(async () => ({ aborted: true }))
  }
}

describe('universal payment inputs', () => {
  it('round trips a mobile-compatible identity payment link with an exact satoshi amount', () => {
    expect(parsePaymentTarget(peerPayLink(key, host, 1200), 'main')).toEqual({ kind: 'identity', recipient: key, host, amount: 1200 })
    expect(parsePaymentTarget(key.toUpperCase(), 'main')).toEqual({ kind: 'identity', recipient: key })
  })
  it('validates address checksums and prevents cross-network sends on all chains', () => {
    expect(parsePaymentTarget(address, 'main').recipient).toBe(address)
    for (const chain of ['test', 'ttn', 'tstn']) {
      expect(parsePaymentTarget(testAddress, chain).recipient).toBe(testAddress)
      expect(() => parsePaymentTarget(address, chain)).toThrow('Switch networks')
    }
    expect(() => parsePaymentTarget(testAddress, 'main')).toThrow('Switch networks')
    expect(() => parsePaymentTarget(address.slice(0, -1) + '2', 'main')).toThrow('valid wallet identifier')
  })
  it('parses bitcoin amounts exactly without rounding fractional satoshis', () => {
    expect(parsePaymentTarget(`bitcoin:${address}?amount=0.00001234`, 'main')).toMatchObject({ amount: 1234 })
    expect(() => parsePaymentTarget(`bitcoin:${address}?amount=0.000000001`, 'main')).toThrow('8 decimal')
    expect(() => parsePaymentTarget(`bitcoin:${address}?amount=0&amount=1`, 'main')).toThrow('duplicate')
    expect(() => parsePaymentTarget(`bitcoin:${address}?req-unknown=yes`, 'main')).toThrow('unsupported')
  })
  it('refuses invalid money, ambiguous links, invalid points and token requests', () => {
    for (const amount of [0, -1, 1.2, Infinity, NaN, Number.MAX_SAFE_INTEGER, '100']) expect(validAmount(amount)).toBe(false)
    expect(() => identityKey('02' + 'f'.repeat(64))).toThrow()
    for (const query of ['sats=0', 'sats=1.5', 'sats=NaN', 'sats=1&sats=2', 'asset=' + 'a'.repeat(64) + '.0', 'url=http://example.com', 'url=https://user:pass@example.com']) expect(() => parsePaymentTarget(`peerpay:${key}?${query}`, 'main')).toThrow()
  })
})

describe('face-to-face codes from other wallets', () => {
  const offer = (fields: Partial<Parameters<typeof encodeOfferCode>[0]> = {}) => encodeOfferCode({ sid: new Uint8Array(16).fill(7), identityKey: key, chain: 'main', amount: 1200, sdp: 'v=0\r\n', ...fields })
  it('pays the identity a WebRTPay offer code names, with its amount, even after the offer expired', () => {
    expect(parsePaymentTarget(offer(), 'main')).toEqual({ kind: 'identity', recipient: key, amount: 1200 })
    expect(parsePaymentTarget(`  ${offer({ amount: undefined, expiresAt: 1000 })}\n`, 'main')).toEqual({ kind: 'identity', recipient: key })
  })
  it('refuses an answer code, an offer for another network or none, and an unreadable code', () => {
    expect(() => parsePaymentTarget(encodeAnswerCode({ sid: new Uint8Array(16).fill(7), sdp: 'v=0\r\n' } as any), 'main')).toThrow('answer code')
    expect(() => parsePaymentTarget(offer({ chain: 'test' }), 'main')).toThrow('This request is for Testnet, but your wallet is on Mainnet')
    expect(() => parsePaymentTarget(offer({ chain: undefined }), 'main')).toThrow('which network')
    expect(() => parsePaymentTarget('webrtpay1:nonsense', 'main')).toThrow('could not be read')
  })
  it('pays the identity a BSV Wallet bsvpay1 request names, and refuses tokens, other networks and bad amounts', () => {
    expect(parsePaymentTarget(wireSession(mobileRequest), 'main')).toEqual({ kind: 'identity', recipient: key, amount: 1200 })
    const { a: _amount, n: _network, ...open } = mobileRequest
    expect(parsePaymentTarget(wireSession(open), 'test')).toEqual({ kind: 'identity', recipient: key })
    expect(() => parsePaymentTarget(wireSession(mobileRequest), 'test')).toThrow('This request is for Mainnet')
    expect(() => parsePaymentTarget(wireSession({ ...mobileRequest, t: {} }), 'main')).toThrow('token request')
    for (const amount of [null, 0, 1.2, -1, '1200']) expect(() => parsePaymentTarget(wireSession({ ...mobileRequest, a: amount }), 'main')).toThrow('invalid amount')
    expect(() => parsePaymentTarget('bsvpay1:%%%', 'main')).toThrow()
  })
  it('makes a payment link without a message box, as BSV Wallet does', () => {
    expect(peerPayLink(key)).toBe(`peerpay:${key}`)
    expect(peerPayLink(key, undefined, 500)).toBe(`peerpay:${key}?sats=500`)
    expect(parsePaymentTarget(peerPayLink(key, undefined, 500), 'main')).toEqual({ kind: 'identity', recipient: key, amount: 500 })
  })
})

describe('payments remain recoverable after interrupted delivery', () => {
  it('persists a message-box token before delivery; retry reuses the original transaction', async () => {
    const wallet = walletMock(), persist = vi.fn()
    const payment = await prepareMessageBoxPayment(wallet as any, key, 1200, 'wallet', host, persist)
    expect(persist).toHaveBeenCalledWith(payment)
    const client = { sendMessage: vi.fn().mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce({}) }
    await expect(deliverMessageBoxPayment(client as any, payment)).rejects.toThrow('connection lost')
    await deliverMessageBoxPayment(client as any, payment)
    expect(client.sendMessage.mock.calls[0]).toEqual(client.sendMessage.mock.calls[1])
    expect(wallet.createAction).toHaveBeenCalledTimes(1)
    expect(JSON.parse(client.sendMessage.mock.calls[1][0].body).transaction).toEqual(payment.token.transaction)
  })
})

describe('delivery to the recipient’s inbox', () => {
  const other = new PrivateKey(2).toPublicKey().toString()
  const remote = 'https://receive.example.org'
  const link = peerPayLink(key, remote, 1200, undefined, 'main')
  const lookup = (...hosts: string[]) => ({ queryAdvertisements: vi.fn().mockResolvedValue(hosts.map(host => ({ host }))) })

  it('does not reserve, sign, save or silently use the sender relay when no single route is known', async () => {
    for (const client of [lookup(), lookup(host, remote), { queryAdvertisements: vi.fn().mockRejectedValue(Error('offline')) }]) {
      const wallet = walletMock(), persist = vi.fn()
      await expect(prepareRoutedPayment(client, wallet as any, key, 1200, 'wallet', undefined, 'main', persist)).rejects.toThrow(/payment link/)
      expect(wallet.getPublicKey).not.toHaveBeenCalled()
      expect(wallet.createAction).not.toHaveBeenCalled()
      expect(wallet.signAction).not.toHaveBeenCalled()
      expect(persist).not.toHaveBeenCalled()
    }
  })
  it('deduplicates verified advertisements and saves the exact chosen route before handoff', async () => {
    const wallet = walletMock(), persist = vi.fn(), client = { ...lookup(remote, remote + '/'), sendMessage: vi.fn() }
    const payment = await prepareRoutedPayment(client, wallet as any, key, 1200, 'wallet', undefined, 'main', persist)
    expect(client.queryAdvertisements).toHaveBeenCalledWith(key)
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ host: remote }))
    await expect(deliverMessageBoxPayment(client, { ...payment, host: undefined })).rejects.toThrow()
    await deliverMessageBoxPayment(client, payment)
    expect(client.sendMessage).toHaveBeenCalledTimes(1)
    expect(client.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ recipient: key, messageBox: 'payment_inbox' }), remote)
  })
  it('uses an explicit recipient route without a mainnet lookup, including on test networks', async () => {
    const client = lookup(host)
    await expect(resolvePaymentHost(client, key, undefined, 'ttn')).rejects.toThrow()
    await expect(resolvePaymentHost(client, key, host, 'ttn')).rejects.toThrow()
    await expect(resolvePaymentHost(client, key, remote, 'ttn')).resolves.toBe(remote)
    expect(client.queryAdvertisements).not.toHaveBeenCalled()
    for (const bad of ['http://127.0.0.1', 'https://10.1.0.2', 'https://localhost', 'https://[::1]', 'https://inbox.lan', remote + '/?x=y']) {
      await expect(resolvePaymentHost(client, key, bad)).rejects.toThrow()
    }
    expect(() => parsePaymentTarget(link, 'ttn')).toThrow('Switch networks')
    expect(() => parsePaymentTarget(link + '&network=main', 'main')).toThrow('duplicate')
    expect(() => parsePaymentTarget(link + '?url=' + host, 'main')).toThrow('duplicate')
  })
  it('stops when the profile changes during a lookup', async () => {
    const wallet = walletMock()
    await expect(prepareRoutedPayment(lookup(remote), wallet as any, key, 1200, 'wallet', undefined, 'main', vi.fn(), () => false)).rejects.toThrow()
    expect(wallet.createAction).not.toHaveBeenCalled()
  })
  it('a legacy relay success can be recovered after reload with a receipt only, even after a lost reply', async () => {
    const wallet = walletMock()
    const original = await prepareMessageBoxPayment(wallet as any, key, 1200, 'wallet', undefined, vi.fn())
    const saved = JSON.parse(JSON.stringify({ ...original, delivered: true }))
    const client = { sendMessage: vi.fn().mockRejectedValueOnce(Error('lost reply')).mockResolvedValueOnce({}) }
    expect(relayed(saved)).toBe(true)
    expect(relayed({ ...saved, deliveredVia: 'direct' })).toBe(false)
    expect(relayed({ ...saved, via: 'direct', deliveredVia: 'messagebox' })).toBe(true)
    await expect(redeliverReceipt(client, saved, link, 'main', wallet)).rejects.toThrow('lost reply')
    await redeliverReceipt(client, saved, link, 'main', wallet)
    expect(client.sendMessage.mock.calls[1]).toEqual(client.sendMessage.mock.calls[0])
    expect(client.sendMessage).toHaveBeenCalledWith({ recipient: key, messageBox: 'payment_inbox', body: JSON.stringify({ ...original.token, ...original.token.customInstructions }) }, remote)
    expect(wallet.getPublicKey.mock.calls[0]).toEqual(wallet.getPublicKey.mock.calls[2])
    expect(wallet.createAction).toHaveBeenCalledTimes(1)
    expect(wallet.signAction).toHaveBeenCalledTimes(1)
  })
  it('rejects mismatched, direct, stale and corrupt records before sharing anything', async () => {
    const wallet = walletMock(), client = { sendMessage: vi.fn() }
    const saved = { ...await prepareMessageBoxPayment(wallet as any, key, 1200, 'wallet', host, vi.fn()), delivered: true }
    for (const bad of [peerPayLink(other, remote), peerPayLink(key, remote, 1199), peerPayLink(key), key, address, link.replace('main', 'ttn')]) {
      await expect(redeliverReceipt(client, saved, bad, 'main', wallet)).rejects.toThrow()
    }
    for (const fields of [{ via: 'direct' as const }, { delivered: false }, { txid: 'a'.repeat(64) }, { amount: 1 }, { token: { ...saved.token, transaction: [1, 2] } }, { token: { ...saved.token, outputIndex: 1 } }]) {
      await expect(redeliverReceipt(client, { ...saved, ...fields }, link, 'main', wallet)).rejects.toThrow()
    }
    await expect(redeliverReceipt(client, saved, link, 'main', wallet, 'wallet', () => false)).rejects.toThrow()
    wallet.getPublicKey.mockResolvedValueOnce({ publicKey: other })
    await expect(redeliverReceipt(client, saved, link, 'main', wallet)).rejects.toThrow()
    expect(client.sendMessage).not.toHaveBeenCalled()
    expect(wallet.createAction).toHaveBeenCalledTimes(1)
  })
})

describe('relay retry after the first send', () => {
  it('keeps old journal bodies byte-for-byte and emits one dual-format notice for new sends', async () => {
    const payment = await prepareMessageBoxPayment(walletMock() as any, key, 1200, 'wallet', host, vi.fn())
    const client = { sendMessage: vi.fn() }
    await deliverMessageBoxPayment(client, { ...payment, noticeFormat: undefined })
    await deliverMessageBoxPayment(client, payment)
    expect(client.sendMessage.mock.calls[0][0].body).toBe(JSON.stringify(payment.token))
    expect(JSON.parse(client.sendMessage.mock.calls[1][0].body)).toEqual({ ...payment.token, ...payment.token.customInstructions })
    expect(payment.token).not.toHaveProperty('derivationPrefix')
  })

  it('treats only the exact Message Box duplicate response as an existing handoff', async () => {
    const payment = await prepareMessageBoxPayment(walletMock() as any, key, 1200, 'wallet', host, vi.fn())
    const client = { sendMessage: vi.fn() }
    for (const reason of ['ERR_DUPLICATE_MESSAGE', 'Message Box send failed with HTTP 500 (ERR_DUPLICATE_MESSAGE).', 'connection lost']) {
      client.sendMessage.mockRejectedValueOnce(Error(reason))
      await expect(deliverMessageBoxPayment(client, payment)).rejects.toThrow(reason)
    }
    client.sendMessage.mockRejectedValueOnce(Error('Message Box send failed with HTTP 400 (ERR_DUPLICATE_MESSAGE).'))
    await expect(deliverMessageBoxPayment(client, payment)).resolves.toBeUndefined()
    for (const call of client.sendMessage.mock.calls) expect(call).toEqual(client.sendMessage.mock.calls[0])
  })

  it('accepts a corrected link after storage handoff even when the first relay never replied', async () => {
    const wallet = walletMock()
    const payment = await prepareMessageBoxPayment(wallet as any, key, 1200, 'wallet', host, vi.fn())
    const client = { sendMessage: vi.fn() }
    expect(canShareReceipt(payment)).toBe(false)
    const submitted = { ...payment, broadcastSubmitted: true }
    expect(canShareReceipt(submitted)).toBe(true)
    const alternate = 'https://inbox.example.org'
    await redeliverReceipt(client, submitted, peerPayLink(key, alternate), 'main', wallet)
    expect(client.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ recipient: key, body: JSON.stringify({ ...payment.token, ...payment.token.customInstructions }) }), alternate)
    expect(wallet.createAction).toHaveBeenCalledTimes(1)
    expect(wallet.signAction).toHaveBeenCalledTimes(1)
  })
})

describe('PeerPay transport policy', () => {
  it.each([['main', 'mainnet'], ['test', 'testnet'], ['ttn', 'teratestnet']] as const)(
    'uses only the selected directory on %s, including after changing servers', async (chain, preset) => {
      const lookup = vi.spyOn(HTTPSOverlayLookupFacilitator.prototype, 'lookup').mockResolvedValue({ type: 'output-list', outputs: [] })
      try {
        const manager = new PeerPayManager(() => chain)
        const wallet = walletMock()
        const trackers = { main: DEFAULT_SLAP_TRACKERS, test: DEFAULT_TESTNET_SLAP_TRACKERS, ttn: DEFAULT_TTN_SLAP_TRACKERS }
        for (const url of ['https://inbox.example.org', 'https://other.example.org']) {
          lookup.mockClear()
          if (manager.getSnapshot().peerPayClient) await manager.replaceClient(wallet, url, 'wallet')
          else await manager.createClient(wallet, url, 'wallet')
          const hosts = lookup.mock.calls.map(([host]) => host)
          expect(hosts.length).toBeGreaterThan(0)
          expect(new Set(hosts)).toEqual(new Set(trackers[chain]))
          expect(manager.getSnapshot().peerPayClient).toMatchObject({ networkPreset: preset })
        }
        expect(wallet.createAction).not.toHaveBeenCalled()
      } finally { lookup.mockRestore() }
    }
  )

  it('cannot start TTN registration through an inherited default or authorize a stale client', async () => {
    let active: 'ttn' | 'main' = 'ttn'
    const manager = new PeerPayManager(() => active)
    const wallet = walletMock()
    const lookups = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
    try {
      await manager.createClient(wallet, host, 'wallet')
      expect(lookups).not.toHaveBeenCalled()
      expect(manager.getSnapshot().peerPayClient).toBeNull()
      const explicit = 'https://ttn.example.org'
      await manager.replaceClient(wallet, explicit, 'wallet')
      const relay = manager.getSnapshot().peerPayClient!
      expect(await relay['chainReader']!()).toBe('ttn')
      active = 'main'
      await expect(relay['chainReader']!()).rejects.toThrow()
      await expect(manager.anointCurrentHost(explicit)).rejects.toThrow()
      expect(lookups).toHaveBeenCalledOnce()
      await manager.createClient(wallet, host, 'wallet')
      expect(manager.getSnapshot().peerPayClient).toMatchObject({ networkPreset: 'mainnet' })
      expect(wallet.createAction).not.toHaveBeenCalled()
    } finally { lookups.mockRestore() }
  })

  it('refuses HTTP payment on the real client through send, recovery, acknowledgment and host changes', async () => {
    const relay = 'https://receive.example.org'
    const ads = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
    const reply = (status: number) => new Response(JSON.stringify({ status: status === 200 ? 'success' : 'error' }), {
      status, headers: { 'x-bsv-auth-identity-key': new PrivateKey(3).toPublicKey().toString() }
    })
    const transport = vi.spyOn(AuthFetch.prototype, 'fetch').mockImplementation(async () => reply(402))
    const manager = new PeerPayManager()
    try {
      const wallet = {
        ...walletMock(),
        createHmac: async () => ({ hmac: Array(32).fill(1) }),
        encrypt: async () => ({ ciphertext: Array(64).fill(2) })
      }
      const payment = await prepareMessageBoxPayment(wallet as any, key, 1200, 'wallet', relay, vi.fn())
      const saved = { ...payment, delivered: true }
      const link = peerPayLink(key, relay, 1200, undefined, 'main')
      await manager.createClient(wallet, host, 'wallet')
      const client = manager.getSnapshot().peerPayClient!
      await expect(deliverMessageBoxPayment(client, payment)).rejects.toThrow('HTTP 402')
      await expect(redeliverReceipt(client, saved, link, 'main', wallet)).rejects.toThrow('HTTP 402')
      await expect(client.acknowledgeMessage({ host, messageIds: ['test'] })).rejects.toThrow()
      expect(transport).toHaveBeenCalledTimes(3)
      expect(transport.mock.calls.map(([url]) => url)).toEqual([
        relay + '/sendMessage', relay + '/sendMessage', host + '/acknowledgeMessage'
      ])

      await manager.replaceClient(wallet, relay, 'wallet')
      const replacement = manager.getSnapshot().peerPayClient!
      await replacement.authFetch.fetch(relay, { allowPayments: true, requireMutualAuth: false })
      transport.mockResolvedValueOnce(reply(200))
      await expect(redeliverReceipt(replacement, saved, link, 'main', wallet)).resolves.toBeUndefined()
      expect(transport).toHaveBeenCalledTimes(5)
      for (const [, options] of transport.mock.calls) {
        expect(options).toMatchObject({ allowPayments: false, requireMutualAuth: true })
      }
      expect(wallet.createAction).toHaveBeenCalledTimes(1)
      expect(wallet.signAction).toHaveBeenCalledTimes(1)
      // Other SDK consumers retain their own HTTP payment policy.
      const independent = new AuthFetch(wallet as any)
      await independent.fetch(relay, { allowPayments: true })
      expect(transport).toHaveBeenLastCalledWith(relay, { allowPayments: true })
    } finally {
      manager.reset()
      transport.mockRestore()
      ads.mockRestore()
    }
  })
})

it('reads flat receipts in both the authenticated list and the fresh indexed lookup, rejecting contradictory instructions', async () => {
  const flat = { amount: 1200, derivationPrefix: prefix, derivationSuffix: suffix, transaction: Utils.toBase64(atomicPayment().bytes) }
  const ads = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
  const transport = vi.spyOn(AuthFetch.prototype, 'fetch').mockImplementation(async (_url, options) => {
    const { messageId } = JSON.parse(options?.body as string)
    const rows = [
      { messageId: 'first', sender: key, body: JSON.stringify(flat) },
      { messageId: 'second', sender: key, body: { ...flat, customInstructions: { derivationPrefix: suffix, derivationSuffix: suffix } } }
    ]
    return Response.json({ status: 'success', messages: rows.filter(row => !messageId || row.messageId === messageId) },
      { headers: { 'x-bsv-auth-identity-key': new PrivateKey(3).toPublicKey().toString() } })
  })
  try {
    const manager = new PeerPayManager()
    await manager.createClient(walletMock() as any, host, 'wallet')
    const client = manager.getSnapshot().peerPayClient!
    const payments = await client.listIncomingPayments(host)
    expect(payments).toMatchObject([{ messageId: 'first', token: { transaction: atomicPayment().bytes } }])
    expect(await client.findIncomingPaymentsByMessageId('first')).toEqual(payments)
    expect(await client.findIncomingPaymentsByMessageId('second')).toEqual([])
    flat.amount++
    flat.transaction = Utils.toBase64(atomicPayment(flat.amount).bytes)
    await expect(client.acceptPayment(payments[0])).rejects.toThrow('Payment details changed')
    expect(transport.mock.calls.some(([url]) => String(url).includes('acknowledgeMessage'))).toBe(false)
  } finally {
    transport.mockRestore()
    ads.mockRestore()
  }
})

it('validates notices before showing a payment and binds any embedded sender to the envelope', () => {
  const payment = { amount: 25, transaction: 'AQID', derivationPrefix: 'AQ==', derivationSuffix: 'Ag==', sender: key }
  expect(paymentBody(JSON.stringify(payment), key)).toEqual({
    amount: 25, outputIndex: 0, transaction: [1, 2, 3],
    customInstructions: { derivationPrefix: 'AQ==', derivationSuffix: 'Ag==' }
  })
  for (const invalid of [
    { sender: 'different sender' }, { amount: 0 }, { amount: 0.5 }, { outputIndex: -1 },
    { derivationSuffix: '!' }, { transaction: 'AQJ=' }, { transaction: [256] }
  ]) expect(() => paymentBody({ ...payment, ...invalid }, key)).toThrow()

  // One byte above the local 4 MiB limit has the same base64 length as an allowed payment.
  const oversized = 'A'.repeat(5592407) + '='
  expect(() => paymentBody({ ...payment, transaction: oversized }, key)).toThrow('Invalid payment data.')
})

describe('PeerPay receiving service registration with the published client', () => {
  it.each(['wallet', 'overlay'] as const)('does not fund a second registration after a lost %s response, even after restart', async lost => {
    const { PushDrop, TopicBroadcaster } = await import('@bsv/sdk')
    const { tx, bytes } = atomicPayment(1)
    const txid = tx.id('hex')
    const local: { outpoint: string; spendable: boolean; satoshis: number }[] = []
    const wallet = {
      ...walletMock(),
      listOutputs: vi.fn(async () => ({ totalOutputs: local.length, outputs: local })),
      createAction: vi.fn(async () => {
        if (!local.length) local.push({ outpoint: txid + '.0', spendable: true, satoshis: 1 })
        if (lost === 'wallet') throw Error('Lost wallet reply')
        return { tx: bytes }
      })
    }
    const ads = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
    const lock = vi.spyOn(PushDrop.prototype, 'lock').mockResolvedValue(tx.outputs[0].lockingScript)
    const broadcast = vi.spyOn(TopicBroadcaster.prototype, 'broadcast').mockRejectedValue(Error('Lost overlay reply'))
    try {
      const first = new PeerPayManager()
      await first.createClient(wallet, host, 'wallet')
      await expect(first.anointCurrentHost(host)).rejects.toThrow(/couldn’t verify/)
      await expect(first.anointCurrentHost(host)).rejects.toThrow(/couldn’t verify/)
      expect(first.getSnapshot().registrationPending).toBe(true)
      first.reset()
      const restarted = new PeerPayManager()
      await restarted.createClient(wallet, host, 'wallet')
      await expect(restarted.anointCurrentHost(host)).rejects.toThrow(/couldn’t verify/)
      expect(wallet.createAction).toHaveBeenCalledTimes(1)
      expect(broadcast).toHaveBeenCalledTimes(lost === 'overlay' ? 1 : 0)
      expect(restarted.getSnapshot()).toMatchObject({ isHostAnointed: false, registrationPending: true })
      ads.mockResolvedValue([{ host, txid, outputIndex: 0 }] as any)
      await restarted.anointCurrentHost(host)
      expect(restarted.getSnapshot()).toMatchObject({ isHostAnointed: true, registrationPending: false })
      expect(wallet.createAction).toHaveBeenCalledTimes(1)
    } finally {
      broadcast.mockRestore()
      lock.mockRestore()
      ads.mockRestore()
    }
  })

  it('checks local outputs once more when a delayed registration appears during the lookup', async () => {
    const { PushDrop } = await import('@bsv/sdk')
    const { tx } = atomicPayment(1)
    const local = { outpoint: tx.id('hex') + '.0', spendable: true, satoshis: 1 }
    const wallet = {
      ...walletMock(),
      listOutputs: vi.fn(async () => ({ totalOutputs: 1, outputs: [local] }))
        .mockResolvedValueOnce({ totalOutputs: 0, outputs: [] }) // initial status
        .mockResolvedValueOnce({ totalOutputs: 0, outputs: [] }) // client lookup
    }
    const ads = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
    const lock = vi.spyOn(PushDrop.prototype, 'lock').mockResolvedValue(tx.outputs[0].lockingScript)
    try {
      const manager = new PeerPayManager()
      await manager.createClient(wallet, host, 'wallet')
      await expect(manager.anointCurrentHost(host)).rejects.toThrow(/couldn’t verify/)
      expect(wallet.createAction).not.toHaveBeenCalled()
      expect(manager.getSnapshot().registrationPending).toBe(true)
    } finally {
      lock.mockRestore()
      ads.mockRestore()
    }
  })
})

it('upgrades a sole legacy original on both reads and rejects mixed or truncated plain envelopes', async () => {
  const { tx, bytes } = atomicPayment()
  const body = { amount: 1200, derivationPrefix: prefix, derivationSuffix: suffix, transaction: tx.toBEEF() }
  expect(paymentBody(body, key).transaction).toEqual(bytes)
  const graph = Beef.fromBinaryStrict(body.transaction)
  graph.mergeTransaction(atomicPayment(1201).tx)
  for (const transaction of [graph.toBinary(), body.transaction.slice(0, -1), [...body.transaction, 0]]) {
    expect(() => paymentBody({ ...body, transaction }, key)).toThrow()
  }
})

it('leaves a legacy payment with a missing parent unconverted', () => {
  const { tx } = atomicPayment()
  tx.addInput({ sourceTXID: '12'.repeat(32), sourceOutputIndex: 0, unlockingScript: UnlockingScript.fromHex('51') })
  const body = { amount: 1200, derivationPrefix: prefix, derivationSuffix: suffix, transaction: tx.toBEEF(true) }
  expect(() => paymentBody(body, key)).toThrow()
})

it('does not clear a new original inserted between credit and acknowledgement, or a conflicting sibling', async () => {
  const notice = (amount: number) => ({ messageId: 'reused', sender: key,
    body: { amount, derivationPrefix: prefix, derivationSuffix: suffix, transaction: atomicPayment(amount).bytes } })
  let rows: any[] = [notice(1200)]
  const ads = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
  const transport = vi.spyOn(AuthFetch.prototype, 'fetch').mockImplementation(async () => Response.json({
    status: 'success', messages: rows
  }, { headers: { 'x-bsv-auth-identity-key': new PrivateKey(3).toPublicKey().toString() } }))
  try {
    const manager = new PeerPayManager()
    await manager.createClient(walletMock() as any, host, 'wallet')
    const client = manager.getSnapshot().peerPayClient!
    const [first] = await client.listIncomingPayments(host)
    const settle = vi.spyOn(client as any, 'internalizePayment').mockImplementation(async (payment: any) => {
      rows = [notice(1201)]
      return { payment, paymentResult: { accepted: true } }
    })
    await client.acceptPayment(first)
    const acks = () => transport.mock.calls.filter(([url]) => String(url).includes('acknowledgeMessage'))
    expect(acks()).toHaveLength(0)
    const [second] = await client.listIncomingPayments(host)
    rows.push({ ...rows[0], body: {} })
    await expect(client.acceptPayment(second)).rejects.toThrow()
    expect(settle).toHaveBeenCalledOnce()
    rows.pop()
    await client.acceptPayment(second)
    expect(settle).toHaveBeenCalledTimes(2)
    expect(acks()).toHaveLength(1)
  } finally {
    transport.mockRestore()
    ads.mockRestore()
  }
})

it.each([true, false])('cleans up only after durable legacy credit (confirmed=%s)', async credited => {
  const row = { messageId: 'legacy', sender: key, body: {
    amount: 1200, derivationPrefix: prefix, derivationSuffix: suffix, transaction: atomicPayment().tx.toBEEF()
  } }
  const ads = vi.spyOn(PeerPayClient.prototype, 'queryAdvertisements').mockResolvedValue([])
  const order: string[] = []
  const transport = vi.spyOn(AuthFetch.prototype, 'fetch').mockImplementation(async url => {
    if (String(url).endsWith('/acknowledgeMessage')) order.push('ack')
    return Response.json({ status: 'success', messages: [row] },
      { headers: { 'x-bsv-auth-identity-key': new PrivateKey(3).toPublicKey().toString() } })
  })
  try {
    const manager = new PeerPayManager()
    await manager.createClient(walletMock() as any, host + '/', 'wallet')
    const client = manager.getSnapshot().peerPayClient!
    const [original] = await client.listIncomingPayments(host)
    expect(original.token.transaction).toEqual(atomicPayment().bytes)
    await expect(client.findIncomingPaymentsByMessageId(row.messageId, 'https://receive.example.org')).rejects.toThrow('inbox changed')
    vi.spyOn(client as any, 'internalizePayment').mockImplementation(async (payment: any) => {
      order.push('import')
      expect(payment.token.transaction).toEqual(atomicPayment().bytes)
      return { payment, paymentResult: { accepted: true } }
    })
    const accepting = acceptVerifiedPayment(client, original, async () => { order.push('check'); return credited })
    if (credited) await expect(accepting).resolves.toMatchObject({ paymentResult: { accepted: true } })
    else await expect(accepting).rejects.toThrow('not confirmed')
    expect(order).toEqual(credited ? ['import', 'check', 'ack'] : ['import', 'check'])
    expect(transport.mock.calls.every(([url]) => String(url).startsWith(host + '/'))).toBe(true)
  } finally {
    transport.mockRestore()
    ads.mockRestore()
  }
})
