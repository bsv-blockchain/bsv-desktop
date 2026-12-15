/**
 * Messages' core under attack and under load (src/lib/services/messaging).
 *
 * The MessageBox server is not trusted: it can pick the `sender` of anything it hands back, and
 * the body. So this file feeds a device forged and replayed notes through an in-memory server and
 * checks they change nothing, while a correctly signed note (the control in each group) does.
 * It also pins the bookkeeping that has to hold up under concurrency (Transcript), the merge and
 * unread rules, history resumed over the server, and the direct-link host's refusals.
 *
 * Forgeries are built with real keys: `ghost()` is a certified device whose key the test holds,
 * so a note from it is genuinely well signed, and the ways of getting it wrong (wrong key, old
 * time, wrong inbox, changed after signing, replayed) are each applied on top of that.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger, newChatId, type ChatMessage } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { DeviceDirectory, LOBBY_BOX, inboxFor, loadOrCreateDevice, proofOfPossession, signDescriptor, verifyDescriptor, type DeviceDescriptor } from '../src/lib/services/messaging/device'
import { sealWrapper, type MessageBoxLike, type Wrapper } from '../src/lib/services/messaging/deviceTransport'
import { packPart, toBase64 } from '../src/lib/services/messaging/history'
import { joinOverLink, setPendingJoin, type LinkRequest } from '../src/lib/services/messaging/link'
import { newNonce, sha256Hex, signParts } from '../src/lib/services/messaging/seal'
import { Transcript } from '../src/lib/services/messaging/transcript'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const DAY = 86_400_000
const CHAT = '11111111-2222-4333-8444-555555555555'
const iso = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()
const msg = (i: number, own = false): ChatMessage => ({ id: `m${i}`, chat: CHAT, device: 'd', person: own ? 'me' : 'them', at: iso(i), own, kind: 'text', body: `message ${i}` })
const someone = () => PrivateKey.fromRandom().toPublicKey().toString()

// ── An in-memory MessageBox that lets the test act as the server ─────────────

interface Stored { messageId: string; sender: string; createdAt: string; body: string }

class FakeServer {
  boxes = new Map<string, Stored[]>()
  seq = 0
  box (recipient: string, name: string): Stored[] { return this.boxes.get(`${recipient}|${name}`) ?? [] }
  clientFor (identity: string) {
    return {
      sendMessage: async ({ recipient, messageBox, body }: { recipient: string; messageBox: string; body: string }) => {
        const key = `${recipient}|${messageBox}`
        const list = this.boxes.get(key) ?? []
        list.push({ messageId: `m${++this.seq}`, sender: identity, createdAt: new Date(Date.now() + this.seq).toISOString(), body })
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

/** The server hands `recipient` a message from `sender`, whoever that really was. */
const send = (server: FakeServer, sender: string, recipient: string, box: string, body: unknown) =>
  server.clientFor(sender).sendMessage({ recipient, messageBox: box, body: typeof body === 'string' ? body : JSON.stringify(body) })

const opened: Messenger[] = []
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })

interface DeviceOptions { contacts?: string[]; kv?: MemoryKv; now?: () => number; wrap?: (mb: MessageBoxLike) => MessageBoxLike }

async function device (server: FakeServer, root: PrivateKey, label: string, options: DeviceOptions = {}) {
  const w = root.toPublicKey().toString()
  const client = server.clientFor(w)
  const kv = options.kv ?? new MemoryKv()
  const m = await Messenger.open({
    wallet: new ProtoWallet(root) as any, messageBox: options.wrap ? options.wrap(client) : client, kv, random, deviceLabel: label,
    isContact: p => (options.contacts ?? []).includes(p), now: options.now,
  })
  opened.push(m)
  const me = m.getSnapshot().me!
  return { m, w, kv, d: me.d, me }
}

/** Lets everyone poll until nothing changes (each refresh is one poll of inbox and lobby). */
async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) {
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
}

/** The waiting requests once the snapshot (recomputed on a short timer) has caught up. */
const requestsOf = async (m: Messenger) => { await sleep(80); return m.getSnapshot().requests.map(r => r.id) }

/** Polls until `check` holds (or gives up); false when it never did. */
async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 40) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
  return check()
}

const stored = (m: Messenger, chat: string) => (m as any).transcript.readAll(chat) as Promise<ChatMessage[]>
const totals = (m: Messenger, chat: string) => (m as any).transcript.totals(chat) as { unread: number; count: number }

/** A device certified by the wallet `root`, whose key the test holds: it can sign genuine notes. */
interface Ghost { root: PrivateKey; w: string; key: PrivateKey; desc: DeviceDescriptor }
async function ghost (root = PrivateKey.fromRandom(), label = 'Ghost'): Promise<Ghost> {
  const { key, descriptor } = await loadOrCreateDevice(new MemoryKv(), new ProtoWallet(root) as any, label)
  return { root, w: root.toPublicKey().toString(), key, desc: descriptor }
}

interface Target { w: string; d: string }

/** A signed device-to-device note (`app`) from `g` to `target`'s inbox. */
const note = (g: Ghost, target: Target, data: unknown, ts: number = Date.now()): Wrapper => sealWrapper(g.key, g.desc, target.d, 'app', JSON.stringify(data), ts)
const deliver = (server: FakeServer, sender: string, target: Target, wrapper: unknown) => send(server, sender, target.w, inboxFor(target.d), wrapper)

/** A lobby entry as `Lobby.post` would make it (it is the wire format, so the test spells it out). */
function lobbyBody (key: PrivateKey, dev: DeviceDescriptor, to: string, item: unknown, ts: number = Date.now(), n: string = newNonce()) {
  const i = JSON.stringify(item)
  return { v: 1, dev, i, to, ts, n, sig: signParts(key, ['bsv-browser/messages/lobby/v1', to, sha256Hex(i), String(ts), n]) }
}

