/**
 * Wallet copy end to end in memory: QR link, real handshake (secp256k1 + WebCrypto AES-GCM),
 * matching code, the sender and receiver state machines, large messages in parts, and the ways a
 * copy must stop (declined, rejected, wrong QR, expired code).
 */
import { describe, expect, it } from 'vitest'
import { secp256k1Suite, webCryptoAead } from '../src/lib/services/walletCopy/suite'
import {
  acceptAsResponder, connectAsInitiator, encodeFileInvite, encodeInvite, FrameReader, frame, isLocalAddress, makeInvite,
  parseInvite, type FramePipe, type ProfileOffer,
} from '../src/lib/services/walletCopy/protocol'
import { CopyError, runReceiver, runSender, type SenderDeps } from '../src/lib/services/walletCopy/session'

const suite = secp256k1Suite(webCryptoAead)

/** two connected pipes, like a TCP connection */
function pipePair (): [FramePipe, FramePipe] {
  const make = (inbox: Uint8Array[], waiters: Array<(f: Uint8Array) => void>, peer: { inbox: Uint8Array[], waiters: Array<(f: Uint8Array) => void> }, closed: { v: boolean }): FramePipe => ({
    async send (f) { const w = peer.waiters.shift(); if (w) w(f); else peer.inbox.push(f) },
    next: async () => { if (closed.v) throw new Error('closed'); const f = inbox.shift(); return f ?? await new Promise(resolve => waiters.push(resolve)) },
    close () { closed.v = true },
  })
  const a = { inbox: [] as Uint8Array[], waiters: [] as Array<(f: Uint8Array) => void> }
  const b = { inbox: [] as Uint8Array[], waiters: [] as Array<(f: Uint8Array) => void> }
  return [make(a.inbox, a.waiters, b, { v: false }), make(b.inbox, b.waiters, a, { v: false })]
}

const PROFILES: ProfileOffer[] = [
  { index: 0, name: 'main', identityKey: '02'.padEnd(66, 'a'), settings: { storageIdentityKey: 'desk-0', chain: 'main' } },
  { index: 2, name: 'savings', identityKey: '03'.padEnd(66, 'b'), settings: { storageIdentityKey: 'desk-2', chain: 'main' } },
]
const MNEMONIC = 'abandon '.repeat(23) + 'art'

function senderDeps (over: Partial<SenderDeps> = {}): SenderDeps & { codes: string[] } {
  const codes: string[] = []
  return {
    codes,
    approve: async code => { codes.push(code); return true },
    offer: async () => ({ identityKey: PROFILES[0].identityKey, chain: 'main', profiles: PROFILES, includes: ['records', 'settings'] }),
    mnemonic: async () => MNEMONIC,
    // three chunks per profile; the last one is big enough to need parts
    syncChunk: async (profile, args: any) => ({ profile: profile.index, page: args.page, rows: args.page === 2 ? 'x'.repeat(200_000) : [] }),
    localBundle: async () => ({ v: 1, notes: { tx1: 'lunch' } }),
    ...over,
  }
}

async function copy (deps = senderDeps(), receiverOver: { confirm?: boolean } = {}) {
  const { invite, staticKeyPair } = makeInvite(suite, 'pull', 'MacBook Pro')
  const parsed = parseInvite(encodeInvite(invite))
  if (parsed.kind !== 'live') throw new Error('parse')
  const [desk, phone] = pipePair()
  const shown: string[] = []
  const synced: Array<{ index: number, pages: unknown[] }> = []
  let created = ''
  let local: unknown = null
  const sender = (async () => runSender(await acceptAsResponder(suite, desk, invite, staticKeyPair, { name: 'MacBook Pro', platform: 'macos' }), deps))()
  const receiver = (async () => runReceiver(await connectAsInitiator(suite, phone, parsed.invite, { name: 'iPhone', platform: 'ios' }), {
    showCode: code => shown.push(code),
    confirmWallet: async offer => { expect(offer.profiles.map(p => p.index)).toEqual([0, 2]); return receiverOver.confirm ?? true },
    createWallet: async m => { created = m },
    syncProfile: async (profile, reader) => {
      expect(await reader.makeAvailable()).toEqual(profile.settings)
      const pages: unknown[] = []
      for (let page = 0; page < 3; page++) pages.push(await reader.getSyncChunk({ page }))
      synced.push({ index: profile.index, pages })
      return { inserts: 3, updates: 0 }
    },
    applyLocal: async bundle => { local = bundle },
  }))()
  // the tests await these later; mark them handled so an early rejection isn't reported as unhandled
  sender.catch(() => {}); receiver.catch(() => {})
  return { sender, receiver, shown, deps, synced, get created () { return created }, get local () { return local } }
}

