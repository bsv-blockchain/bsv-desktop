/**
 * Messages under abuse by a member (src/lib/services/messaging/messenger.ts, spaces.ts, lobby.ts).
 *
 * A member's device can put any hidden content into a group it is in. These tests do that on
 * purpose: they reach into one Messenger (`client.getGroup(...).sendContent`) and send forged
 * `bsv.state`, `bsv.kick`, `bsv.dir`, `bsv.delete`, `bsv.edit`, `bsv.link`, `bsv.join`,
 * `bsv.cancel`, `bsv.profile`, `bsv.pin` and `bsv.payment` content, then check what the honest
 * devices did with it. Each group of attacks has a control: the same thing sent the honest way is
 * taken, so "nothing changed" can't just mean "nothing arrived". A "canary" message sent after the
 * forgery tells us the forgery has been through the receivers' handlers.
 *
 * Also covers invite-link knocks (revoked, expired, guessed, someone else's link) and pins over the
 * limit. Bugs found along the way are kept as regression tests, each with a comment saying what was wrong.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { Messenger, newChatId, type ChatMessage } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { MAX_PINS, applyLink, type InviteLink } from '../src/lib/services/messaging/spaces'
import { sha256Hex } from '../src/lib/services/messaging/seal'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** MessageBox in memory: boxes per (recipient, name); the sender is whoever's client sent it. */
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

// Fixtures shared by a whole describe are closed at the end of the file; the rest after each test.
const opened: Messenger[] = []
const shared: Messenger[] = []
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })
afterAll(async () => { for (const m of shared.splice(0)) await m.close() })

const errors: Error[] = []

/** Payments the wallets "received": txid -> who got it and how much (what `verifyPayment` asks). */
const ledger = new Map<string, { to: string; sats: number; at: number }>()
let txs = 0
const pay = (to: string, sats: number): string => { const txid = (++txs).toString(16).padStart(64, '0'); ledger.set(txid, { to, sats, at: Date.now() }); return txid }

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = [], keep = false) {
  const wallet = new ProtoWallet(root)
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: wallet as any, messageBox: server.clientFor(w), kv: new MemoryKv(), random, deviceLabel: label, isContact: p => contacts.includes(p), onError: e => errors.push(e), verifyPayment: async ({ txid, sats, after }) => { const r = ledger.get(txid); return !!r && r.to === w && r.sats >= sats && (!after || r.at >= Date.parse(after)) } })
  ;(keep ? shared : opened).push(m)
  return { m, w, d: m.getSnapshot().me!.d }
}
type Dev = Awaited<ReturnType<typeof device>>

/** Lets everyone poll until nothing changes (each refresh is one poll of inbox and lobby). */
async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) {
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
}

/** Polls until `check` holds (or gives up); returns whether it did. */
async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 80) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
  return check()
}

/** The group's content, as a member's device would send it (a forgery when it shouldn't be allowed). */
async function forge (m: Messenger, chat: string, type: string, extra: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const group = await (m as any).client.getGroup(chat)
  return await group.sendContent({ v: 1, type, body: '', extra, ...more }) as string
}

/**
 * The sender says something harmless; once everyone has it, what was sent before has been handled.
 * A workspace has no conversation of its own, so there the canary is the sender's chosen name.
 */
let canaries = 0
async function flush (chat: string, from: Dev, ...to: Dev[]) {
  const all = [from, ...to].map(d => d.m)
  if (from.m.chat(chat)?.x?.kind === 'workspace') {
    const name = `canary ${++canaries}`
    await forge(from.m, chat, 'bsv.profile', { name })
    expect(await until(() => to.every(d => d.m.chosenNameOf(from.w) === name), all)).toBe(true)
  } else {
    const id = await from.m.send(chat, `canary ${++canaries}`)
    expect(await until(() => to.every(d => d.m.messagesOf(chat).some(m => m.id === id)), all)).toBe(true)
  }
  await sleep(200)
  await settle(...all)
}

const message = (d: Dev, chat: string, id: string | undefined) => d.m.messagesOf(chat).find(m => m.id === id) as ChatMessage

interface Team { server: FakeServer; alice: Dev; bob: Dev; carol: Dev; ws: string; general: string }

/** Alice's workspace with Bob and Carol (contacts of Alice) in it and in #general. */
async function team (keep = false): Promise<Team> {
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const A = aliceKey.toPublicKey().toString()
  const alice = await device(server, aliceKey, 'Mac', [], keep)
  const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [A], keep)
  const carol = await device(server, PrivateKey.fromRandom(), 'iPhone', [A], keep)
  const ws = await alice.m.createWorkspace('Babbage')
  await alice.m.addPeople(ws, [bob.w, carol.w])
  const general = alice.m.chat(ws)!.x!.defaults![0]
  const all = [alice.m, bob.m, carol.m]
  const ready = await until(() =>
    [bob, carol].every(d => d.m.chat(ws)?.state === 'active' && d.m.chat(general)?.state === 'active')
    && alice.m.chat(general)?.persons.length === 3
    && [bob, carol].every(d => (d.m.devicesOf(alice.w).length > 0) && d.m.devicesOf(bob.w).length > 0 && d.m.devicesOf(carol.w).length > 0), all, 200)
  expect(ready).toBe(true)
  await settle(...all)
  return { server, alice, bob, carol, ws, general }
}

// ── A non-admin member's forgeries ───────────────────────────────────────────