/** A `history2` note carrying one planted message for `chat`. */
function plantedHistory (chat: string, persons: string[], body: string, tid = 't1') {
  const at = new Date().toISOString()
  const message: ChatMessage = { id: `planted-${body}`, chat, device: 'dX', person: persons[0], at, own: false, kind: 'text', body }
  return { kind: 'history2', chat, tid, part: 0, of: 1, z: toBase64(packPart({ v: 1, chat, meta: { persons, createdBy: persons[0], createdAt: at }, messages: [message] })) }
}

async function activeChat (server: FakeServer, aliceKey = PrivateKey.fromRandom()) {
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Phone')
  const chat = await alice.m.startChat([bob.w])
  await settle(alice.m, bob.m)
  await bob.m.accept(chat)
  await settle(alice.m, bob.m)
  expect(alice.m.chat(chat)?.state).toBe('active')
  expect(bob.m.chat(chat)?.state).toBe('active')
  return { alice, bob, chat }
}

// ── 1. Forged lobby entries ──────────────────────────────────────────────────

describe('forged lobby entries (a server that picks the sender and the body)', () => {
  const removed = (device: string) => ({ kind: 'removed', device })

  async function pair () {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice1 = await device(server, aliceKey, 'Mac')
    const alice2 = await device(server, aliceKey, 'Phone')
    await settle(alice1.m, alice2.m)
    expect(alice1.m.devicesOf(alice1.w).map(d => d.d).sort()).toEqual([alice1.d, alice2.d].sort())
    return { server, alice1, alice2, sib: await ghost(aliceKey, 'Sibling'), stranger: await ghost() }
  }
  type Ctx = Awaited<ReturnType<typeof pair>>

  const forgeries: Array<[string, (c: Ctx) => { sender: string; body: unknown }]> = [
    ['copies a sibling\'s descriptor but is signed by another key', c => ({ sender: c.alice1.w, body: lobbyBody(PrivateKey.fromRandom(), c.alice2.me, c.alice1.w, removed(c.alice2.d)) })],
    ['is changed after it was signed', c => ({ sender: c.alice1.w, body: { ...lobbyBody(c.sib.key, c.sib.desc, c.alice1.w, { kind: 'hello' }), i: JSON.stringify(removed(c.alice2.d)) } })],
    ['was signed for another recipient', c => ({ sender: c.alice1.w, body: lobbyBody(c.sib.key, c.sib.desc, someone(), removed(c.alice2.d)) })],
    ['is stale (older than 30 days)', c => ({ sender: c.alice1.w, body: lobbyBody(c.sib.key, c.sib.desc, c.alice1.w, removed(c.alice2.d), Date.now() - 31 * DAY) })],
    ['is from the future', c => ({ sender: c.alice1.w, body: lobbyBody(c.sib.key, c.sib.desc, c.alice1.w, removed(c.alice2.d), Date.now() + 3_600_000) })],
    ['has a malformed nonce', c => ({ sender: c.alice1.w, body: lobbyBody(c.sib.key, c.sib.desc, c.alice1.w, removed(c.alice2.d), Date.now(), 'not-a-nonce') })],
    ['is posted as a different sender than the descriptor\'s owner', c => ({ sender: c.stranger.w, body: lobbyBody(c.sib.key, c.sib.desc, c.alice1.w, removed(c.alice2.d)) })],
    ['is genuinely signed, but by a stranger\'s device', c => ({ sender: c.stranger.w, body: lobbyBody(c.stranger.key, c.stranger.desc, c.alice1.w, removed(c.alice2.d)) })],
  ]

  test.each(forgeries)('a removal that %s does not unlink the device', async (_name, make) => {
    const c = await pair()
    const forged = make(c)
    await send(c.server, forged.sender, c.alice1.w, LOBBY_BOX, forged.body)
    await settle(c.alice1.m, c.alice2.m)
    await sleep(60)
    expect(c.alice2.m.getSnapshot().status).toBe('ready')
    expect(c.alice1.m.devicesOf(c.alice1.w).map(d => d.d)).toContain(c.alice2.d)
    expect(c.alice1.m.getSnapshot().devices.map(d => d.d)).toContain(c.alice2.d)
  }, 60_000)

  test('control: the same removal, correctly signed by a certified sibling, is taken', async () => {
    const c = await pair()
    await send(c.server, c.alice1.w, c.alice1.w, LOBBY_BOX, lobbyBody(c.sib.key, c.sib.desc, c.alice1.w, removed(c.alice2.d)))
    await settle(c.alice1.m, c.alice2.m)
    await sleep(60)
    expect(c.alice2.m.getSnapshot().status).toBe('removed')
    expect(c.alice1.m.devicesOf(c.alice1.w).map(d => d.d)).not.toContain(c.alice2.d)
  }, 60_000)

  test('a request replayed under a new message id does not bring a declined chat back', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Phone')
    const chat = await bob.m.startChat([alice.w], 'Hello')
    await alice.m.refresh()
    expect(await requestsOf(alice.m)).toEqual([chat])
    await alice.m.decline(chat)
    expect(alice.m.chat(chat)?.state).toBe('declined')

    // The server keeps Bob's genuine, signed request and serves it again as a new message.
    const original = server.box(alice.w, LOBBY_BOX).find(m => m.sender === bob.w && JSON.parse(JSON.parse(m.body).i).kind === 'request')!
    await send(server, bob.w, alice.w, LOBBY_BOX, original.body)
    await alice.m.refresh()
    await alice.m.refresh()
    expect(alice.m.chat(chat)?.state).toBe('declined')
    expect(await requestsOf(alice.m)).toEqual([])
  }, 60_000)
})

// ── 1. Forged device notes ───────────────────────────────────────────────────

