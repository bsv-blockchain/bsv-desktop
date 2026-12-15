/**
 * Messages history at scale (src/lib/services/messaging): paged storage and summaries, the move
 * from one row per message, retention, history bundles, linking a device over a direct link
 * (as Copy to phone / Copy to computer does), and history in a backup.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger, type ChatMessage } from '../src/lib/services/messaging/messenger'
import { MemoryKv, setJson } from '../src/lib/services/messaging/kv'
import { Transcript, PAGE_MAX } from '../src/lib/services/messaging/transcript'
import { packPart, planHistory, unpackPart, RECENT, PART_SIZE } from '../src/lib/services/messaging/history'
import { joinOverLink, setPendingJoin } from '../src/lib/services/messaging/link'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const CHAT = '11111111-2222-4333-8444-555555555555'
const iso = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()
const msg = (i: number, own = false): ChatMessage => ({ id: `m${i}`, chat: CHAT, device: 'd', person: own ? 'me' : 'them', at: iso(i), own, kind: 'text', body: `message ${i}` })

describe('paged storage', () => {
  test('thousands of messages: summaries without history, newest pages first, earlier on demand', async () => {
    const kv = new MemoryKv()
    const t = new Transcript<ChatMessage>(kv)
    await t.open(() => undefined)
    const all = Array.from({ length: 2500 }, (_, i) => msg(i, i % 3 === 0))
    await t.putMany(CHAT, all, iso(2400))
    expect([...kv.data.keys()].filter(k => k.startsWith('page/')).length).toBeGreaterThan(2500 / (PAGE_MAX + 100))

    // Reopened: only the summary is read.
    const again = new Transcript<ChatMessage>(kv)
    await again.open(() => iso(2400))
    expect(again.totals(CHAT).count).toBe(2500)
    expect(again.totals(CHAT).last?.id).toBe('m2499')
    expect(again.totals(CHAT).unread).toBe(all.filter(m => !m.own && m.at > iso(2400)).length)
    expect(again.loadedOf(CHAT)).toEqual([])
    await again.load(CHAT, 100)
    const first = again.loadedOf(CHAT)
    expect(first.length).toBeLessThan(2500)
    expect(first[first.length - 1].id).toBe('m2499')
    while (await again.loadOlder(CHAT)) { /* scroll up */ }
    const loaded = again.loadedOf(CHAT)
    expect(loaded.length).toBe(2500)
    expect(loaded.map(m => m.id)).toEqual(all.map(m => m.id))
  })

  test('merges by id (late and out-of-order copies), and replaces reactions on put', async () => {
    const t = new Transcript<ChatMessage>(new MemoryKv())
    await t.open(() => undefined)
    await t.putMany(CHAT, [msg(10), msg(20), msg(30)])
    // The same message stamped a little later on another device, with a reaction; and an older one.
    await t.putMany(CHAT, [{ ...msg(20), at: iso(25), reactions: { '👍': ['a'] } }, msg(5)])
    await t.load(CHAT)
    expect(t.loadedOf(CHAT).map(m => m.id)).toEqual(['m5', 'm10', 'm20', 'm30'])
    expect(t.loadedOf(CHAT).find(m => m.id === 'm20')?.reactions).toEqual({ '👍': ['a'] })
    await t.put({ ...(await t.find(CHAT, 'm20'))!, reactions: undefined })
    expect((await t.find(CHAT, 'm20'))?.reactions).toBeUndefined()
  })

  test('moves history stored one row per message into pages', async () => {
    const kv = new MemoryKv()
    for (let i = 0; i < 50; i++) await setJson(kv, `msg/${CHAT}/m${i}`, msg(i))
    const t = new Transcript<ChatMessage>(kv)
    await t.open(() => undefined)
    expect(await kv.keys('msg/')).toEqual([])
    expect(t.totals(CHAT).count).toBe(50)
    await t.load(CHAT)
    expect(t.loadedOf(CHAT).length).toBe(50)
  })

  test('retention drops what is older than the cutoff', async () => {
    const t = new Transcript<ChatMessage>(new MemoryKv())
    await t.open(() => undefined)
    await t.putMany(CHAT, Array.from({ length: 1000 }, (_, i) => msg(i)))
    expect(await t.prune(iso(600))).toBe(600)
    await t.load(CHAT, 100000)
    expect(t.loadedOf(CHAT)[0].id).toBe('m600')
    expect(t.totals(CHAT).count).toBe(400)
  })
})