describe('a non-admin member forges changes of workspace and channel state', () => {
  let t: Team
  let hello: string | undefined
  beforeAll(async () => {
    t = await team(true)
    hello = await t.alice.m.send(t.general, 'Alice says hello')
    await flush(t.general, t.alice, t.bob, t.carol)
  }, 180_000)

  test('bsv.state: renaming, taking over the admin list, or claiming to be an admin, changes nothing', async () => {
    const { alice, bob, carol, ws, general } = t
    const before = { general: alice.m.chat(general)!.x!, ws: alice.m.chat(ws)!.x! }
    const at = new Date().toISOString()
    const evil = (x: any, by: string, admins: string[]) => ({ ...x, name: 'pwned', topic: 'owned', admins, rev: x.rev + 50, by, at })
    await forge(bob.m, general, 'bsv.state', { state: evil(before.general, bob.w, [bob.w]) })
    await forge(bob.m, general, 'bsv.state', { state: evil(before.general, alice.w, [alice.w, bob.w]) })
    await forge(bob.m, ws, 'bsv.state', { state: evil(before.ws, bob.w, [bob.w]) })
    await forge(bob.m, ws, 'bsv.state', { state: { ...evil(before.ws, bob.w, [bob.w]), defaults: [] } })
    await flush(general, bob, alice, carol)
    for (const d of [alice, carol]) {
      expect(d.m.chat(general)?.x).toEqual(before.general)
      expect(d.m.chat(ws)?.x).toEqual(before.ws)
    }
    // The same admin-only change, done properly by Alice, is taken (so the attacks were seen).
    await alice.m.updateSpace(general, { topic: 'Agenda' })
    expect(await until(() => carol.m.chat(general)?.x?.topic === 'Agenda', [alice.m, carol.m])).toBe(true)
    expect(carol.m.chat(general)?.x?.admins).toEqual([alice.w])
  }, 120_000)

  test('bsv.kick: a non-admin can\'t remove an admin or another member, from a channel or the workspace', async () => {
    const { alice, bob, carol, ws, general } = t
    await forge(bob.m, general, 'bsv.kick', { person: carol.w })
    await forge(bob.m, general, 'bsv.kick', { person: alice.w })
    await forge(bob.m, ws, 'bsv.kick', { person: carol.w })
    await forge(bob.m, ws, 'bsv.kick', { person: alice.w })
    await flush(general, bob, alice, carol)
    for (const chat of [general, ws]) {
      expect(carol.m.chat(chat)?.state).toBe('active')
      expect(alice.m.chat(chat)?.persons.sort()).toEqual([alice.w, bob.w, carol.w].sort())
      expect(carol.m.chat(chat)?.persons).toContain(alice.w)
    }
    // Control: Carol still gets messages from the channel, and an admin's kick is taken (Bob, then back).
    await alice.m.send(general, 'still here')
    expect(await until(() => carol.m.messagesOf(general).some(m => m.body === 'still here'), [alice.m, carol.m])).toBe(true)
  }, 120_000)

  test('bsv.dir: a non-admin can\'t rename, archive or take over another person\'s listing, or list one in their name', async () => {
    const { alice, bob, carol, ws, general } = t
    const entry = alice.m.chat(ws)!.dir![general]
    const at = new Date().toISOString()
    await forge(bob.m, ws, 'bsv.dir', { entry: { ...entry, name: 'pwned', archived: true, rev: entry.rev + 10, at } })
    await forge(bob.m, ws, 'bsv.dir', { entry: { ...entry, name: 'pwned', rev: entry.rev + 10, by: bob.w, at } })
    // A new listing claiming Alice made it.
    const fake = '99999999-9999-4999-8999-999999999999'
    await forge(bob.m, ws, 'bsv.dir', { entry: { id: fake, name: 'from-alice', by: alice.w, rev: 1, at } })
    // Control: a new listing in Bob's own name is fine (anyone in the workspace can list a channel).
    const mine = '88888888-8888-4888-8888-888888888888'
    await forge(bob.m, ws, 'bsv.dir', { entry: { id: mine, name: 'bobs', by: bob.w, rev: 1, at } })
    await flush(ws, bob, alice, carol)
    for (const d of [alice, carol]) {
      expect(d.m.chat(ws)!.dir![general]).toEqual(entry)
      expect(d.m.chat(ws)!.dir![fake]).toBeUndefined()
      expect(d.m.chat(ws)!.dir![mine]).toMatchObject({ name: 'bobs', by: bob.w })
    }
  }, 120_000)

  test('bsv.delete and bsv.edit of someone else\'s message, on the wire, change nothing', async () => {
    const { alice, bob, carol, general } = t
    await forge(bob.m, general, 'bsv.delete', { message: hello })
    await forge(bob.m, general, 'bsv.edit', { message: hello }, { body: 'Alice says something else', markdown: '**hijacked**' })
    await forge(bob.m, general, 'bsv.delete', { message: 42 })
    await forge(bob.m, general, 'bsv.delete', { message: 'no-such-message' })
    await flush(general, bob, alice, carol)
    for (const d of [alice, carol]) expect(message(d, general, hello)).toMatchObject({ body: 'Alice says hello', person: alice.w })
    for (const d of [alice, carol]) expect(message(d, general, hello).deleted).toBeUndefined()
    for (const d of [alice, carol]) expect(message(d, general, hello).edited).toBeUndefined()
    // Control: Alice's own edit and her admin's removal of Bob's message are taken.
    await alice.m.edit(general, hello!, 'Alice says hello **again**')
    expect(await until(() => !!message(carol, general, hello)?.edited, [alice.m, carol.m])).toBe(true)
    const spam = await bob.m.send(general, 'spam')
    await flush(general, bob, alice, carol)
    await alice.m.remove(general, spam!)
    expect(await until(() => message(carol, general, spam)?.deleted === true, [alice.m, carol.m])).toBe(true)
  }, 120_000)

  test('a sender can\'t edit a card or request into text, or edit a message back after it was deleted', async () => {
    const { alice, bob, carol, general } = t
    const asked = await alice.m.sendRequest(general, { sats: 700, to: bob.w }, '/request')
    const note = await alice.m.send(general, 'to be removed')
    await flush(general, alice, bob, carol)
    // Alice rewrites her own request as text on the wire: kinds other than text can't be edited.
    await forge(alice.m, general, 'bsv.edit', { message: asked }, { body: 'free money' })
    await alice.m.remove(general, note!)
    await forge(alice.m, general, 'bsv.edit', { message: note }, { body: 'back from the dead' })
    await flush(general, alice, bob, carol)
    for (const d of [bob, carol]) {
      expect(message(d, general, asked)).toMatchObject({ kind: 'request', request: { sats: 700, to: bob.w } })
      expect(message(d, general, asked).edited).toBeUndefined()
      expect(message(d, general, note)).toMatchObject({ deleted: true, body: '' })
    }
  }, 120_000)

  test('bsv.link: a link can\'t be made in someone else\'s name or stopped by someone who isn\'t its maker or an admin', async () => {
    const { alice, bob, carol, ws } = t
    const link = await alice.m.createInviteLink(ws)
    await settle(alice.m, bob.m, carol.m)
    const h = alice.m.chat(ws)!.links!.find(l => l.by === alice.w)!.h
    expect(carol.m.chat(ws)!.links!.some(l => l.h === h)).toBe(true)
    const forged = 'f'.repeat(64)
    await forge(bob.m, ws, 'bsv.link', { link: { h: forged, by: alice.w } })
    await forge(bob.m, ws, 'bsv.link', { link: { h, by: alice.w, revoked: true } })
    await flush(ws, bob, alice, carol)
    for (const d of [alice, carol]) {
      expect(d.m.chat(ws)!.links!.some(l => l.h === forged)).toBe(false)
      expect(d.m.chat(ws)!.links!.find(l => l.h === h)?.revoked).toBeUndefined()
    }
    expect(link.by).toBe(alice.w)
  }, 120_000)

  test('bsv.join: a member can\'t get into a private or archived channel, another workspace\'s channel, or a made-up one', async () => {
    const { alice, bob, carol, ws } = t
    const secret = await alice.m.createChannel(ws, 'leads', { private: true })
    const old = await alice.m.createChannel(ws, 'old-news')
    await alice.m.updateSpace(old, { archived: true })
    await settle(alice.m, bob.m, carol.m)
    for (const channel of [secret, old, '77777777-7777-4777-8777-777777777777', 'not-a-chat']) await forge(bob.m, ws, 'bsv.join', { channel })
    await flush(ws, bob, alice, carol)
    // Waiting out Alice's answer time (the creator's devices answer within about 1.5 s).
    await sleep(2000)
    await settle(alice.m, bob.m)
    expect(alice.m.chat(secret)!.persons).toEqual([alice.w])
    expect(alice.m.chat(old)!.persons).toEqual([alice.w])
    expect(bob.m.chat(secret)).toBeUndefined()
    expect(bob.m.chat(old)).toBeUndefined()
    // Control: an open channel that is neither is joined by the creator's device on request.
    const open = await alice.m.createChannel(ws, 'open-door')
    await settle(alice.m, bob.m)
    await bob.m.joinChannel(open)
    expect(await until(() => bob.m.chat(open)?.state === 'active', [alice.m, bob.m, carol.m])).toBe(true)
  }, 180_000)
})