describe('forged device notes (a server that picks the sender and the body)', () => {
  async function pair () {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice1 = await device(server, aliceKey, 'Mac')
    const alice2 = await device(server, aliceKey, 'Phone')
    await settle(alice1.m, alice2.m)
    const chat = newChatId(random)
    const history = plantedHistory(chat, [alice1.w], 'planted')
    return { server, alice1, alice2, chat, history, sib: await ghost(aliceKey, 'Sibling'), stranger: await ghost() }
  }
  type Ctx = Awaited<ReturnType<typeof pair>>

  const forgeries: Array<[string, (c: Ctx) => { sender: string; wrapper: unknown }]> = [
    ['copies a sibling\'s descriptor but is signed by another key', c => ({ sender: c.alice1.w, wrapper: sealWrapper(PrivateKey.fromRandom(), c.alice2.me, c.alice1.d, 'app', JSON.stringify(c.history)) })],
    ['is changed after it was signed', c => ({ sender: c.alice1.w, wrapper: { ...note(c.sib, c.alice1, { kind: 'noop', chat: c.chat }), a: JSON.stringify(c.history) } })],
    ['is stale (older than 30 days)', c => ({ sender: c.alice1.w, wrapper: note(c.sib, c.alice1, c.history, Date.now() - 31 * DAY) })],
    ['was signed for another device\'s inbox', c => ({ sender: c.alice1.w, wrapper: note(c.sib, c.alice2, c.history) })],
    ['is posted as a different sender than the descriptor\'s owner', c => ({ sender: c.stranger.w, wrapper: note(c.sib, c.alice1, c.history) })],
    ['has a malformed nonce', c => ({ sender: c.alice1.w, wrapper: { ...note(c.sib, c.alice1, c.history), n: 'short' } })],
    ['is genuinely signed, but by a stranger\'s device', c => ({ sender: c.stranger.w, wrapper: note(c.stranger, c.alice1, c.history) })],
  ]

  test.each(forgeries)('a history note that %s adds nothing', async (_name, make) => {
    const c = await pair()
    const forged = make(c)
    await deliver(c.server, forged.sender, c.alice1, forged.wrapper)
    await settle(c.alice1.m)
    expect(c.alice1.m.chat(c.chat)).toBeUndefined()
    expect(await stored(c.alice1.m, c.chat)).toEqual([])
  }, 60_000)

  test('control: the same note, correctly signed by a certified sibling, is taken', async () => {
    const c = await pair()
    await deliver(c.server, c.alice1.w, c.alice1, note(c.sib, c.alice1, c.history))
    await settle(c.alice1.m)
    expect(c.alice1.m.chat(c.chat)).toBeDefined()
    expect((await stored(c.alice1.m, c.chat)).map(m => m.body)).toEqual(['planted'])
  }, 60_000)

  test('a genuine note replayed under a new message id is not played twice', async () => {
    const c = await pair()
    const wrapper = note(c.sib, c.alice1, c.history)
    await deliver(c.server, c.alice1.w, c.alice1, wrapper)
    await settle(c.alice1.m)
    expect((await stored(c.alice1.m, c.chat)).length).toBe(1)

    await (c.alice1.m as any).transcript.drop(c.chat)
    expect(await stored(c.alice1.m, c.chat)).toEqual([])
    await deliver(c.server, c.alice1.w, c.alice1, wrapper)
    await settle(c.alice1.m)
    expect(await stored(c.alice1.m, c.chat)).toEqual([])
  }, 60_000)
})

// ── 1 and 4. join-me: who may ask to be added ────────────────────────────────

describe('join-me', () => {
  /** Messages that reached `g`'s inbox: an invitation to it is the sign it was asked in. */
  const invitesTo = (server: FakeServer, g: Ghost) => server.box(g.w, inboxFor(g.desc.d)).length

  test('a forged join-me (a copied descriptor, another key) invites no one; a signed one from an asked person does', async () => {
    const server = new FakeServer()
    const { alice, chat } = await activeChat(server)
    const carol = await ghost()
    await alice.m.addPeople(chat, [carol.w])
    expect(alice.m.chat(chat)?.asked).toContain(carol.w)
    const target = { w: alice.w, d: alice.d }

    await deliver(server, carol.w, target, sealWrapper(PrivateKey.fromRandom(), carol.desc, alice.d, 'app', JSON.stringify({ kind: 'join-me', chat })))
    await alice.m.refresh()
    expect(invitesTo(server, carol)).toBe(0)

    await deliver(server, carol.w, target, note(carol, target, { kind: 'join-me', chat }))
    await alice.m.refresh()
    expect(invitesTo(server, carol)).toBeGreaterThan(0)
  }, 90_000)

  test('a person listed in the chat (from a co-member\'s devices note) but never asked cannot join-me; an asked person can', async () => {
    const server = new FakeServer()
    const { alice, bob, chat } = await activeChat(server)
    const mallory = await ghost()
    const carol = await ghost()

    // Bob adds Mallory on his side and tells the group (a rename shares the member list).
    await bob.m.addPeople(chat, [mallory.w])
    await bob.m.rename(chat, 'Plans')
    await settle(alice.m, bob.m)
    // A member's list can't add people for everyone: only the group's own members count (security
    // audit M1), so Mallory, never in the group, isn't listed on Alice's side at all.
    expect(alice.m.chat(chat)?.persons).not.toContain(mallory.w)
    expect(alice.m.chat(chat)?.asked ?? []).not.toContain(mallory.w)

    const target = { w: alice.w, d: alice.d }
    await deliver(server, mallory.w, target, note(mallory, target, { kind: 'join-me', chat }))
    await alice.m.refresh()
    expect(invitesTo(server, mallory)).toBe(0)

    // Control: someone Alice did ask is invited.
    await alice.m.addPeople(chat, [carol.w])
    await deliver(server, carol.w, target, note(carol, target, { kind: 'join-me', chat }))
    await alice.m.refresh()
    expect(invitesTo(server, carol)).toBeGreaterThan(0)
  }, 90_000)
})

// ── 2. Device certificates ───────────────────────────────────────────────────