describe('wallet copy: QR link', () => {
  it('round-trips, and refuses anything else', () => {
    const { invite } = makeInvite(suite, 'pull', 'MacBook\u0000 Pro of a very very long name indeed')
    const parsed = parseInvite(encodeInvite(invite))
    expect(parsed.kind).toBe('live')
    if (parsed.kind === 'live') {
      expect(parsed.invite.instance).toBe(invite.instance)
      expect(parsed.invite.deviceName.length).toBeLessThanOrEqual(32)
      expect(parsed.invite.deviceName).not.toContain('\u0000')
    }
    expect(parseInvite('peerpay:02abc')).toEqual({ kind: 'error', reason: 'not-copy' })
    expect(parseInvite(encodeInvite(invite).replace('v=1', 'v=2'))).toEqual({ kind: 'error', reason: 'version' })
    expect(parseInvite(encodeInvite(invite), Date.now() + 61_000)).toEqual({ kind: 'error', reason: 'expired' })
    expect(parseInvite(encodeInvite({ ...invite, psk: new Uint8Array(16) }))).toEqual({ kind: 'error', reason: 'invalid' })
  })

  it('file mode carries the key, the phrase and the profiles', () => {
    const code = encodeFileInvite({ v: 1, fileKey: new Uint8Array(32).fill(7), mnemonic: MNEMONIC, profiles: [0, 2], expiresAt: Math.floor(Date.now() / 1000) + 60, deviceName: 'Mac' })
    const parsed = parseInvite(code)
    expect(parsed.kind).toBe('file')
    if (parsed.kind === 'file') { expect(parsed.invite.mnemonic).toBe(MNEMONIC); expect(parsed.invite.profiles).toEqual([0, 2]) }
  })

  it('only local addresses', () => {
    for (const a of ['10.0.0.5', '172.16.1.1', '172.31.255.1', '192.168.1.20', '169.254.3.4', 'fe80::1%en0', 'fd12:3456::1', '::ffff:192.168.0.2']) expect(isLocalAddress(a)).toBe(true)
    for (const a of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '127.0.0.1', '2001:db8::1', '::1', 'example.com', '192.168.1.300']) expect(isLocalAddress(a)).toBe(false)
  })

  it('frames survive any TCP chunking', () => {
    const bodies = [new Uint8Array(5).fill(1), new Uint8Array(65535).fill(2), new Uint8Array(1).fill(3)]
    const stream = new Uint8Array(bodies.reduce((n, b) => n + 4 + b.length, 0))
    let at = 0
    for (const b of bodies) { const f = frame(b); stream.set(f, at); at += f.length }
    const reader = new FrameReader()
    const out: Uint8Array[] = []
    for (let i = 0; i < stream.length; i += 7777) out.push(...reader.push(stream.subarray(i, i + 7777)))
    expect(out.map(f => f.length)).toEqual([5, 65535, 1])
    expect(() => new FrameReader().push(Uint8Array.of(0, 1, 0, 0))).toThrow()
  })
})

describe('wallet copy: a whole copy', () => {
  it('copies the phrase, every profile\'s records (large chunks in parts) and the settings; both see the same code', async () => {
    const run = await copy()
    const [sent, received] = await Promise.all([run.sender, run.receiver])
    expect(run.shown).toHaveLength(1)
    expect(run.shown[0]).toMatch(/^\d{4}$/)
    expect(run.deps.codes).toEqual(run.shown)
    expect(run.created).toBe(MNEMONIC)
    expect(run.synced.map(s => s.index)).toEqual([0, 2])
    expect((run.synced[1].pages[2] as any).rows).toHaveLength(200_000)
    expect(run.local).toEqual({ v: 1, notes: { tx1: 'lunch' } })
    expect(sent.profiles).toEqual(received.profiles)
  })

  it('stops when the desktop declines, and never sends the phrase', async () => {
    const mnemonic = async () => { throw new Error('read') }
    const run = await copy(senderDeps({ approve: async () => false, mnemonic }))
    await expect(run.sender).rejects.toMatchObject({ code: 'declined' })
    await expect(run.receiver).rejects.toMatchObject({ code: 'declined' })
    expect(run.created).toBe('')
  })

  it('stops when the phone says it isn\'t their wallet, before the phrase is read', async () => {
    let read = false
    const run = await copy(senderDeps({ mnemonic: async () => { read = true; return MNEMONIC } }), { confirm: false })
    await expect(run.sender).rejects.toBeInstanceOf(CopyError)
    await expect(run.receiver).rejects.toMatchObject({ code: 'rejected' })
    expect(read).toBe(false)
  })

  it('a phone with the wrong QR gets nothing', async () => {
    const { invite, staticKeyPair } = makeInvite(suite, 'pull', 'Mac')
    const { invite: other } = makeInvite(suite, 'pull', 'Mac')
    const [desk, phone] = pipePair()
    const responder = acceptAsResponder(suite, desk, invite, staticKeyPair, { name: 'Mac', platform: 'macos' })
    void connectAsInitiator(suite, phone, { ...invite, psk: other.psk }, { name: 'x', platform: 'ios' }).catch(() => {})
    await expect(responder).rejects.toThrow()
  })
})