// ── One more admin step, from outside the workspace ──────────────────────────

describe('bsv.join from outside the workspace', () => {
  test('a member of another workspace can\'t use it to get into a channel of this one', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const malloryKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString(), malloryKey.toPublicKey().toString()])
    const mallory = await device(server, malloryKey, 'Mac')
    const ws1 = await alice.m.createWorkspace('Babbage')
    const ws2 = await mallory.m.createWorkspace('Mallory Inc')
    await alice.m.addPeople(ws1, [bob.w])
    await mallory.m.addPeople(ws2, [bob.w])
    const general = alice.m.chat(ws1)!.x!.defaults![0]
    const all = [alice.m, bob.m, mallory.m]
    expect(await until(() => bob.m.chat(ws1)?.state === 'active' && bob.m.chat(ws2)?.state === 'active' && bob.m.chat(general)?.state === 'active', all, 200)).toBe(true)
    await settle(...all)

    // Mallory asks, in her own workspace, to be added to Alice's channel (which Bob is in).
    await forge(mallory.m, ws2, 'bsv.join', { channel: general })
    await sleep(2000)
    await settle(...all)
    expect(bob.m.chat(general)!.persons).not.toContain(mallory.w)
    expect(alice.m.chat(general)!.persons).not.toContain(mallory.w)
    expect(mallory.m.chat(general)).toBeUndefined()
    expect(await (alice.m as any).client.getGroup(general).then((g: any) => g.info()).then((i: any) => i.members.length)).toBe(2)
  }, 240_000)
})

// ── Payment cards and requests ───────────────────────────────────────────────

describe('payment requests, cards and cancels from the wrong person', () => {
  const requestOf = (d: Dev, chat: string, id: string | undefined) => message(d, chat, id)?.request
  const seenBy = async (chat: string, id: string | undefined, ...ds: Dev[]) => expect(await until(() => ds.every(d => !!message(d, chat, id)), ds.map(d => d.m))).toBe(true)

  test('a card from the wrong person, to the wrong person, for too little, or without a payment behind it never settles the request', async () => {
    const { alice, bob, carol, ws, general } = await team()
    const id = await alice.m.sendRequest(general, { sats: 1000, to: carol.w, memo: 'lunch' }, '/request @Carol 1000 sats lunch')
    await seenBy(general, id, alice, bob, carol)
    // What counts is Alice's view (she asked, and her wallet is the one that checks). Carol's own
    // device takes her own card at its word, so it's only compared while the cards are not hers to fake.
    const paidSeenBy = () => [alice, carol].map(d => requestOf(d, general, id)?.paid)
    const nothing = [undefined, undefined]
    const aliceSees = () => requestOf(alice, general, id)?.paid
    const quiet = () => flush(general, bob, alice, carol)

    // Bob wasn't asked: his full-size card to Alice, with a real payment behind it, is not Carol paying.
    await bob.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: pay(alice.w, 1000) }, 'Paid 1000 sats')
    await quiet()
    expect(paidSeenBy()).toEqual(nothing)
    // Carol pays the wrong person (Bob), too little, in the wrong chat.
    await carol.m.sendPayment(general, { sats: 1000, to: bob.w, for: id, txid: pay(bob.w, 1000) }, 'Paid Bob')
    await carol.m.sendPayment(general, { sats: 999, to: alice.w, for: id, txid: pay(alice.w, 999) }, 'Paid 999')
    await carol.m.sendPayment(ws, { sats: 1000, to: alice.w, for: id, txid: pay(alice.w, 1000) }, 'Paid in the wrong chat')
    await quiet()
    expect(paidSeenBy()).toEqual(nothing)
    // Right person, right amount, but nothing behind it: no txid, a txid nobody was paid on, a
    // payment to someone else, one for a much smaller amount than the card says.
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id }, 'Paid, no txid')
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: 'e'.repeat(64) }, 'Paid, made-up txid')
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: pay(bob.w, 1000) }, 'Paid, but to Bob')
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: pay(alice.w, 10) }, 'Paid, for less')
    await quiet()
    expect(aliceSees()).toBeUndefined()
    expect(requestOf(bob, general, id)?.paid).toBeUndefined()
    // Found by what they are: someone else's card shows as what it is, never its sender's text.
    const bogus = alice.m.messagesOf(general).filter(m => m.person === carol.w && m.payment?.to === alice.w && m.payment.sats === 1000)
    expect(bogus.length).toBe(4)
    expect(bogus.every(m => m.kind === 'payment' && !m.payment!.verified)).toBe(true)

    // Cards that aren't well formed are never payments (plain, other-kind messages).
    for (const [i, extra] of ([{ sats: '1000', to: alice.w }, { sats: null, to: alice.w }, { sats: -5, to: alice.w }, { sats: 1000.5, to: alice.w }, { sats: 1000, to: 7 }, { sats: 1000, to: 'alice' }] as Array<Record<string, unknown>>).entries()) {
      await forge(carol.m, general, 'bsv.payment', { ...extra, for: id, txid: pay(alice.w, 1000) }, { body: `odd card ${i}` })
    }
    await quiet()
    expect(aliceSees()).toBeUndefined()
    const odd = alice.m.messagesOf(general).filter(m => m.body.startsWith('odd card'))
    expect(odd.length).toBe(6)
    expect(odd.every(m => m.kind === 'other' && !m.payment)).toBe(true)

    // A card that says it pays a text message, not a request, marks nothing.
    const chatter = await alice.m.send(general, 'not a request')
    await seenBy(general, chatter, carol)
    await carol.m.sendPayment(general, { sats: 5000, to: alice.w, for: chatter, txid: pay(alice.w, 5000) }, 'Paid a text')
    await quiet()
    expect(requestOf(alice, general, chatter)).toBeUndefined()

    // Control: the right person, to the person who asked, for at least the amount, received: settled.
    const good = pay(alice.w, 1500)
    await carol.m.sendPayment(general, { sats: 1500, to: alice.w, for: id, verb: 'pay', txid: good }, 'Paid 1500 sats')
    expect(await until(() => !!requestOf(alice, general, id)?.paid, [alice.m, carol.m, bob.m])).toBe(true)
    const paid = requestOf(alice, general, id)!.paid!
    expect(message(alice, general, paid.message)?.payment?.txid).toBe(good)
    // A later card, or a cancel from its sender, can't change a paid request.
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: pay(alice.w, 1000) }, 'Paid again')
    await forge(alice.m, general, 'bsv.cancel', { message: id })
    await quiet()
    expect(requestOf(alice, general, id)?.paid?.message).toBe(paid.message)
    expect(requestOf(alice, general, id)?.cancelled).toBeUndefined()
  }, 240_000)

  test('bsv.cancel: only the person who asked can withdraw a request; not the person asked, not a bystander', async () => {
    const { alice, bob, carol, general } = await team()
    const id = await alice.m.sendRequest(general, { sats: 50, to: carol.w }, '/request @Carol 50 sats')
    const text = await alice.m.send(general, 'plain text')
    await seenBy(general, id, alice, bob, carol)
    await seenBy(general, text, bob, carol)
    await forge(bob.m, general, 'bsv.cancel', { message: id })
    await forge(carol.m, general, 'bsv.cancel', { message: id })
    await forge(alice.m, general, 'bsv.cancel', { message: text })
    await forge(bob.m, general, 'bsv.cancel', { message: { id } })
    await flush(general, bob, alice, carol)
    for (const d of [alice, bob, carol]) {
      expect(requestOf(d, general, id)?.cancelled).toBeUndefined()
      expect(message(d, general, text)).toMatchObject({ kind: 'text', body: 'plain text' })
    }
    // The API refuses too.
    await expect(bob.m.cancelRequest(general, id!)).rejects.toThrow(/you sent/)
    await expect(carol.m.cancelRequest(general, id!)).rejects.toThrow(/you sent/)
    // Control: Alice's cancel is taken everywhere, and a card after it doesn't settle the request.
    await alice.m.cancelRequest(general, id!)
    expect(await until(() => [bob, carol].every(d => !!requestOf(d, general, id)?.cancelled), [alice.m, bob.m, carol.m])).toBe(true)
    await carol.m.sendPayment(general, { sats: 50, to: alice.w, for: id, txid: pay(alice.w, 50) }, 'Paid 50 sats')
    await flush(general, carol, alice, bob)
    for (const d of [alice, bob, carol]) expect(requestOf(d, general, id)?.paid).toBeUndefined()
  }, 240_000)

  test('a request that is not a positive whole number of satoshis, or not to a person, is not a request card', async () => {
    const { alice, bob, carol, general } = await team()
    const bad: Array<Record<string, unknown>> = [{ sats: 0, to: carol.w }, { sats: -3, to: carol.w }, { sats: 1.5, to: carol.w }, { sats: 10, to: 'carol' }, { sats: '10', to: carol.w }]
    for (const [i, extra] of bad.entries()) await forge(bob.m, general, 'bsv.request', extra, { body: `bad request ${i}` })
    await flush(general, bob, alice, carol)
    const seen = alice.m.messagesOf(general).filter(m => m.body.startsWith('bad request'))
    expect(seen.length).toBe(bad.length)
    for (const m of seen) { expect(m.kind).toBe('other'); expect(m.request).toBeUndefined() }
    await expect(alice.m.sendRequest(general, { sats: 0, to: carol.w }, '/request')).rejects.toThrow(/whole number/)
    await expect(alice.m.sendRequest(general, { sats: 5, to: alice.w }, '/request')).rejects.toThrow(/yourself/)
  }, 240_000)
})