describe('device certificates', () => {
  async function fresh (label = 'Mac') {
    const root = PrivateKey.fromRandom()
    const wallet = new ProtoWallet(root)
    const { key, descriptor } = await loadOrCreateDevice(new MemoryKv(), wallet as any, label)
    return { root, wallet, w: root.toPublicKey().toString(), key, descriptor }
  }

  test('a descriptor without a proof of possession, or with one from another key, fails verification', async () => {
    const a = await fresh()
    const { descriptor } = a
    expect(await verifyDescriptor(descriptor)).toBe(true)
    expect(await verifyDescriptor({ ...descriptor, pop: undefined })).toBe(false)
    expect(await verifyDescriptor({ ...descriptor, pop: '' })).toBe(false)
    const other = PrivateKey.fromRandom()
    // Another key signing exactly the fields the device key should have signed.
    expect(await verifyDescriptor({ ...descriptor, pop: signParts(other, ['bsv-browser/messages/device-pop/v1', descriptor.d, descriptor.w, descriptor.label, descriptor.at]) })).toBe(false)
    // Another key's own proof (made for its own key and fields).
    expect(await verifyDescriptor({ ...descriptor, pop: proofOfPossession(other, descriptor.w, descriptor.label, descriptor.at) })).toBe(false)
    // A proof from a sibling device of the same wallet is not this device's.
    const sibling = await loadOrCreateDevice(new MemoryKv(), a.wallet as any, 'Other')
    expect(await verifyDescriptor({ ...descriptor, pop: sibling.descriptor.pop })).toBe(false)
  })

  test('a descriptor whose wallet certificate was signed by another wallet fails verification', async () => {
    const a = await fresh()
    const b = await fresh()
    expect(await verifyDescriptor({ ...a.descriptor, sig: b.descriptor.sig })).toBe(false)
    // B's wallet really certifies A's device key under B's name: valid in itself, and says B, not A.
    const at = new Date().toISOString()
    const claimed = await signDescriptor(b.wallet as any, a.descriptor.d, 'Mac', at, proofOfPossession(a.key, b.w, 'Mac', at))
    expect(await verifyDescriptor(claimed)).toBe(true)
    expect(claimed.w).toBe(b.w)
    expect(await verifyDescriptor({ ...claimed, w: a.w })).toBe(false)
  })

  test('the directory refuses a second descriptor claiming a known device key for a different owner', async () => {
    const a = await fresh()
    const b = await fresh()
    const at = new Date().toISOString()
    const claim = await signDescriptor(b.wallet as any, a.descriptor.d, 'Mac', at, proofOfPossession(a.key, b.w, 'Mac', at))

    // The claim is a valid certificate on its own (a fresh directory takes it) ...
    const elsewhere = new DeviceDirectory(new MemoryKv())
    expect(await elsewhere.learn(claim)).toBe(true)

    // ... but not once the key belongs to someone else.
    const kv = new MemoryKv()
    const directory = new DeviceDirectory(kv)
    expect(await directory.learn(a.descriptor)).toBe(true)
    expect(await directory.learn(claim)).toBe(false)
    expect(directory.get(a.descriptor.d)?.w).toBe(a.w)
    expect(directory.devicesOf(b.w)).toEqual([])

    const reloaded = new DeviceDirectory(kv)
    await reloaded.load()
    expect(reloaded.get(a.descriptor.d)?.w).toBe(a.w)
  })

  test('the directory keeps nothing for a descriptor that does not verify', async () => {
    const a = await fresh()
    const kv = new MemoryKv()
    const directory = new DeviceDirectory(kv)
    expect(await directory.learn({ ...a.descriptor, pop: undefined })).toBe(false)
    expect(await directory.learn({ ...a.descriptor, label: 'Evil' })).toBe(false)
    expect(directory.all()).toEqual([])
    expect(await kv.keys('dir/')).toEqual([])
  })
})

// ── 3. Chat requests from strangers ──────────────────────────────────────────

describe('chat requests', () => {
  test('a stranger who knows a chat id cannot change who is in it or who asked', async () => {
    const server = new FakeServer()
    const { alice, bob, chat } = await activeChat(server)
    const before = alice.m.chat(chat)!
    const mallory = await ghost()
    const eve = someone()

    await send(server, mallory.w, alice.w, LOBBY_BOX, lobbyBody(mallory.key, mallory.desc, alice.w, { kind: 'request', chat, name: 'Pwned', persons: [alice.w, mallory.w, eve] }))
    await alice.m.refresh()
    await alice.m.refresh()
    const after = alice.m.chat(chat)!
    expect(after.persons).toEqual(before.persons)
    expect(after.persons).not.toContain(mallory.w)
    expect(after.inviter).toBe(before.inviter)
    expect(after.createdBy).toBe(before.createdBy)
    expect(after.name).toBe(before.name)
    expect(after.state).toBe('active')
    expect(await requestsOf(alice.m)).toEqual([])
    expect(bob.m.chat(chat)?.persons).toEqual(before.persons)
  }, 90_000)

  test('control: the same stranger asking for a new chat waits in Requests', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const mallory = await ghost()
    const chat = newChatId(random)
    await send(server, mallory.w, alice.w, LOBBY_BOX, lobbyBody(mallory.key, mallory.desc, alice.w, { kind: 'request', chat, persons: [alice.w, mallory.w] }))
    await alice.m.refresh()
    expect(alice.m.chat(chat)?.state).toBe('request')
    expect(alice.m.chat(chat)?.inviter).toBe(mallory.desc.d)
  })
})

// ── 5. Request caps ──────────────────────────────────────────────────────────

