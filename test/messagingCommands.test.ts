/**
 * Chat commands (BRC-218): the grammar, amounts, what runs here and what's reported as not
 * available, and payment requests between two people with real MLS.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { MAX_SATS, parseCommand, readAmount, readInput, satsOf, suggestVerbs, verbInfo } from '../src/lib/services/messaging/commands'

const A = '02' + 'a'.repeat(64)
const resolve = (t: string) => (t === '@Alice' || t === 'Alice' ? A : /^0[23][0-9a-f]{64}$/.test(t) ? t : undefined)

describe('grammar', () => {
  test('chat, commands and the // escape', () => {
    expect(readInput('hello')).toEqual({ kind: 'chat', text: 'hello' })
    expect(readInput('//shrug')).toEqual({ kind: 'chat', text: '/shrug' })
    expect(readInput('/PAY @Alice 5 sats')).toEqual({ kind: 'command', verb: 'pay', rest: '@Alice 5 sats' })
    expect(readInput('/ not a command')).toEqual({ kind: 'chat', text: '/ not a command' })
    expect(readInput('/path/to/file')).toEqual({ kind: 'chat', text: '/path/to/file' })
  })
  test('amounts: sats, dollars, ISO prefix; more than two decimals refused', () => {
    expect(readAmount(['21545', 'sats'])).toEqual({ amount: { sats: 21545 }, used: 2 })
    expect(readAmount(['$2.18'])).toEqual({ amount: { fiat: { currency: 'USD', value: 2.18 } }, used: 1 })
    expect(readAmount(['AUD', '5'])).toEqual({ amount: { fiat: { currency: 'AUD', value: 5 } }, used: 2 })
    expect(readAmount(['CHF', '$5.50'])).toEqual({ amount: { fiat: { currency: 'CHF', value: 5.5 } }, used: 2 })
    expect(readAmount(['$2.185'])).toEqual({ error: 'decimals' })
    expect(readAmount(['5'])).toBeUndefined()
    expect(satsOf({ fiat: { currency: 'USD', value: 2 } }, c => (c === 'USD' ? 2000 : undefined))).toBe(4000)
    expect(satsOf({ fiat: { currency: 'XYZ', value: 2 } }, () => undefined)).toBeUndefined()
  })
  // Was: a huge figure at a high rate came back as a number past 21 million BSV, or past what
  // arithmetic keeps exact; and "/tip 0 sats" or "/tip $0" was taken as a tip.
  test('an amount is a whole number of satoshis from 1 to 21 million BSV; a tip of nothing is refused', () => {
    expect(satsOf({ sats: MAX_SATS })).toBe(MAX_SATS)
    expect(satsOf({ sats: MAX_SATS + 1 })).toBeUndefined()
    expect(satsOf({ sats: 0 })).toBeUndefined()
    expect(satsOf({ fiat: { currency: 'USD', value: 999_999_999_999.99 } }, () => 5000)).toBeUndefined()
    expect(satsOf({ fiat: { currency: 'USD', value: 1e12 } }, () => 1e10)).toBeUndefined()
    expect(satsOf({ fiat: { currency: 'USD', value: 0.01 } }, () => 10)).toBe(1)
    expect(parseCommand({ verb: 'tip', rest: '0 sats' }, resolve, { id: 'm1' })).toEqual({ error: 'amount' })
    expect(parseCommand({ verb: 'tip', rest: '$0' }, resolve, { id: 'm1' })).toEqual({ error: 'amount' })
    expect(parseCommand({ verb: 'tip', rest: 'AUD 0.00' }, resolve, { id: 'm1' })).toEqual({ error: 'amount' })
    expect(parseCommand({ verb: 'tip', rest: '$0.50' }, resolve, { id: 'm1' })).toEqual({ verb: 'tip', amount: { fiat: { currency: 'USD', value: 0.5 } } })
  })
  test('the verbs that run, and the ones reported as not available', () => {
    expect(parseCommand({ verb: 'pay', rest: '@Alice 1000 sats for lunch' }, resolve)).toEqual({ verb: 'pay', to: { person: A, typed: '@Alice' }, amount: { sats: 1000 }, memo: 'for lunch' })
    expect(parseCommand({ verb: 'request', rest: 'Alice $5' }, resolve)).toMatchObject({ verb: 'request', amount: { fiat: { currency: 'USD', value: 5 } } })
    expect(parseCommand({ verb: 'pay', rest: '@Bob 5 sats' }, resolve)).toEqual({ error: 'recipient', typed: '@Bob' })
    expect(parseCommand({ verb: 'pay', rest: '@Alice lots' }, resolve)).toEqual({ error: 'amount' })
    expect(parseCommand({ verb: 'tip', rest: '' }, resolve)).toEqual({ error: 'bind' })
    expect(parseCommand({ verb: 'tip', rest: '100 sats' }, resolve, { id: 'm1' })).toEqual({ verb: 'tip', amount: { sats: 100 } })
    expect(parseCommand({ verb: 'cancel', rest: '' }, resolve)).toEqual({ error: 'bind' })
    expect(parseCommand({ verb: 'help', rest: '/pay' }, resolve)).toEqual({ verb: 'help', topic: 'pay' })
    expect(parseCommand({ verb: 'trolltoll', rest: '300 sats' }, resolve)).toEqual({ error: 'unsupported', verb: 'trolltoll', status: 'declined' })
    expect(parseCommand({ verb: 'poll', rest: '' }, resolve)).toEqual({ error: 'unsupported', verb: 'poll', status: 'reserved' })
    expect(parseCommand({ verb: 'shrug', rest: '' }, resolve)).toEqual({ error: 'unsupported', verb: 'shrug', status: 'unknown' })
    expect(suggestVerbs('/p')[0].verb).toBe('pay')
    expect(suggestVerbs('').slice(0, 7).every(v => v.status === 'run')).toBe(true)
    expect(verbInfo('/HELP')?.section).toBe('5.16')
  })
})

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
class FakeServer {
  boxes = new Map<string, Array<{ messageId: string; sender: string; created_at: string; body: string }>>()
  seq = 0
  clientFor (identity: string) {
    return {
      sendMessage: async ({ recipient, messageBox, body }: { recipient: string; messageBox: string; body: string }) => {
        const key = `${recipient}|${messageBox}`
        const list = this.boxes.get(key) ?? []
        list.push({ messageId: `m${++this.seq}`, sender: identity, created_at: new Date(Date.now() + this.seq).toISOString(), body })
        this.boxes.set(key, list)
        return {}
      },
      listMessages: async ({ messageBox }: { messageBox: string }) => [...(this.boxes.get(`${identity}|${messageBox}`) ?? [])],
      acknowledgeMessage: async ({ messageIds }: { messageIds: string[] }) => {
        for (const [key, list] of this.boxes) if (key.startsWith(`${identity}|`)) this.boxes.set(key, list.filter(m => !messageIds.includes(m.messageId)))
        return {}
      },
    }
  }
}
const opened: Messenger[] = []
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })
/** Transactions each wallet "received", for verifyPayment. */
const received = new Map<string, Set<string>>()
async function device (server: FakeServer, root: PrivateKey, contacts: string[] = []) {
  const w = root.toPublicKey().toString()
  const mine = received.get(w) ?? new Set<string>()
  received.set(w, mine)
  const m = await Messenger.open({ wallet: new ProtoWallet(root) as any, messageBox: server.clientFor(w), kv: new MemoryKv(), random, deviceLabel: 'Mac', isContact: p => contacts.includes(p), verifyPayment: async ({ txid }) => mine.has(txid) })
  opened.push(m)
  return { m, w }
}
async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) { for (const m of ms) await m.refresh(); await new Promise(r => setTimeout(r, 40)) }
}