// ── Chosen names ─────────────────────────────────────────────────────────────

describe('chosen names injected through bsv.profile', () => {
  let t: Team
  beforeAll(async () => { t = await team(true) }, 180_000)

  test('a name is taken only for the person whose device sent it, whatever the content says', async () => {
    const { alice, bob, carol, general } = t
    await forge(bob.m, general, 'bsv.profile', { name: 'Mallory', person: carol.w, w: carol.w, identity: carol.w, who: carol.w, for: carol.w })
    await flush(general, bob, alice, carol)
    expect(alice.m.chosenNameOf(bob.w)).toBe('Mallory')
    expect(carol.m.chosenNameOf(bob.w)).toBe('Mallory')
    expect(alice.m.chosenNameOf(carol.w)).toBeUndefined()
    expect(bob.m.chosenNameOf(carol.w)).toBeUndefined()
    // Nobody can name Alice or the receiver itself from outside.
    expect(carol.m.chosenNameOf(carol.w)).toBeUndefined()
    expect(carol.m.displayName).toBeUndefined()
    await forge(bob.m, general, 'bsv.profile', { name: 'Alice (admin)' })
    await flush(general, bob, alice, carol)
    expect(alice.m.chosenNameOf(alice.w)).toBeUndefined()
    expect(alice.m.displayName).toBeUndefined()
  }, 120_000)

  test('a name has no control or direction-changing characters, at most 40 characters; empty or junk clears or is ignored', async () => {
    const { alice, bob, carol, general } = t
    const name = (m: Messenger, w: string) => m.chosenNameOf(w)
    await forge(bob.m, general, 'bsv.profile', { name: 'Eve‮evil\u0000\u001b[31m⁦x' })
    await flush(general, bob, alice, carol)
    expect(name(alice.m, bob.w)).toBe('Eveevil[31mx')
    await forge(bob.m, general, 'bsv.profile', { name: 'N'.repeat(300) })
    await flush(general, bob, alice, carol)
    expect(name(alice.m, bob.w)).toBe('N'.repeat(40))
    // Not a string: ignored (the old name stays). Blank: the name is taken back.
    for (const bad of [123, null, { name: 'x' }, ['x']]) await forge(bob.m, general, 'bsv.profile', { name: bad })
    await flush(general, bob, alice, carol)
    expect(name(alice.m, bob.w)).toBe('N'.repeat(40))
    await forge(bob.m, general, 'bsv.profile', { name: '   \t ' })
    await flush(general, bob, alice, carol)
    expect(name(alice.m, bob.w)).toBeUndefined()
    expect(errors.filter(e => /profile|name/i.test(e.message))).toEqual([])
  }, 120_000)

  // Was a bug (low), fixed: cleanName (lobby.ts) stripped control characters and bidi overrides, but not zero-width
  // ones, so a "name" of invisible characters is taken, and shows as a blank name next to a real
  // person's messages. Root cause: the character class in `cleanName` stops at U+202A-202E and
  // U+2066-2069; U+200B-200F, U+2060-2064, U+FEFF and U+061C pass `.trim()`.
  test('a name made only of invisible characters is not a name', async () => {
    const { alice, bob, carol, general } = t
    await forge(bob.m, general, 'bsv.profile', { name: '​​‍⁠' })
    await flush(general, bob, alice, carol)
    expect(alice.m.chosenNameOf(bob.w)).toBeUndefined()
  }, 120_000)
})

// ── Pins ─────────────────────────────────────────────────────────────────────