describe('request caps', () => {
  test('more than 3 waiting requests from one sender are dropped (the first 3 stay), other senders are unaffected', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Phone')
    const carol = await device(server, PrivateKey.fromRandom(), 'Phone')
    const bobs: string[] = []
    for (let i = 0; i < 6; i++) bobs.push(await bob.m.startChat([alice.w], `from Bob ${i}`))
    const carols = [await carol.m.startChat([alice.w], 'from Carol')]
    await alice.m.refresh()
    const waiting = await requestsOf(alice.m)
    expect(waiting.filter(id => bobs.includes(id)).sort()).toEqual(bobs.slice(0, 3).sort())
    expect(waiting).toContain(carols[0])
    expect(waiting.length).toBe(4)
  }, 60_000)

  test('a declined request no longer counts against the sender', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Phone')
    const first = await bob.m.startChat([alice.w], 'one')
    for (let i = 0; i < 3; i++) await bob.m.startChat([alice.w], `more ${i}`)
    await alice.m.refresh()
    expect((await requestsOf(alice.m)).length).toBe(3)
    await alice.m.decline(first)
    expect((await requestsOf(alice.m)).length).toBe(2)
  }, 60_000)

  test('the waiting list as a whole is capped at 50', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    for (let s = 0; s < 18; s++) {
      const g = await ghost()
      for (let i = 0; i < 3; i++) await send(server, g.w, alice.w, LOBBY_BOX, lobbyBody(g.key, g.desc, alice.w, { kind: 'request', chat: newChatId(random), persons: [alice.w, g.w] }))
    }
    await alice.m.refresh()
    expect((await requestsOf(alice.m)).length).toBe(50)
  }, 90_000)
})

// ── 6. Concurrency in Transcript ─────────────────────────────────────────────

describe('Transcript under concurrent writes', () => {
  const idsOf = (list: Array<{ id: string }>) => list.map(m => m.id)

  async function prepared (existing: number, unloaded: boolean) {
    const kv = new MemoryKv()
    if (existing) {
      const seed = new Transcript<ChatMessage>(kv)
      await seed.open(() => undefined)
      await seed.putMany(CHAT, Array.from({ length: existing }, (_, i) => msg(i)))
    }
    const t = new Transcript<ChatMessage>(kv)
    await t.open(() => undefined)
    if (!unloaded) await t.load(CHAT)
    return { kv, t }
  }

  test.each([
    ['a new chat', 0, true],
    ['an existing chat that is not loaded', 100, true],
    ['an existing chat that is loaded', 100, false],
  ] as const)('parallel putMany and put on %s lose nothing', async (_name, existing, unloaded) => {
    const { kv, t } = await prepared(existing, unloaded)
    const base = 1000
    const ops: Array<Promise<unknown>> = []
    let next = base
    for (let i = 0; i < 40; i++) {
      ops.push(t.putMany(CHAT, [msg(next++), msg(next++)]))
      ops.push(t.put(msg(next++)))
    }
    // Some bulk writes (above the threshold that looks ids up chat-wide) among the small ones.
    for (let i = 0; i < 3; i++) { ops.push(t.putMany(CHAT, Array.from({ length: 40 }, () => msg(next++)))) }
    // And repeats of messages stored already, racing the new ones.
    if (existing) for (let i = 0; i < 10; i++) ops.push(t.putMany(CHAT, [{ ...msg(i), body: `again ${i}` }]))
    await Promise.all(ops)

    const total = existing + (next - base)
    const all = await t.readAll(CHAT)
    expect(all.length).toBe(total)
    expect(new Set(idsOf(all)).size).toBe(total)
    expect(all.map(m => m.at)).toEqual([...all.map(m => m.at)].sort())
    expect(t.totals(CHAT).count).toBe(total)

    // What is on disk agrees (a fresh reader).
    const again = new Transcript<ChatMessage>(kv)
    await again.open(() => undefined)
    expect(again.totals(CHAT).count).toBe(total)
    expect((await again.readAll(CHAT)).length).toBe(total)
  })

  test('parallel writes to several chats do not mix them up', async () => {
    const t = new Transcript<ChatMessage>(new MemoryKv())
    await t.open(() => undefined)
    const chats = ['a', 'b', 'c'].map(x => x.repeat(8) + '-0000-4000-8000-000000000000')
    await Promise.all(chats.flatMap((chat, c) => Array.from({ length: 30 }, (_, i) => t.put({ ...msg(i), id: `${c}-${i}`, chat }))))
    for (const [c, chat] of chats.entries()) {
      const all = await t.readAll(chat)
      expect(all.length).toBe(30)
      expect(all.every(m => m.id.startsWith(`${c}-`))).toBe(true)
      expect(t.totals(chat).count).toBe(30)
    }
  })

  test.each([['loaded', false], ['not loaded', true]] as const)('prune running alongside writes leaves consistent counts (%s)', async (_name, unloaded) => {
    const { kv, t } = await prepared(600, unloaded)
    const cutoff = iso(300)
    const ops: Array<Promise<unknown>> = [t.prune(cutoff)]
    for (let i = 0; i < 10; i++) ops.push(t.putMany(CHAT, Array.from({ length: 10 }, (_, j) => msg(1000 + i * 10 + j))))
    ops.push(t.putMany(CHAT, [msg(450)]))
    await Promise.all(ops)

    const all = await t.readAll(CHAT)
    // m0..m299 are gone; m300..m599 stay; the 100 new ones are in.
    expect(all.length).toBe(400)
    expect(all.every(m => m.at >= cutoff)).toBe(true)
    expect(new Set(idsOf(all)).size).toBe(400)
    expect(t.totals(CHAT).count).toBe(400)
    expect(t.totals(CHAT).last?.id).toBe('m1099')

    const again = new Transcript<ChatMessage>(kv)
    await again.open(() => undefined)
    expect(again.totals(CHAT).count).toBe(400)
    expect((await again.readAll(CHAT)).length).toBe(400)
  })

  test('two people reacting to one message at once, delivered in one poll, are both kept', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Phone')
    const carol = await device(server, PrivateKey.fromRandom(), 'Phone')
    const chat = await alice.m.startChat([bob.w, carol.w])
    await settle(alice.m, bob.m, carol.m)
    await bob.m.accept(chat)
    await carol.m.accept(chat)
    await settle(alice.m, bob.m, carol.m)
    await alice.m.send(chat, 'react to this')
    await alice.m.send(chat, 'and to this')
    await settle(alice.m, bob.m, carol.m)
    const [first, second] = (await stored(alice.m, chat)).map(m => m.id)
    expect(first).toBeDefined()

    await Promise.all([bob.m.react(chat, first, '👍'), carol.m.react(chat, first, '👍'), bob.m.react(chat, second, '🎉'), carol.m.react(chat, second, '❤️')])
    // Alice polls once: all four reactions arrive together and are applied side by side.
    await alice.m.refresh()
    await sleep(300)
    const got = await stored(alice.m, chat)
    expect([...(got.find(m => m.id === first)?.reactions?.['👍'] ?? [])].sort()).toEqual([bob.w, carol.w].sort())
    expect(got.find(m => m.id === second)?.reactions).toEqual({ '🎉': [bob.w], '❤️': [carol.w] })
  }, 120_000)
})

