/**
 * Messages' core (src/lib/services/messaging): real MLS (@bsv/group-messaging) between real
 * wallets, over an in-memory MessageBox that authenticates senders like the real one.
 *
 * Covers: a request from a stranger, accepting it, chatting both ways; a contact's request
 * accepted at once; a second device of the same profile linked in with the history; people shown
 * once whatever their devices; payment cards; reactions; leaving; storage encrypted at rest; a
 * device's certificate checked against the sender.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger } from '../src/lib/services/messaging/messenger'
import { MemoryKv, fromUtf8 } from '../src/lib/services/messaging/kv'
import { verifyDescriptor, loadOrCreateDevice } from '../src/lib/services/messaging/device'
import { sanitizeItem } from '../src/lib/services/messaging/lobby'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))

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

const opened: Messenger[] = []
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = [], kv = new MemoryKv()) {
  const wallet = new ProtoWallet(root)
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: wallet as any, messageBox: server.clientFor(w), kv, random, deviceLabel: label, isContact: p => contacts.includes(p) })
  opened.push(m)
  return { m, w, kv }
}

/** Polls until `check` holds (or gives up after about 20 s); returns whether it did. */
async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 400) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return check()
}

/** Lets everyone poll until nothing changes (each refresh is one poll of inbox and lobby). */
async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) {
    for (const m of ms) await m.refresh()
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

describe('Messages between two people', () => {
  test('a stranger\'s request waits; accepted, both can write', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'iPhone')

    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    expect(bob.m.getSnapshot().requests.map(r => r.id)).toEqual([chat])
    expect(bob.m.getSnapshot().chats).toEqual([])

    await bob.m.accept(chat)
    await settle(alice.m, bob.m)
    expect(alice.m.chat(chat)?.state).toBe('active')
    expect(bob.m.chat(chat)?.state).toBe('active')

    await alice.m.send(chat, 'hi Bob')
    await settle(alice.m, bob.m)
    expect(bob.m.messagesOf(chat).map(x => [x.body, x.person, x.own])).toEqual([['hi Bob', alice.w, false]])
    expect(bob.m.getSnapshot().unread).toBe(1)

    await bob.m.send(chat, 'hi Alice', bob.m.messagesOf(chat)[0].id)
    await settle(alice.m, bob.m)
    const got = alice.m.messagesOf(chat)
    expect(got.map(x => x.body)).toEqual(['hi Bob', 'hi Alice'])
    expect(got[1].replyTo).toBe(got[0].id)
    expect(got[0].own).toBe(true)
  }, 60_000)

  test('a contact\'s request goes straight in; reactions and payment cards', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'iPhone', [aliceKey.toPublicKey().toString()])

    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    expect(bob.m.getSnapshot().requests).toEqual([])
    expect(bob.m.chat(chat)?.state).toBe('active')

    await alice.m.sendPayment(chat, { sats: 1000, txid: 'ab'.repeat(32), to: bob.w }, 'Paid 1,000 sats')
    await settle(alice.m, bob.m)
    const card = bob.m.messagesOf(chat)[0]
    expect(card.kind).toBe('payment')
    expect(card.payment).toEqual({ sats: 1000, txid: 'ab'.repeat(32), to: bob.w })

    await bob.m.react(chat, card.id, '🎉')
    await settle(alice.m, bob.m)
    expect(alice.m.messagesOf(chat)[0].reactions).toEqual({ '🎉': [bob.w] })
  }, 60_000)
})