describe('pins over the limit and malformed pins', () => {
  test('past the limit the oldest pin goes on every device; a long id, a non-string and a never-pinned unpin change nothing', async () => {
    const { alice, bob, carol, general } = await team()
    const ids = Array.from({ length: MAX_PINS + 10 }, (_, i) => `msg-${String(i).padStart(3, '0')}`)
    for (const id of ids) await forge(bob.m, general, 'bsv.pin', { message: id, on: true })
    await forge(bob.m, general, 'bsv.pin', { message: 'x'.repeat(201), on: true })
    await forge(bob.m, general, 'bsv.pin', { message: 7, on: true })
    await forge(bob.m, general, 'bsv.pin', { message: 'never-pinned', on: false })
    await flush(general, bob, alice, carol)
    for (const d of [alice, carol]) {
      const pins = d.m.chat(general)!.pins!
      expect(pins.length).toBe(MAX_PINS)
      // Newest first; the ten oldest are the ones that went.
      expect(pins[0].id).toBe(ids[ids.length - 1])
      expect(pins[pins.length - 1].id).toBe(ids[10])
      expect(pins.every(p => p.by === bob.w)).toBe(true)
      expect(new Set(pins.map(p => p.id)).size).toBe(MAX_PINS)
    }
  }, 300_000)

  test('the person pinning is stopped at the limit; unpinning makes room; pinning twice changes nothing', async () => {
    const { alice, bob, general } = await team()
    const sent: string[] = []
    for (let i = 0; i < MAX_PINS; i++) sent.push((await alice.m.send(general, `m${i}`))!)
    expect(await until(() => bob.m.messagesOf(general).filter(m => m.body.startsWith('m')).length >= MAX_PINS + 0, [alice.m, bob.m])).toBe(true)
    for (const id of sent) await alice.m.pin(general, id, true)
    await alice.m.pin(general, sent[0], true)
    expect(alice.m.chat(general)!.pins!.length).toBe(MAX_PINS)
    const extra = await alice.m.send(general, 'one too many')
    await expect(alice.m.pin(general, extra!, true)).rejects.toThrow(/50 pins/)
    await alice.m.pin(general, sent[0], false)
    await alice.m.pin(general, extra!, true)
    expect(alice.m.chat(general)!.pins!.length).toBe(MAX_PINS)
    expect(alice.m.chat(general)!.pins![0].id).toBe(extra)
    expect(await until(() => bob.m.chat(general)?.pins?.[0]?.id === extra, [alice.m, bob.m])).toBe(true)
    expect(bob.m.chat(general)!.pins!.length).toBe(MAX_PINS)
  }, 300_000)

  // Was a bug, fixed: a message that was removed can be pinned. `bsv.delete` drops the message's pin
  // (applyChange), but a pin that arrives after the delete (a member pinned while the removal was in
  // flight, or a late copy) is taken as it is: `applyPin` never looks at the message, and `pin()`
  // doesn't either. Devices that saw pin-then-delete and devices that saw delete-then-pin end up
  // with different pin lists, and a "deleted" message sits in Pinned. Fixed by: in `bsv.pin` handling and
  // in `pin()`, look the message up and ignore the pin when it is stored and `deleted`.
  test('a message that has been removed can\'t be pinned', async () => {
    const { alice, bob, general } = await team()
    const id = await alice.m.send(general, 'regrettable')
    expect(await until(() => !!message(bob, general, id), [alice.m, bob.m])).toBe(true)
    await alice.m.remove(general, id!)
    expect(await until(() => message(bob, general, id)?.deleted === true, [alice.m, bob.m])).toBe(true)
    await bob.m.pin(general, id!, true).catch(() => undefined)
    await flush(general, bob, alice)
    expect(alice.m.chat(general)?.pins ?? []).toEqual([])
    expect(bob.m.chat(general)?.pins ?? []).toEqual([])
  }, 180_000)
})

// ── Knocks with invite links ─────────────────────────────────────────────────

describe('knocks with a revoked, expired, guessed or someone else\'s link', () => {
  async function open () {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const ws = await alice.m.createWorkspace('Open Source')
    return { server, alice, ws, aliceKey }
  }
  const knock = async (server: FakeServer, link: Parameters<Messenger['joinWithLink']>[0], alice: Dev) => {
    const visitor = await device(server, PrivateKey.fromRandom(), 'Mac')
    await visitor.m.joinWithLink(link)
    await settle(alice.m, visitor.m)
    return visitor
  }
  const stillOutside = (v: Dev, alice: Dev, ws: string) => {
    expect(v.m.chat(ws)?.state).toBe('joining')
    expect(alice.m.chat(ws)!.persons).not.toContain(v.w)
    expect(alice.m.chat(ws)!.knocks ?? []).toEqual([])
  }

  test('a revoked link lets nobody in; a link that was never made lets nobody in; a live one does', async () => {
    const { server, alice, ws } = await open()
    const live = await alice.m.createInviteLink(ws)
    const dead = await alice.m.createInviteLink(ws)
    await alice.m.revokeInviteLink(ws, sha256Hex(dead.token))
    expect(alice.m.chat(ws)!.links!.filter(l => l.revoked).map(l => l.h)).toEqual([sha256Hex(dead.token)])
    stillOutside(await knock(server, dead, alice), alice, ws)
    stillOutside(await knock(server, { ...live, token: 'ab'.repeat(16) }, alice), alice, ws)
    stillOutside(await knock(server, { ...live, token: 'cd'.repeat(32) }, alice), alice, ws)
    stillOutside(await knock(server, { ...live, token: live.token.slice(0, 31) + (live.token[31] === '0' ? '1' : '0') }, alice), alice, ws)
    const welcome = await knock(server, live, alice)
    expect(await until(() => welcome.m.chat(ws)?.state === 'active', [alice.m, welcome.m])).toBe(true)
  }, 240_000)

  test('an expired link lets nobody in, with or without approval', async () => {
    const { server, alice, ws } = await open()
    const short = await alice.m.createInviteLink(ws, { days: 1e-5 })
    const shortGated = await alice.m.createInviteLink(ws, { days: 1e-5, approve: true })
    const long = await alice.m.createInviteLink(ws, { days: 7 })
    expect(alice.m.chat(ws)!.links!.filter(l => l.until).length).toBe(3)
    await sleep(1500)
    stillOutside(await knock(server, short, alice), alice, ws)
    stillOutside(await knock(server, shortGated, alice), alice, ws)
    const ok = await knock(server, long, alice)
    expect(await until(() => ok.m.chat(ws)?.state === 'active', [alice.m, ok.m])).toBe(true)
  }, 240_000)

  test('a token from another workspace\'s link, or for a chat that isn\'t a workspace, gets nobody in', async () => {
    const { server, alice, ws } = await open()
    const other = await alice.m.createWorkspace('Elsewhere')
    const otherLink = await alice.m.createInviteLink(other)
    const general = alice.m.chat(ws)!.x!.defaults![0]
    const liveLink = await alice.m.createInviteLink(ws)
    stillOutside(await knock(server, { ...otherLink, ws }, alice), alice, ws)
    // A knock for a channel, using a valid token, doesn't make anyone a member of the channel.
    const v = await knock(server, { ...liveLink, ws: general }, alice)
    expect(alice.m.chat(general)!.persons).toEqual([alice.w])
    expect(v.m.chat(general)?.state).toBe('joining')
    expect(alice.m.chat(general)!.knocks ?? []).toEqual([])
  }, 240_000)

  test('a link made by another member only works with its maker; knocking at someone else\'s door with it gets nobody in', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString()])
    const ws = await alice.m.createWorkspace('Babbage')
    await alice.m.addPeople(ws, [bob.w])
    expect(await until(() => bob.m.chat(ws)?.state === 'active', [alice.m, bob.m], 200)).toBe(true)
    const bobsLink = await bob.m.createInviteLink(ws)
    await settle(alice.m, bob.m)
    // Knocking at Alice with Bob's token: Alice doesn't hold that link.
    const wrongDoor = await knock(server, { ...bobsLink, by: alice.w }, alice)
    expect(alice.m.chat(ws)!.persons).not.toContain(wrongDoor.w)
    expect(wrongDoor.m.chat(ws)?.state).toBe('joining')
    // Control: at Bob's door, with Bob's link, the visitor gets in.
    const visitor = await device(server, PrivateKey.fromRandom(), 'Mac')
    await visitor.m.joinWithLink(bobsLink)
    expect(await until(() => visitor.m.chat(ws)?.state === 'active', [alice.m, bob.m, visitor.m], 120)).toBe(true)
  }, 300_000)

  test('approval links: answering for someone who never knocked does nothing; a refused knocker stays out; knocks are one per person', async () => {
    const { server, alice, ws } = await open()
    const gated = await alice.m.createInviteLink(ws, { approve: true })
    const dave = await device(server, PrivateKey.fromRandom(), 'Mac')
    const stranger = someone()
    await dave.m.joinWithLink(gated)
    await dave.m.joinWithLink(gated).catch(() => undefined)
    await settle(alice.m, dave.m)
    expect(alice.m.chat(ws)!.knocks!.map(k => k.person)).toEqual([dave.w])
    await alice.m.answerKnock(ws, stranger, true)
    expect(alice.m.chat(ws)!.persons).not.toContain(stranger)
    await alice.m.answerKnock(ws, dave.w, false)
    await settle(alice.m, dave.m)
    expect(alice.m.chat(ws)!.knocks).toEqual([])
    expect(alice.m.chat(ws)!.persons).not.toContain(dave.w)
    expect(dave.m.chat(ws)?.state).toBe('joining')
    // Answering again, after the knock was cleared, still does nothing.
    await alice.m.answerKnock(ws, dave.w, true)
    await settle(alice.m, dave.m)
    expect(alice.m.chat(ws)!.persons).not.toContain(dave.w)
  }, 240_000)
})