// ── 7. Merging ───────────────────────────────────────────────────────────────

describe('merging copies of a message', () => {
  async function seeded () {
    const t = new Transcript<ChatMessage>(new MemoryKv())
    await t.open(() => undefined)
    await t.putMany(CHAT, [msg(10), msg(20), msg(30)])
    return t
  }

  test('a later copy stamped with a different time keeps the stored time and position', async () => {
    const t = await seeded()
    // Stamped after the newest message (a naive merge would move it to the end).
    await t.putMany(CHAT, [{ ...msg(20), at: iso(40), body: 'edited elsewhere' }])
    expect((await t.readAll(CHAT)).map(m => [m.id, m.at])).toEqual([['m10', iso(10)], ['m20', iso(20)], ['m30', iso(30)]])
    expect(t.totals(CHAT).last?.id).toBe('m30')
    // Stamped before the oldest.
    await t.putMany(CHAT, [{ ...msg(20), at: iso(1) }])
    expect((await t.readAll(CHAT)).map(m => [m.id, m.at])).toEqual([['m10', iso(10)], ['m20', iso(20)], ['m30', iso(30)]])
    expect(t.totals(CHAT).count).toBe(3)
  })

  test('replacing with put keeps the stored time too', async () => {
    const t = await seeded()
    await t.put({ ...msg(10), at: iso(99), body: 'replaced' })
    const all = await t.readAll(CHAT)
    expect(all.map(m => m.id)).toEqual(['m10', 'm20', 'm30'])
    expect(all[0]).toMatchObject({ at: iso(10), body: 'replaced' })
  })

  test('a bulk copy (a history part) keeps stored times however far apart they are', async () => {
    const t = new Transcript<ChatMessage>(new MemoryKv())
    await t.open(() => undefined)
    await t.putMany(CHAT, Array.from({ length: 60 }, (_, i) => msg(i)))
    // The same 60 messages stamped ten days later on another device.
    await t.putMany(CHAT, Array.from({ length: 60 }, (_, i) => ({ ...msg(i), at: iso(i + 10 * 24 * 60) })))
    const all = await t.readAll(CHAT)
    expect(all.length).toBe(60)
    expect(all.map(m => m.at)).toEqual(Array.from({ length: 60 }, (_, i) => iso(i)))
  })

  test('copies fill in what the stored one lacks, and never take away what it has', async () => {
    const t = await seeded()
    await t.putMany(CHAT, [{ ...msg(20), replyTo: 'm10' }])
    expect((await t.find(CHAT, 'm20'))?.replyTo).toBe('m10')
    await t.putMany(CHAT, [{ ...msg(20), replyTo: 'm30', body: 'other' }])
    expect(await t.find(CHAT, 'm20')).toMatchObject({ replyTo: 'm10', body: 'message 20' })
  })

  /** A history part holding one message (as another of my devices sends it), with these reactions. */
  const part = (chat: string, me: string, reactions?: Record<string, string[]>) => packPart({
    v: 1, chat, meta: { persons: [me], createdBy: me, createdAt: iso(0) },
    messages: [{ id: 'x1', chat, device: 'd', person: me, at: iso(5), own: true, kind: 'text', body: 'hello', ...(reactions ? { reactions } : {}) } as ChatMessage],
  })

  test('one of two reactions removed here does not come back from an older copy', async () => {
    const server = new FakeServer()
    const a = await device(server, PrivateKey.fromRandom(), 'Mac')
    const chat = newChatId(random)
    const bob = someone()
    await a.m.importHistory([part(chat, a.w, { '👍': [bob], '❤️': [bob] })])
    await (a.m as any).applyReaction(chat, 'x1', '👍', bob, true)
    expect((await stored(a.m, chat))[0].reactions).toEqual({ '❤️': [bob] })
    await a.m.importHistory([part(chat, a.w, { '👍': [bob], '❤️': [bob] })])
    expect((await stored(a.m, chat))[0].reactions).toEqual({ '❤️': [bob] })
  })

  test('the only reaction removed here does not come back from an older copy', async () => {
    const server = new FakeServer()
    const a = await device(server, PrivateKey.fromRandom(), 'Mac')
    const chat = newChatId(random)
    const bob = someone()
    await a.m.importHistory([part(chat, a.w, { '👍': [bob] })])
    expect((await stored(a.m, chat))[0].reactions).toEqual({ '👍': [bob] })
    await (a.m as any).applyReaction(chat, 'x1', '👍', bob, true)
    expect(Object.keys((await stored(a.m, chat))[0].reactions ?? {})).toEqual([])
    // An older copy of the message, from before the reaction was removed, arrives in a history part.
    await a.m.importHistory([part(chat, a.w, { '👍': [bob] })])
    expect(Object.keys((await stored(a.m, chat))[0].reactions ?? {})).toEqual([])
  })
})

// ── 8. Unread ────────────────────────────────────────────────────────────────