describe('history bundles', () => {
  test('two passes: the newest of every chat first, then older runs', () => {
    const plan = planHistory([{ chat: 'a', count: 1300 }, { chat: 'b', count: 50 }])
    expect(plan.slice(0, 2)).toEqual([{ chat: 'a', from: 1300 - RECENT, to: 1300 }, { chat: 'b', from: 0, to: 50 }])
    expect(plan.slice(2)).toEqual([{ chat: 'a', from: 1300 - RECENT - PART_SIZE, to: 1300 - RECENT }, { chat: 'a', from: 100, to: 600 }, { chat: 'a', from: 0, to: 100 }])
  })

  test('parts compress, survive the round trip, and refuse garbage', () => {
    const messages = Array.from({ length: PART_SIZE }, (_, i) => msg(i))
    const z = packPart({ v: 1, chat: CHAT, meta: { persons: [], createdBy: 'x', createdAt: iso(0) }, messages })
    expect(z.length).toBeLessThan(JSON.stringify(messages).length / 4)
    expect(unpackPart<ChatMessage>(z)?.messages.length).toBe(PART_SIZE)
    expect(unpackPart(new Uint8Array([1, 2, 3]))).toBeUndefined()
  })
})

// ── Devices: over a direct link, and from a backup ──────────────────────────

class FakeServer {
  boxes = new Map<string, Array<{ messageId: string; sender: string; createdAt: string; body: string }>>()
  seq = 0
  sent = 0
  clientFor (identity: string) {
    return {
      sendMessage: async ({ recipient, messageBox, body }: { recipient: string; messageBox: string; body: string }) => {
        this.sent++
        const key = `${recipient}|${messageBox}`
        const list = this.boxes.get(key) ?? []
        // The real server names it createdAt.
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

const opened: Messenger[] = []
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = [], kv = new MemoryKv()) {
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: new ProtoWallet(root) as any, messageBox: server.clientFor(w), kv, random, deviceLabel: label, isContact: p => contacts.includes(p) })
  opened.push(m)
  return { m, w, kv }
}

async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) {
    for (const m of ms) await m.refresh()
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

async function chatWithHistory (server: FakeServer, count: number) {
  const aliceKey = PrivateKey.fromRandom()
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Phone', [alice.w])
  const chat = await alice.m.startChat([bob.w])
  await settle(alice.m, bob.m)
  for (let i = 0; i < 3; i++) await bob.m.send(chat, `live ${i}`)
  await settle(alice.m, bob.m)
  // Lots of older history, put straight into Alice's store.
  const old: ChatMessage[] = Array.from({ length: count }, (_, i) => ({ id: `old${i}`, chat, device: 'x', person: i % 2 ? alice.w : bob.w, at: iso(i), own: i % 2 === 1, kind: 'text', body: `old ${i}` }))
  await (alice.m as any).transcript.putMany(chat, old)
  return { aliceKey, alice, bob, chat }
}

describe('a new device', () => {
  test('joins every chat over a direct link and brings the history, without the server carrying it', async () => {
    const server = new FakeServer()
    const { aliceKey, alice, bob, chat } = await chatWithHistory(server, 1200)

    const host = alice.m.linkHost()
    const sentBefore = server.sent
    const progress: string[] = []
    const join = await joinOverLink({ w: alice.w, label: 'iPhone', talk: request => host.handle(JSON.parse(JSON.stringify(request))), onProgress: p => progress.push(p.stage) })
    host.close()
    expect(join.joined).toEqual([chat])
    expect(join.parts.length).toBe(planHistory([{ chat, count: 1203 }]).length)
    expect(progress).toContain('history')
    // Over the server: the group's commit to Bob and the devices note, not the history.
    expect(server.sent - sentBefore).toBeLessThan(10)

    setPendingJoin(join)
    const phone = await device(server, aliceKey, 'iPhone')
    expect(phone.m.chat(chat)?.state).toBe('active')
    await settle(alice.m, bob.m, phone.m)
    const ids = (await (phone.m as any).transcript.readAll(chat) as ChatMessage[]).map(m => m.id)
    expect(ids.length).toBe(1203)
    expect(phone.m.getSnapshot().devices.map(d => d.label).sort()).toEqual(['Mac', 'iPhone'])

    // Live: Bob writes, both of Alice's devices get it; the phone writes, Bob gets it once.
    await bob.m.send(chat, 'to both')
    await settle(alice.m, bob.m, phone.m)
    expect(phone.m.messagesOf(chat).some(m => m.body === 'to both')).toBe(true)
    expect(alice.m.messagesOf(chat).some(m => m.body === 'to both')).toBe(true)
    await phone.m.send(chat, 'from the phone')
    await settle(alice.m, bob.m, phone.m)
    expect(bob.m.messagesOf(chat).filter(m => m.body === 'from the phone').length).toBe(1)
    expect(bob.m.getSnapshot().chats[0].others).toEqual([alice.w])
  }, 120_000)

  test('history from a backup merges into a device that has none', async () => {
    const server = new FakeServer()
    const { aliceKey, alice, chat } = await chatWithHistory(server, 300)
    const parts = await alice.m.exportHistory()
    const fresh = await device(server, aliceKey, 'Laptop')
    expect(await fresh.m.importHistory(parts)).toBe(parts.length)
    expect(await fresh.m.importHistory(parts)).toBe(parts.length)
    const all = await (fresh.m as any).transcript.readAll(chat) as ChatMessage[]
    expect(all.length).toBe(303)
    expect(new Set(all.map(m => m.id)).size).toBe(303)
    expect(fresh.m.chat(chat)?.state).toBe('waiting')
  }, 60_000)
})