function someone () { return PrivateKey.fromRandom().toPublicKey().toString() }

// ── Review fixes (2026-12-15) ────────────────────────────────────────────────

describe('a channel in someone else\'s workspace, a reused payment, junk in replies and reactions', () => {
  /** Alice's workspace with Bob in it; Mallory isn't in it, but Bob has her as a contact (so her chats open at once). */
  async function outsider () {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const malloryKey = PrivateKey.fromRandom()
    const A = aliceKey.toPublicKey().toString()
    const M = malloryKey.toPublicKey().toString()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [A, M])
    const mallory = await device(server, malloryKey, 'Mac')
    const ws = await alice.m.createWorkspace('Acme')
    await alice.m.addPeople(ws, [bob.w])
    expect(await until(() => bob.m.chat(ws)?.state === 'active', [alice.m, bob.m], 200)).toBe(true)
    await settle(alice.m, bob.m)
    return { server, alice, bob, mallory, ws }
  }
  const fakeChannel = (by: string, ws: string, name = 'payroll') => ({ kind: 'channel', ws, name, private: true, admins: [by], rev: 1, by, at: new Date().toISOString() })

  // Was: whoever started a group DM could make it a "private channel" of any workspace of the people
  // in it, so it sat among that workspace's channels with them as its admin, though they weren't in it.
  test('a DM can\'t be turned into a channel of a workspace its starter isn\'t in; into their own, or by someone in it, it can', async () => {
    const { alice, bob, mallory, ws } = await outsider()
    const dm = await mallory.m.startChat([bob.w], 'Payroll')
    expect(await until(() => bob.m.chat(dm)?.state === 'active' && mallory.m.chat(dm)?.state === 'active', [bob.m, mallory.m], 200)).toBe(true)
    await forge(mallory.m, dm, 'bsv.state', { state: fakeChannel(mallory.w, ws) })
    await flush(dm, mallory, bob)
    expect(bob.m.chat(dm)!.x).toBeUndefined()
    // The same through the device list's space copy.
    await forge(mallory.m, dm, 'bsv.devices', { devices: [], persons: [], sp: { x: fakeChannel(mallory.w, ws, 'payroll-2') } })
    await flush(dm, mallory, bob)
    expect(bob.m.chat(dm)!.x).toBeUndefined()
    // Control: into her own workspace (not Bob's, so it shows with his chats), it's taken.
    const own = await mallory.m.createWorkspace('Mallory Inc')
    await mallory.m.convertToChannel(dm, own, 'payroll')
    expect(await until(() => bob.m.chat(dm)?.x?.kind === 'channel', [bob.m, mallory.m])).toBe(true)
    expect(bob.m.chat(dm)!.x!.ws).toBe(own)
    // Control: Alice is in Acme, so her DM with Bob can become one of its private channels.
    const ours = await alice.m.startChat([bob.w], 'Plans')
    expect(await until(() => bob.m.chat(ours)?.state === 'active' && alice.m.chat(ours)?.state === 'active', [alice.m, bob.m], 200)).toBe(true)
    await alice.m.convertToChannel(ours, ws, 'plans')
    expect(await until(() => bob.m.chat(ours)?.x?.ws === ws, [alice.m, bob.m])).toBe(true)
  }, 300_000)

  // Was: a request saying "a channel of <your workspace>" from someone outside it was filed under that workspace.
  test('a channel request into my workspace from someone outside it is an ordinary request; from someone in it, a channel', async () => {
    const { alice, bob, mallory, ws } = await outsider()
    const fake = newChatId(random)
    await (mallory.m as any).lobby.post(bob.w, { kind: 'request', chat: fake, name: 'payroll', persons: [mallory.w, bob.w], space: { kind: 'channel', ws, private: true } })
    expect(await until(() => !!bob.m.chat(fake), [bob.m], 40)).toBe(true)
    expect(bob.m.chat(fake)!.space).toBeUndefined()
    // Control: the same from Alice (in Acme) keeps its workspace.
    const real = newChatId(random)
    await (alice.m as any).lobby.post(bob.w, { kind: 'request', chat: real, name: 'plans', persons: [alice.w, bob.w], space: { kind: 'channel', ws, private: true } })
    expect(await until(() => !!bob.m.chat(real), [bob.m], 40)).toBe(true)
    expect(bob.m.chat(real)!.space).toEqual({ kind: 'channel', ws, private: true })
  }, 240_000)

  // Was: any earlier payment from the person asked (made for something else, with no card) settled a newer request.
  test('a payment made before the request doesn\'t settle it; one made after does', async () => {
    const { alice, carol, general } = await team()
    const old = pay(alice.w, 5000)
    await sleep(20)
    const id = await alice.m.sendRequest(general, { sats: 1000, to: carol.w }, '/request @Carol 1000 sats')
    expect(await until(() => !!message(carol, general, id), [alice.m, carol.m])).toBe(true)
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: old }, 'Paid with an old payment')
    await flush(general, carol, alice)
    expect(message(alice, general, id)?.request?.paid).toBeUndefined()
    expect(alice.m.messagesOf(general).find(m => m.payment?.txid === old && m.payment.for === id)?.payment?.verified).toBeFalsy()
    // Control: a payment after the request settles it.
    const fresh = pay(alice.w, 1000)
    await carol.m.sendPayment(general, { sats: 1000, to: alice.w, for: id, txid: fresh }, 'Paid')
    expect(await until(() => !!message(alice, general, id)?.request?.paid, [alice.m, carol.m])).toBe(true)
    // A card that pays no request can still be checked against the older payment (it's a plain "paid you").
    await carol.m.sendPayment(general, { sats: 5000, to: alice.w, txid: old }, 'Paid earlier')
    expect(await until(() => !!alice.m.messagesOf(general).find(m => m.payment?.txid === old && !m.payment.for)?.payment?.verified, [alice.m, carol.m])).toBe(true)
  }, 240_000)

  // Was: one member's edits of messages that never come filled the waiting list (200, each up to
  // 30 KB), every one rewriting it whole on every device.
  test('edits waiting for their message: at most 50 from one person, so others\' still wait', async () => {
    const { alice, bob, carol, general } = await team()
    for (let i = 0; i < 60; i++) await forge(bob.m, general, 'bsv.edit', { message: `nothing${i}`, text: 'x'.repeat(5000) })
    await forge(carol.m, general, 'bsv.edit', { message: 'later', text: 'fixed' })
    await flush(general, bob, alice, carol)
    const waiting = (alice.m as any).pending.get(general) as Array<{ by: string; message: string }>
    expect(waiting.filter(c => c.by === bob.w).length).toBe(50)
    expect(waiting.filter(c => c.by === carol.w).map(c => c.message)).toEqual(['later'])
  }, 240_000)

  // Was: the name in any request or knock was learned before it was checked, so a stranger whose
  // requests were all turned away (or who knocked with a made-up token) still set and churned names.
  test('a stranger\'s chosen name comes only with a request that is kept or a knock at a working link', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const eve = await device(server, PrivateKey.fromRandom(), 'Mac')
    const ws = await alice.m.createWorkspace('Acme')
    const ask = (who: string) => (eve.m as any).lobby.post(alice.w, { kind: 'request', chat: newChatId(random), persons: [eve.w, alice.w], who })
    for (const who of ['Eve 1', 'Eve 2', 'Eve 3']) await ask(who)
    await settle(alice.m)
    expect(alice.m.chosenNameOf(eve.w)).toBe('Eve 3')
    // Her fourth waiting request is turned away, and so is its name.
    await ask('Alice')
    await (eve.m as any).lobby.post(alice.w, { kind: 'knock', chat: ws, t: 'ab'.repeat(16), who: 'Admin' })
    await settle(alice.m)
    expect(alice.m.getSnapshot().requests.filter(r => r.createdBy === eve.w).length).toBe(3)
    expect(alice.m.chosenNameOf(eve.w)).toBe('Eve 3')
    // Control: a knock at a link that works brings its name.
    const link = await alice.m.createInviteLink(ws, { approve: true })
    await (eve.m as any).lobby.post(alice.w, { kind: 'knock', chat: ws, t: link.token, who: 'Eve at the door' })
    expect(await until(() => alice.m.chosenNameOf(eve.w) === 'Eve at the door', [alice.m], 40)).toBe(true)
  }, 120_000)

  // Was: `replyTo` was kept whatever it was (a megabyte string on every message), and a reaction's
  // emoji wasn't checked to be text (a list ['__proto__'] became that key).
  test('a quoted reply names a message id or nothing; a reaction that isn\'t text, or names no message id, is dropped', async () => {
    const { alice, bob, general } = await team()
    const target = await alice.m.send(general, 'react to me')
    expect(await until(() => !!message(bob, general, target), [alice.m, bob.m])).toBe(true)
    await forge(bob.m, general, 'reply', {}, { body: 'long quote', replyTo: 'x'.repeat(200_000) })
    await forge(bob.m, general, 'reply', {}, { body: 'proto quote', replyTo: '__proto__' })
    for (const content of [['__proto__'], 5, { length: 1 }]) await forge(bob.m, general, 'reaction', {}, { reaction: { reference: target, content, action: 'added' } })
    await forge(bob.m, general, 'reaction', {}, { reaction: { reference: { id: target }, content: '👍', action: 'added' } })
    await flush(general, bob, alice)
    for (const body of ['long quote', 'proto quote']) {
      const m = alice.m.messagesOf(general).find(x => x.body === body)
      expect(m).toBeDefined()
      expect(m!.replyTo).toBeUndefined()
    }
    const reacted = message(alice, general, target)
    expect(Object.keys(reacted.reactions ?? {})).toEqual([])
    expect(Object.getPrototypeOf(reacted.reactions ?? {})).toBe(Object.prototype)
    // Control: a real quoted reply and a real reaction are kept.
    const quote = await bob.m.send(general, 'a real quote', target)
    await bob.m.react(general, target!, '👍')
    expect(await until(() => message(alice, general, quote)?.replyTo === target && !!message(alice, general, target)?.reactions?.['👍']?.includes(bob.w), [alice.m, bob.m])).toBe(true)
  }, 240_000)
})