describe('unread', () => {
  test('with no read marker, only other people\'s messages count', async () => {
    const t = new Transcript<ChatMessage>(new MemoryKv())
    await t.open(() => undefined)
    await t.putMany(CHAT, [msg(1, true), msg(2, true), msg(3, false), msg(4, true), msg(5, false)])
    expect(t.totals(CHAT).unread).toBe(2)
    await t.put(msg(6, true))
    expect(t.totals(CHAT).unread).toBe(2)
    await t.put(msg(7, false))
    expect(t.totals(CHAT).unread).toBe(3)
  })

  test('imported history from my own device: what I wrote is never unread, whatever the copy says', async () => {
    const server = new FakeServer()
    const a = await device(server, PrivateKey.fromRandom(), 'Laptop')
    const bob = someone()
    const chat = newChatId(random)
    const base = { chat, device: 'd', kind: 'text' as const }
    const messages: ChatMessage[] = [
      // Mine, but the copy says own:false (it is only the sender's view).
      { ...base, id: 'a1', person: a.w, at: iso(1), own: false, body: 'mine 1' },
      { ...base, id: 'a2', person: a.w, at: iso(2), own: false, body: 'mine 2' },
      { ...base, id: 'b1', person: bob, at: iso(3), own: false, body: 'theirs' },
      // Theirs, but the copy claims own:true.
      { ...base, id: 'b2', person: bob, at: iso(4), own: true, body: 'theirs, claims to be mine' },
    ]
    await a.m.importHistory([packPart({ v: 1, chat, meta: { persons: [a.w, bob], createdBy: a.w, createdAt: iso(0) }, messages })])
    const all = await stored(a.m, chat)
    expect(all.map(m => [m.id, m.own])).toEqual([['a1', true], ['a2', true], ['b1', false], ['b2', false]])
    expect(totals(a.m, chat).unread).toBe(2)
    await sleep(80)
    expect(a.m.getSnapshot().chats.find(c => c.id === chat)?.unread).toBe(2)
  })

  test('imported history made only of my own messages leaves nothing unread', async () => {
    const server = new FakeServer()
    const a = await device(server, PrivateKey.fromRandom(), 'Laptop')
    const chat = newChatId(random)
    const messages: ChatMessage[] = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, chat, device: 'd', person: a.w, at: iso(i), own: true, kind: 'text', body: `note to self ${i}` }))
    await a.m.importHistory([packPart({ v: 1, chat, meta: { persons: [a.w], createdBy: a.w, createdAt: iso(0) }, messages })])
    expect(totals(a.m, chat)).toMatchObject({ unread: 0, count: 5 })
    await sleep(80)
    expect(a.m.getSnapshot().unread).toBe(0)
  })
})

// ── 9. History over the server ───────────────────────────────────────────────

describe('history over the server', () => {
  const noteKind = (body: string): string | undefined => {
    try { const w = JSON.parse(body) as Wrapper; return w.k === 'app' ? JSON.parse(w.a!).kind : undefined } catch { return undefined }
  }
  const historyPart = (body: string): number | undefined => {
    try { const w = JSON.parse(body) as Wrapper; const x = w.k === 'app' ? JSON.parse(w.a!) : undefined; return x?.kind === 'history2' ? x.part : undefined } catch { return undefined }
  }

  async function chatWithHistory (server: FakeServer, count: number) {
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Phone', { contacts: [alice.w] })
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    for (let i = 0; i < 3; i++) await bob.m.send(chat, `live ${i}`)
    await settle(alice.m, bob.m)
    const old: ChatMessage[] = Array.from({ length: count }, (_, i) => ({ id: `old${i}`, chat, device: 'x', person: i % 2 ? alice.w : bob.w, at: iso(i), own: i % 2 === 1, kind: 'text', body: `old ${i}` }))
    await (alice.m as any).transcript.putMany(chat, old)
    return { aliceKey, alice, bob, chat }
  }

  test('lost parts are asked for again after a quiet spell, the copy completes, and a late old part brings no progress back', async () => {
    const server = new FakeServer()
    const { aliceKey, alice, bob, chat } = await chatWithHistory(server, 1200)
    // 1203 messages: four parts (the newest 200, two older runs of 500, the last 3).
    let skew = 0
    let dropping = true
    let asked = 0
    const lost: string[] = []
    const wrap = (mb: MessageBoxLike): MessageBoxLike => ({
      sendMessage: async args => {
        if (args.messageBox === inboxFor(alice.d) && noteKind(args.body) === 'history-more') asked++
        return mb.sendMessage(args)
      },
      // The server loses the two middle parts before the receiver can read them.
      listMessages: async args => {
        const list = await mb.listMessages(args)
        if (!dropping) return list
        const gone = list.filter(m => [1, 2].includes(historyPart(m.body as string) ?? -1))
        if (!gone.length) return list
        for (const m of gone) lost.push(m.body as string)
        await mb.acknowledgeMessage({ messageIds: gone.map(m => m.messageId) })
        return list.filter(m => !gone.includes(m))
      },
      acknowledgeMessage: args => mb.acknowledgeMessage(args),
    })
    const phone = await device(server, aliceKey, 'Phone', { now: () => Date.now() + skew, wrap })
    const everyone = [alice.m, bob.m, phone.m]

    expect(await until(() => phone.m.getSnapshot().incoming?.got === 2, everyone)).toBe(true)
    expect(phone.m.getSnapshot().incoming).toMatchObject({ got: 2, of: 4 })
    expect(lost.length).toBe(2)
    const partial = await stored(phone.m, chat)
    expect(partial.length).toBeLessThan(1203)
    expect(partial.some(m => m.id === 'old700')).toBe(false)

    // Not yet: the sender is given time before it is bothered.
    await settle(...everyone)
    expect(asked).toBe(0)
    expect(phone.m.getSnapshot().incoming).toMatchObject({ got: 2, of: 4 })

    // Three quiet minutes later it asks, and the whole chat comes again.
    dropping = false
    skew = 181_000
    expect(await until(async () => asked > 0 && !phone.m.getSnapshot().incoming && (await stored(phone.m, chat)).length === 1203, everyone, 60)).toBe(true)
    expect(asked).toBe(1)
    expect(phone.m.getSnapshot().incoming).toBeUndefined()
    const complete = await stored(phone.m, chat)
    expect(new Set(complete.map(m => m.id))).toEqual(new Set((await stored(alice.m, chat)).map(m => m.id)))

    // A part of the first transfer turns up late (the server kept a copy): it merges, and shows no progress.
    await send(server, alice.w, alice.w, inboxFor(phone.d), lost[0])
    await phone.m.refresh()
    await sleep(100)
    expect(phone.m.getSnapshot().incoming).toBeUndefined()
    expect((await stored(phone.m, chat)).length).toBe(1203)
  }, 180_000)
})