describe('linked devices', () => {
  test('a second device of the same profile joins every chat with its history; others see one person', async () => {
    const server = new FakeServer()
    const bobKey = PrivateKey.fromRandom()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob1 = await device(server, bobKey, 'iPhone')
    const chat = await alice.m.startChat([bob1.w])
    await settle(alice.m, bob1.m)
    await bob1.m.accept(chat)
    await settle(alice.m, bob1.m)
    await alice.m.send(chat, 'before the Mac')
    await settle(alice.m, bob1.m)

    // Bob opens Messages on a second device (same wallet, e.g. after Copy to computer).
    const bob2 = await device(server, bobKey, 'Mac')
    // Wait for what is expected (a fixed number of rounds is too few when the machine is busy).
    expect(await until(() => bob2.m.chat(chat)?.state === 'active' && bob2.m.messagesOf(chat).some(x => x.body === 'before the Mac'), [alice.m, bob1.m, bob2.m])).toBe(true)
    await settle(alice.m, bob1.m, bob2.m)
    expect(bob2.m.chat(chat)?.state).toBe('active')
    expect(bob2.m.messagesOf(chat).map(x => x.body)).toContain('before the Mac')

    // New messages reach both of Bob's devices; what one sends, the other shows as his own.
    await alice.m.send(chat, 'after')
    expect(await until(() => [bob1, bob2].every(d => d.m.messagesOf(chat).some(x => x.body === 'after')), [alice.m, bob1.m, bob2.m])).toBe(true)
    await settle(alice.m, bob1.m, bob2.m)
    expect(bob1.m.messagesOf(chat).map(x => x.body)).toContain('after')
    expect(bob2.m.messagesOf(chat).map(x => x.body)).toContain('after')
    await bob2.m.send(chat, 'from the Mac')
    expect(await until(() => bob1.m.messagesOf(chat).some(x => x.body === 'from the Mac') && alice.m.messagesOf(chat).some(x => x.body === 'from the Mac'), [alice.m, bob1.m, bob2.m])).toBe(true)
    await settle(alice.m, bob1.m, bob2.m)
    expect(bob1.m.messagesOf(chat).find(x => x.body === 'from the Mac')?.own).toBe(true)
    expect(alice.m.messagesOf(chat).find(x => x.body === 'from the Mac')?.person).toBe(bob1.w)

    // One person, two devices.
    expect(alice.m.chat(chat)?.persons.filter(p => p === bob1.w)).toHaveLength(1)
    expect(alice.m.devicesOf(bob1.w).map(d => d.label).sort()).toEqual(['Mac', 'iPhone'])
    expect(bob1.m.getSnapshot().devices).toHaveLength(2)
  }, 90_000)

  test('leaving on one device leaves on all of that profile\'s devices', async () => {
    const server = new FakeServer()
    const bobKey = PrivateKey.fromRandom()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob1 = await device(server, bobKey, 'iPhone', [])
    const chat = await alice.m.startChat([bob1.w])
    await settle(alice.m, bob1.m)
    await bob1.m.accept(chat)
    await settle(alice.m, bob1.m)
    const bob2 = await device(server, bobKey, 'Mac')
    await settle(alice.m, bob1.m, bob2.m)
    expect(bob2.m.chat(chat)?.state).toBe('active')

    await bob1.m.leave(chat)
    await settle(alice.m, bob1.m, bob2.m)
    expect(bob2.m.chat(chat)?.state).toBe('left')
    expect(alice.m.chat(chat)?.persons).not.toContain(bob1.w)
  }, 90_000)
})

describe('storage and certificates', () => {
  test('nothing readable at rest', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'iPhone')
    const chat = await alice.m.startChat([bob.w], 'Secret plans')
    await settle(alice.m, bob.m)
    await bob.m.accept(chat)
    await settle(alice.m, bob.m)
    await alice.m.send(chat, 'the treasure is under the oak')
    await settle(alice.m, bob.m)
    for (const kv of [alice.kv, bob.kv]) {
      for (const value of kv.data.values()) {
        const text = fromUtf8(value)
        expect(text).not.toContain('treasure')
        expect(text).not.toContain('Secret plans')
      }
    }
  }, 60_000)

  test('a device certificate is checked: another wallet can\'t claim it', async () => {
    const root = PrivateKey.fromRandom()
    const { descriptor } = await loadOrCreateDevice(new MemoryKv(), new ProtoWallet(root) as any, 'Mac')
    expect(await verifyDescriptor(descriptor)).toBe(true)
    expect(await verifyDescriptor({ ...descriptor, w: PrivateKey.fromRandom().toPublicKey().toString() })).toBe(false)
    expect(await verifyDescriptor({ ...descriptor, label: 'Evil' })).toBe(false)
  })

  test('lobby items are checked field by field', () => {
    expect(sanitizeItem({ kind: 'request', chat: '0b1e9a7c-1c2d-4e5f-8a9b-0c1d2e3f4a5b', persons: ['nope'] })).toBe(null)
    expect(sanitizeItem({ kind: 'bogus' })).toBe(null)
    expect(sanitizeItem({ kind: 'hello', extra: 1 })).toEqual({ kind: 'hello' })
  })
})