import { decodeMessage, encodeMessage } from '../src/lib/services/walletCopy/protocol'

describe('wallet copy: the wire format of binary fields', () => {
  it('carries byte lists as base64 and brings them back as the same numbers, in under half the room', () => {
    const rawTx = Array.from({ length: 600 }, (_, i) => (i * 37) % 256)
    const message = { t: 'chunk', profile: 0, chunk: { transactions: [{ txid: 'ab', rawTx, satoshis: 1000, small: [1, 2, 3] }], bytes: Uint8Array.from([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 6]) } }
    const compact = encodeMessage(message)
    const plain = new TextEncoder().encode(JSON.stringify({ ...message, chunk: { ...message.chunk, bytes: Array.from(message.chunk.bytes) } }))
    expect(compact.length).toBeLessThan(plain.length / 2)
    const back = decodeMessage<any>(compact)
    expect(back.chunk.transactions[0].rawTx).toEqual(rawTx)
    expect(back.chunk.transactions[0].small).toEqual([1, 2, 3]) // short lists stay as they are
    expect(back.chunk.bytes).toEqual(Array.from(message.chunk.bytes))
    expect(back.chunk.transactions[0].satoshis).toBe(1000)
  })
})

describe('wallet copy: Messages come along', () => {
  async function run (offerMessages: boolean, linkFails = false) {
    const { invite, staticKeyPair } = makeInvite(suite, 'pull', 'MacBook Pro')
    const parsed = parseInvite(encodeInvite(invite))
    if (parsed.kind !== 'live') throw new Error('parse')
    const [desk, phone] = pipePair()
    const handled: unknown[] = []
    let closed = 0
    const deps = senderDeps({
      offer: async () => ({ identityKey: PROFILES[0].identityKey, chain: 'main', profiles: PROFILES, includes: ['records'], ...(offerMessages ? { messages: { w: PROFILES[0].identityKey, chats: 2 } } : {}) }),
      linkMessages: () => ({ handle: async request => { handled.push(request); return { k: 'echo', request } }, close: () => { closed++ } }),
    })
    const replies: unknown[] = []
    let local: unknown = null
    const sender = (async () => runSender(await acceptAsResponder(suite, desk, invite, staticKeyPair, { name: 'MacBook Pro', platform: 'macos' }), deps))()
    const receiver = (async () => runReceiver(await connectAsInitiator(suite, phone, parsed.invite, { name: 'iPhone', platform: 'ios' }), {
      showCode: () => {},
      confirmWallet: async () => true,
      createWallet: async () => {},
      syncProfile: async () => ({ inserts: 0, updates: 0 }),
      applyLocal: async bundle => { local = bundle },
      joinMessages: async (offer, talk) => {
        expect(offer.messages).toEqual({ w: PROFILES[0].identityKey, chats: 2 })
        for (let i = 0; i < 3; i++) replies.push(await talk({ k: 'pump', i }))
        if (linkFails) throw new Error('chats failed')
      },
    }))()
    const [sent, got] = await Promise.all([sender, receiver])
    return { sent, got, handled, replies, closed, local }
  }

  it('the receiver joins over the same link after the records, and the copy finishes as before', async () => {
    const { got, handled, replies, closed, local } = await run(true)
    expect(handled).toEqual([{ k: 'pump', i: 0 }, { k: 'pump', i: 1 }, { k: 'pump', i: 2 }])
    expect(replies).toEqual(handled.map(request => ({ k: 'echo', request })))
    expect(closed).toBe(1)
    expect(local).toEqual({ v: 1, notes: { tx1: 'lunch' } })
    expect(got.profiles.length).toBe(2)
  })

  it('without Messages in the offer nothing is asked; a failed join does not fail the copy', async () => {
    const none = await run(false)
    expect(none.handled).toEqual([])
    const failed = await run(true, true)
    expect(failed.got.profiles.length).toBe(2)
  })
})