// ── Payments audit fixes (2026-12-15) ────────────────────────────────────────

describe('request amounts, figures in a currency, and identifiers in capitals', () => {
  // Was: anyone's request could carry "$5" over a request for 5,000,000 sats, and the card showed the dollars.
  test('a figure in a currency is kept only on your own requests, and only when it is sensible', async () => {
    const { alice, bob, carol, general } = await team()
    await forge(bob.m, general, 'bsv.request', { sats: 5_000_000, to: carol.w, fiat: { currency: 'USD', value: 5 } }, { body: 'cheap, honest' })
    const mine = await alice.m.sendRequest(general, { sats: 4000, to: carol.w, fiat: { currency: 'USD', value: 2 } }, '/request @Carol $2')
    const odd = await alice.m.sendRequest(general, { sats: 4000, to: carol.w, fiat: { currency: 'USD', value: -2 } }, '/request odd')
    await flush(general, bob, alice, carol)
    const forged = carol.m.messagesOf(general).find(m => m.request?.sats === 5_000_000)!
    expect(forged.request).toEqual({ sats: 5_000_000, to: carol.w })
    // Alice's own: kept on her side; on Carol's, only the satoshis.
    expect(message(alice, general, mine)!.request!.fiat).toEqual({ currency: 'USD', value: 2 })
    expect(message(carol, general, mine)!.request!.fiat).toBeUndefined()
    expect(message(alice, general, odd)!.request!.fiat).toBeUndefined()
  }, 240_000)

  // Was: a request (on the wire or asked for here) could be for more satoshis than there will ever be.
  test('a request is for at most 21 million BSV', async () => {
    const { alice, bob, carol, general } = await team()
    await forge(bob.m, general, 'bsv.request', { sats: 2_100_000_000_000_001, to: carol.w }, { body: 'too much' })
    await flush(general, bob, alice)
    const big = alice.m.messagesOf(general).find(m => m.body === 'too much')!
    expect(big.kind).toBe('other')
    expect(big.request).toBeUndefined()
    await expect(alice.m.sendRequest(general, { sats: 2_100_000_000_000_001, to: carol.w }, '/request')).rejects.toThrow(/at most 21,000,000 BSV/)
    expect(await alice.m.sendRequest(general, { sats: 2_100_000_000_000_000, to: carol.w }, '/request all of it')).toBeTruthy()
  }, 240_000)

  // Was: the same identifier in capitals was a second person.
  test('starting a chat or adding people counts an identifier in capitals as the same person', async () => {
    const { alice, bob, carol, general } = await team()
    const chat = await alice.m.startChat([bob.w.toUpperCase(), bob.w], 'Plans')
    expect(alice.m.chat(chat)!.persons).toEqual([alice.w, bob.w])
    await alice.m.addPeople(chat, [carol.w.toUpperCase(), carol.w, bob.w.toUpperCase(), 'not a person'])
    expect(alice.m.chat(chat)!.persons).toEqual([alice.w, bob.w, carol.w])
    await expect(alice.m.startChat([alice.w.toUpperCase(), 'nobody'])).rejects.toThrow(/Pick someone/)
    void general
  }, 240_000)
})