describe('payment requests', () => {
  test('a request is paid by the person asked; cancelled only by who asked; never by a stranger\'s card', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey)
    const bob = await device(server, PrivateKey.fromRandom(), [aliceKey.toPublicKey().toString()])
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)

    const id = await alice.m.sendRequest(chat, { sats: 1000, to: bob.w, memo: 'lunch' }, '/request @Bob 1000 sats lunch')
    await settle(alice.m, bob.m)
    const seen = bob.m.messagesOf(chat).find(m => m.id === id)!
    expect(seen).toMatchObject({ kind: 'request', request: { sats: 1000, to: bob.w, memo: 'lunch' } })

    // Bob can't cancel Alice's request; a smaller payment doesn't settle it; a card whose payment
    // Alice's wallet never got doesn't either (it's only Bob's word); a received, full one does.
    await expect(bob.m.cancelRequest(chat, id!)).rejects.toThrow(/you sent/)
    const tx = (n: number) => String(n).repeat(64).slice(0, 64)
    received.get(alice.w)!.add(tx(1))
    await bob.m.sendPayment(chat, { sats: 500, to: alice.w, for: id, txid: tx(1) }, 'Paid 500 sats')
    await settle(alice.m, bob.m)
    expect(alice.m.messagesOf(chat).find(m => m.id === id)?.request?.paid).toBeUndefined()
    await bob.m.sendPayment(chat, { sats: 1000, to: alice.w, for: id, verb: 'pay', txid: tx(2) }, '/pay @Alice 1000 sats')
    await settle(alice.m, bob.m)
    const fake = alice.m.messagesOf(chat).find(m => m.payment?.txid === tx(2))
    expect(fake?.payment?.verified).toBeFalsy()
    expect(alice.m.messagesOf(chat).find(m => m.id === id)?.request?.paid).toBeUndefined()
    received.get(alice.w)!.add(tx(3))
    await bob.m.sendPayment(chat, { sats: 1000, to: alice.w, for: id, verb: 'pay', txid: tx(3) }, '/pay @Alice 1000 sats')
    await settle(alice.m, bob.m)
    expect(alice.m.messagesOf(chat).find(m => m.id === id)?.request?.paid).toBeTruthy()
    expect(bob.m.messagesOf(chat).find(m => m.id === id)?.request?.paid).toBeTruthy()
    await expect(alice.m.cancelRequest(chat, id!)).rejects.toThrow(/paid/)
    expect(alice.m.openRequests().map(r => r.id)).not.toContain(id)

    // A second request, withdrawn by Alice.
    const id2 = await alice.m.sendRequest(chat, { sats: 50, to: bob.w }, '/request @Bob 50 sats')
    await settle(alice.m, bob.m)
    expect(alice.m.openRequests().map(r => [r.id, r.sats])).toEqual([[id2, 50]])
    await alice.m.cancelRequest(chat, id2!)
    await settle(alice.m, bob.m)
    expect(bob.m.messagesOf(chat).find(m => m.id === id2)?.request?.cancelled).toBeTruthy()
    expect(alice.m.openRequests()).toEqual([])
  }, 120_000)

  test('someone else\'s card previews as what it is; memos and reactions carry no hidden or made-up text; a removed request is no longer open', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey)
    const bob = await device(server, PrivateKey.fromRandom(), [aliceKey.toPublicKey().toString()])
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    // Payments audit: a 1-sat card whose text claims millions.
    await bob.m.sendPayment(chat, { sats: 1, to: alice.w, verb: 'pay' }, 'Paid you 5,000,000 sats ✓ confirmed')
    // Mobile audit: a memo with a character that reverses the text after it.
    const asked = await bob.m.sendRequest(chat, { sats: 20, to: alice.w, memo: 'lu\u202ench' }, '/request @Alice 20 sats lunch')
    await settle(alice.m, bob.m)
    const card = alice.m.messagesOf(chat).find(m => m.kind === 'payment')!
    expect(card.body).toMatch(/^\/pay @\S.* 1 sat$/)
    expect(alice.m.messagesOf(chat).find(m => m.id === asked)?.request?.memo).toBe('lunch')
    // Reactions are emoji: words ("✅ paid") and invisible characters are dropped, an emoji stays.
    for (const content of ['✅ paid', 'ok', '\u200b✅', '👍']) await (bob.m as any).sendContent(chat, { v: 1, type: 'reaction', body: '', reaction: { reference: card.id, content, action: 'added' } })
    await settle(alice.m, bob.m)
    expect(Object.keys(alice.m.messagesOf(chat).find(m => m.id === card.id)?.reactions ?? {})).toEqual(['👍'])
    // Payments audit: deleting one's own request takes it off the open list.
    const mine = await alice.m.sendRequest(chat, { sats: 30, to: bob.w }, '/request @Bob 30 sats')
    expect(alice.m.openRequests().map(r => r.id)).toContain(mine)
    await alice.m.remove(chat, mine!)
    await settle(alice.m, bob.m)
    expect(alice.m.openRequests().map(r => r.id)).not.toContain(mine)
  }, 120_000)
})