// ── 10. Linking over a direct link ───────────────────────────────────────────

describe('linking over a direct link', () => {
  test('messages that reach the host during the link end up on the new device, once', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Phone', { contacts: [alice.w] })
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    await bob.m.send(chat, 'before the link')
    await settle(alice.m, bob.m)

    const host = alice.m.linkHost()
    let injected = false
    const join = await joinOverLink({
      w: alice.w,
      label: 'iPhone',
      talk: async request => {
        // The link is up and chats are joined; now a message arrives at the host, before history is read.
        if (request.k === 'hist' && !injected) {
          injected = true
          await bob.m.refresh()
          await bob.m.send(chat, 'during the link')
          await alice.m.refresh()
          expect((await stored(alice.m, chat)).map(m => m.body)).toContain('during the link')
        }
        return host.handle(JSON.parse(JSON.stringify(request)))
      },
    })
    host.close()
    expect(injected).toBe(true)

    setPendingJoin(join)
    const phone = await device(server, aliceKey, 'iPhone')
    // On the new device straight away, without any polling.
    expect((await stored(phone.m, chat)).map(m => m.body)).toEqual(expect.arrayContaining(['before the link', 'during the link']))
    await settle(alice.m, bob.m, phone.m)
    const bodies = (await stored(phone.m, chat)).map(m => m.body)
    expect(bodies.filter(b => b === 'during the link')).toHaveLength(1)
    expect(bodies.filter(b => b === 'before the link')).toHaveLength(1)
  }, 120_000)

  describe('the host refuses', () => {
    const joinRequest = (w: string, key: PrivateKey, label = 'iPhone', at = new Date().toISOString(), pop = proofOfPossession(key, w, label, at)): LinkRequest =>
      ({ k: 'join', w, d: key.toPublicKey().toString(), label, at, pop })
    const reasonOf = (reply: { k: string; reason?: string }) => (reply.k === 'error' ? reply.reason : reply.k)

    test('a join when the host expects another wallet', async () => {
      const server = new FakeServer()
      const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
      const host = alice.m.linkHost(someone())
      await expect(joinOverLink({ w: alice.w, label: 'iPhone', talk: request => host.handle(request) })).rejects.toThrow('not this wallet')
      expect(alice.m.devicesOf(alice.w)).toHaveLength(1)

      // And a joiner naming some other wallet than the host's own.
      const open = alice.m.linkHost()
      const other = PrivateKey.fromRandom()
      expect(reasonOf(await open.handle(joinRequest(someone(), other)))).toBe('not this wallet')
      expect(alice.m.devicesOf(alice.w)).toHaveLength(1)
    }, 60_000)

    test('a join for a device key the host already knows, even with a proof that verifies', async () => {
      const server = new FakeServer()
      const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
      const key = PrivateKey.fromRandom()
      const first = alice.m.linkHost()
      expect((await first.handle(joinRequest(alice.w, key))).k).toBe('joined')
      first.close()
      expect(alice.m.devicesOf(alice.w)).toHaveLength(2)

      const second = alice.m.linkHost()
      expect(reasonOf(await second.handle(joinRequest(alice.w, key, 'Another label')))).toBe('device already known')
      expect(alice.m.devicesOf(alice.w)).toHaveLength(2)
      expect(alice.m.devicesOf(alice.w).find(d => d.d === key.toPublicKey().toString())?.label).toBe('iPhone')
    }, 60_000)

    test('a join for a device the owner unlinked', async () => {
      const server = new FakeServer()
      const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
      const key = PrivateKey.fromRandom()
      await alice.m.removeDevice(key.toPublicKey().toString())
      const host = alice.m.linkHost()
      expect(reasonOf(await host.handle(joinRequest(alice.w, key)))).toBe('device already known')
      expect(alice.m.devicesOf(alice.w)).toHaveLength(1)
    }, 60_000)

    test('a join request whose proof of possession does not verify', async () => {
      const server = new FakeServer()
      const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
      const at = new Date().toISOString()
      const key = PrivateKey.fromRandom()
      const wrong = PrivateKey.fromRandom()
      const bad: Array<[string, LinkRequest]> = [
        ['missing', joinRequest(alice.w, key, 'iPhone', at, '')],
        ['made by another key', joinRequest(alice.w, key, 'iPhone', at, proofOfPossession(wrong, alice.w, 'iPhone', at))],
        ['made for another label', joinRequest(alice.w, key, 'iPhone', at, proofOfPossession(key, alice.w, 'Mac', at))],
        ['made for another wallet', joinRequest(alice.w, key, 'iPhone', at, proofOfPossession(key, someone(), 'iPhone', at))],
        ['made for another time', joinRequest(alice.w, key, 'iPhone', at, proofOfPossession(key, alice.w, 'iPhone', new Date(Date.now() - 1000).toISOString()))],
      ]
      for (const [name, request] of bad) {
        const host = alice.m.linkHost()
        const reply = await host.handle(request)
        expect(reply.k, name).toBe('error')
        expect(alice.m.devicesOf(alice.w), name).toHaveLength(1)
      }
      // Control: the right proof, same request.
      const host = alice.m.linkHost()
      expect((await host.handle(joinRequest(alice.w, key, 'iPhone', at))).k).toBe('joined')
    }, 60_000)
  })
})