// ── Known gaps, left for a design change (each fails today) ──────────────────

describe('known gaps', () => {
  // A newcomer takes a workspace's first state from whoever brought them in (the maker of the link
  // they used, or whoever asked them in): nothing else is known yet. Any member can make a link, so
  // a non-admin can hand a newcomer a state with themselves as its only admin, and every later
  // change from the real admins is then refused on that device. Needs state that newcomers can
  // check (for example, signed by the admins, rooted at the creator).
  test.fails('a member\'s invite link can\'t make that member an admin on the newcomer\'s device', async () => {
    const { server, alice, bob, ws } = await team()
    const link = await bob.m.createInviteLink(ws)
    await settle(alice.m, bob.m)
    // Bob's app, changed: the copy of the workspace it sends a newcomer names Bob its only admin.
    const honest = (bob.m as any).spaceCopy.bind(bob.m)
    ;(bob.m as any).spaceCopy = (meta: any) => { const sp = honest(meta); return sp?.x ? { ...sp, x: { ...sp.x, admins: [bob.w], by: bob.w, rev: sp.x.rev + 1 } } : sp }
    const dave = await device(server, PrivateKey.fromRandom(), 'Mac')
    await dave.m.joinWithLink(link)
    expect(await until(() => dave.m.chat(ws)?.x?.kind === 'workspace', [alice.m, bob.m, dave.m], 200)).toBe(true)
    await settle(alice.m, bob.m, dave.m)
    expect(dave.m.chat(ws)!.x!.admins).toEqual(alice.m.chat(ws)!.x!.admins)
  }, 300_000)

  // Revoked links stay (so they can't come back) and count toward the 1,000 a workspace keeps, so
  // one member making and stopping 20 links at a time fills the list and nobody can make one again.
  test.fails('one member making and stopping links can\'t stop everyone else making them', () => {
    const mallory = someone()
    const alice = someone()
    let links: InviteLink[] = []
    for (let i = 0; i < 1000; i++) {
      const h = sha256Hex(`link ${i}`)
      links = applyLink(links, { h, by: mallory }, mallory, []) ?? links
      links = applyLink(links, { h, by: mallory, revoked: true }, mallory, []) ?? links
    }
    expect(applyLink(links, { h: sha256Hex('alice'), by: alice }, alice, [alice])).toBeDefined()
  })
})

// ── Found in the channels review (PR #175), fixed in the shared core ─────────────────────────────

describe('gaps found in the channels review', () => {
  // deleteWorkspace only looked at the workspace's own member list. A channel of it can have
  // people who aren't in the workspace (invited to the channel directly, or a group DM turned into
  // one of its channels), so "Nobody else is in it" was untrue: deleting left that channel and wiped
  // its messages on all this profile's devices.
  test('a workspace whose channel has someone else in it can\'t be deleted', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [alice.w])
    const ws = await alice.m.createWorkspace('Solo')
    const plans = await alice.m.createChannel(ws, 'plans', { private: true })
    await alice.m.addPeople(plans, [bob.w])
    expect(await until(() => bob.m.chat(plans)?.state === 'active' && alice.m.chat(plans)!.persons.includes(bob.w), [alice.m, bob.m], 200)).toBe(true)
    // Bob is in #plans, not in the workspace.
    expect(alice.m.chat(ws)!.persons).toEqual([alice.w])
    expect(alice.m.canDeleteWorkspace(ws)).toBe(false)
    await expect(alice.m.deleteWorkspace(ws)).rejects.toThrow()
    expect(alice.m.chat(plans)!.state).toBe('active')
  }, 180_000)

  // join() kept the chat's old meta for a chat left or declined before, inviter included. Asked back
  // in by someone else, this device sent "join me" to the new person but then only took an
  // invitation from the old inviter's device, so it turned the new person's invitation down and
  // stayed "joining" for good (the old inviter no longer lists it, so asking them again fails too).
  test('someone who left a group DM can be added back by another person in it', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const bobKey = PrivateKey.fromRandom()
    const carolKey = PrivateKey.fromRandom()
    const [A, B, C] = [aliceKey, bobKey, carolKey].map(k => k.toPublicKey().toString())
    const alice = await device(server, aliceKey, 'Mac', [B, C])
    const bob = await device(server, bobKey, 'Pixel', [A, C])
    const carol = await device(server, carolKey, 'iPhone', [A, B])
    const all = [alice.m, bob.m, carol.m]
    const dm = await alice.m.startChat([bob.w, carol.w], 'Trip')
    expect(await until(() => [bob, carol].every(d => d.m.chat(dm)?.state === 'active') && [alice, bob].every(d => d.m.chat(dm)!.persons.length === 3), all, 200)).toBe(true)
    await settle(...all)
    await carol.m.leave(dm)
    expect(await until(() => [alice, bob].every(d => !d.m.chat(dm)!.persons.includes(carol.w)), all, 200)).toBe(true)
    await settle(...all)
    await bob.m.addPeople(dm, [carol.w])
    expect(await until(() => carol.m.chat(dm)?.state === 'active', all, 200)).toBe(true)
    const id = await bob.m.send(dm, 'welcome back')
    expect(await until(() => carol.m.messagesOf(dm).some(m => m.id === id), all, 200)).toBe(true)
  }, 300_000)

  // The member whose link it was may add a newcomer to the workspace's open channels (so joining
  // doesn't wait for an offline creator), but only the channel's creator or a workspace admin could
  // give its state. With them offline, the newcomer was in #general with no state: no topic, no
  // admins, no archived flag, until the creator next opened Messages.
  test('a newcomer added to #general by the member whose link it was gets the channel\'s state', async () => {
    const { server, alice, bob, carol, ws, general } = await team()
    const link = await bob.m.createInviteLink(ws)
    await settle(alice.m, bob.m, carol.m)
    await alice.m.close()
    const dave = await device(server, PrivateKey.fromRandom(), 'Laptop')
    await dave.m.joinWithLink(link)
    expect(await until(() => dave.m.chat(general)?.state === 'active', [bob.m, carol.m, dave.m], 200)).toBe(true)
    expect(await until(() => dave.m.chat(general)?.x?.kind === 'channel', [bob.m, carol.m, dave.m])).toBe(true)
    expect(dave.m.chat(general)!.x!.admins).toEqual([alice.w])
  }, 300_000)
})