describe('question cards', () => {
  test('a question card arrives with its buttons; only its sender can say how it was decided', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey)
    const bob = await device(server, PrivateKey.fromRandom(), [aliceKey.toPublicKey().toString()])
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)

    const expires = new Date(Date.now() + 3_600_000).toISOString()
    const body = 'helper wants to pay Carol 5,000 sats.\nReact ✅ to send it or ❌ to cancel.\nRef k3f9qz'
    const id = await alice.m.send(chat, body, { ask: { kind: 'payment', choices: ['once', 'deny'], expires, lines: 1, ref: 'k3f9qz' } })
    await settle(alice.m, bob.m)
    const seen = bob.m.messagesOf(chat).find(m => m.id === id)!
    // Still a text message (older apps show it and its instructions), with the card on top.
    expect(seen).toMatchObject({ kind: 'text', body, ask: { kind: 'payment', choices: ['once', 'deny'], expires, lines: 1, ref: 'k3f9qz' } })
    expect(seen.ask?.answered).toBeUndefined()

    // Bob can't decide Alice's question, by method or by a forged update.
    await expect(bob.m.answerAsk(chat, id!, 'approved', 'once')).rejects.toThrow(/you asked/)
    await (bob.m as any).sendHidden(chat, { v: 1, type: 'bsv.answered', body: '', extra: { message: id, state: 'approved', choice: 'once' } })
    await settle(alice.m, bob.m)
    expect(alice.m.messagesOf(chat).find(m => m.id === id)?.ask?.answered).toBeUndefined()

    // Alice says it was approved; that stands, and a later update doesn't change it.
    await alice.m.answerAsk(chat, id!, 'approved', 'once')
    await settle(alice.m, bob.m)
    expect(bob.m.messagesOf(chat).find(m => m.id === id)?.ask?.answered).toMatchObject({ state: 'approved', choice: 'once' })
    await alice.m.answerAsk(chat, id!, 'denied')
    await settle(alice.m, bob.m)
    expect(bob.m.messagesOf(chat).find(m => m.id === id)?.ask?.answered?.state).toBe('approved')
  }, 120_000)

  test('a card is only what the rules allow: unknown kinds, choices or dates make it plain text', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey)
    const bob = await device(server, PrivateKey.fromRandom(), [aliceKey.toPublicKey().toString()])
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    await expect(alice.m.send(chat, 'hi', { ask: { kind: 'wire-money' as any, choices: ['once'], expires: new Date().toISOString(), lines: 1 } })).rejects.toThrow(/isn't valid/)
    // Sent raw, past the method's checks: shown as text, without a card.
    for (const ask of [{ kind: 'exec', choices: ['format-disk'], expires: new Date().toISOString(), lines: 1 }, { kind: 'exec', choices: ['once'], expires: 'soon', lines: 1 }, { kind: 'exec', choices: ['once'], expires: new Date().toISOString(), lines: 0 }]) {
      await (alice.m as any).sendContent(chat, { v: 1, type: 'text', body: 'raw question', extra: { ask } })
    }
    await settle(alice.m, bob.m)
    const raw = bob.m.messagesOf(chat).filter(m => m.body === 'raw question')
    expect(raw).toHaveLength(3)
    for (const m of raw) expect(m.ask).toBeUndefined()
  }, 120_000)
})

describe('formatting stays fast and honest (security audit)', () => {
  test('crafted unclosed markers parse quickly', async () => {
    const { parse } = await import('../src/lib/services/messaging/format')
    for (const evil of [' **a'.repeat(5000), ' *a'.repeat(6666), ' _a'.repeat(6666), ' ~~a'.repeat(5000)]) {
      const t = performance.now()
      parse(evil)
      expect(performance.now() - t).toBeLessThan(250)
    }
  })
  test('link text that names another site shows the real address; mentions in code don\'t count', async () => {
    const { parse, mentionsOf } = await import('../src/lib/services/messaging/format')
    const [p] = parse('[paypal.com](https://evil.example/x)') as any
    expect(p.c[0]).toMatchObject({ t: 'link', href: 'https://evil.example/x', c: [{ t: 'text', v: 'https://evil.example/x' }] })
    const [q] = parse('[Docs](https://bsvb.tech/docs)') as any
    expect(q.c[0].c).toEqual([{ t: 'text', v: 'Docs' }])
    expect(mentionsOf('`<@02' + 'a'.repeat(64) + '>`')).toEqual([])
    expect(mentionsOf('hi <@02' + 'a'.repeat(64) + '>')).toEqual(['02' + 'a'.repeat(64)])
  })
  test('hidden or reordering characters are dropped from workspace names and topics', async () => {
    const { workspaceName, cleanState } = await import('../src/lib/services/messaging/spaces')
    expect(workspaceName('A‮B​C')).toBe('ABC')
    const s = cleanState({ kind: 'workspace', name: 'Team', topic: 'x', about: 'a⁦b', admins: ['02' + 'a'.repeat(64)], rev: 1, by: '02' + 'a'.repeat(64), at: '2026-12-15T00:00:00.000Z' })
    expect(s?.about).toBe('ab')
  })
})

describe('message search', () => {
  test('finds stored messages by their words, newest first, ignoring case and accents; not deleted ones', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey)
    const bob = await device(server, PrivateKey.fromRandom(), [aliceKey.toPublicKey().toString()])
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    await alice.m.send(chat, 'Lunch at the Café tomorrow?')
    await settle(alice.m, bob.m)
    await bob.m.send(chat, 'Yes, CAFE sounds good')
    const gone = await bob.m.send(chat, 'café is closed actually')
    await settle(alice.m, bob.m)
    await bob.m.remove(chat, gone!)
    await settle(alice.m, bob.m)

    const found = await alice.m.searchMessages('cafe')
    expect(found.map(m => m.body)).toEqual(['Yes, CAFE sounds good', 'Lunch at the Café tomorrow?'])
    expect(await alice.m.searchMessages('c')).toEqual([])
    expect(await alice.m.searchMessages('nothing like this')).toEqual([])
    // New messages are found on the next search (each chat's text is kept only while it's unchanged).
    await bob.m.send(chat, 'see you at the cafe')
    await settle(alice.m, bob.m)
    expect((await alice.m.searchMessages('CAFÉ', 1)).map(m => m.body)).toEqual(['see you at the cafe'])
  }, 120_000)
})
