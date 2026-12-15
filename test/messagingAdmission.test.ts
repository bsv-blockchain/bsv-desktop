/**
 * Two devices of one person letting the same newcomer in (src/lib/services/messaging/messenger.ts).
 *
 * A link's knock lands in the inbox of every device of the link's maker, and "add me to this
 * channel" reaches every member device. Each used to act, so the newcomer was invited twice and
 * answered both. Now one device acts at once (the lowest key of the maker's devices; for a channel,
 * the creator's devices first, then the lister's, then admins', lowest key first), the others look
 * again after a while, and a joiner answers one invitation per chat and turns the rest down.
 *
 * The tests count the invitations each device sends (`client.invites.send`) and the answers a joiner
 * gives (`invitations.accept`), with two real devices of Alice and real MLS.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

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

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = []) {
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: new ProtoWallet(root) as any, messageBox: server.clientFor(w), kv: new MemoryKv(), random, deviceLabel: label, isContact: p => contacts.includes(p) })
  opened.push(m)
  return { m, w, d: m.getSnapshot().me!.d }
}
type Dev = Awaited<ReturnType<typeof device>>

async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 400) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
  return check()
}
async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) { for (const m of ms) await m.refresh(); await sleep(40) }
}

/** Counts the invitations a device sends, as [chat, invited device]. */
function countInvites (d: Dev) {
  const sent: Array<[string, string]> = []
  const invites = (d.m as any).client.invites
  const send = invites.send.bind(invites)
  invites.send = async (device: string, opts: { chatName?: string }) => { sent.push([opts.chatName ?? '', device]); return send(device, opts) }
  return sent
}
/** Counts the invitations a device answers with yes. */
function countAnswers (d: Dev) {
  const accepted: string[] = []
  const inv = (d.m as any).invitations
  const accept = inv.accept.bind(inv)
  inv.accept = async (id: string) => { accepted.push(id); return accept(id) }
  return accepted
}
const membersOf = async (d: Dev, chat: string): Promise<string[]> => ((await (await (d.m as any).client.getGroup(chat))?.info())?.members ?? []).map((m: any) => m.identityKey)

/** Alice on two devices with a workspace and #general; Bob (her contact) in them. */
async function aliceOnTwoDevices () {
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const A = aliceKey.toPublicKey().toString()
  const mac = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [A])
  const ws = await mac.m.createWorkspace('Babbage')
  const general = mac.m.chat(ws)!.x!.defaults![0]
  const dev = await mac.m.createChannel(ws, 'dev')
  await mac.m.addPeople(ws, [bob.w])
  expect(await until(() => bob.m.chat(ws)?.state === 'active' && bob.m.chat(general)?.state === 'active', [mac.m, bob.m])).toBe(true)
  const laptop = await device(server, aliceKey, 'Laptop')
  const all = [mac.m, bob.m, laptop.m]
  expect(await until(async () => [ws, general, dev].every(c => laptop.m.chat(c)?.state === 'active') && (await membersOf(laptop, dev)).length === 2, all)).toBe(true)
  await settle(...all)
  return { server, aliceKey, A, mac, laptop, bob, ws, general, dev, all }
}

describe('two devices of one person letting someone in', () => {
  test('an invite link\'s knock reaches both of the maker\'s devices; one invites, the newcomer joins once', async () => {
    const { server, mac, laptop, bob, ws, all } = await aliceOnTwoDevices()
    const sentByMac = countInvites(mac)
    const sentByLaptop = countInvites(laptop)
    const link = await mac.m.createInviteLink(ws)
    expect(await until(() => laptop.m.chat(ws)!.links!.length === 1, all)).toBe(true)
    const dave = await device(server, PrivateKey.fromRandom(), 'Mac')
    const answers = countAnswers(dave)
    await dave.m.joinWithLink(link)
    expect(await until(() => dave.m.chat(ws)?.state === 'active', [...all, dave.m])).toBe(true)
    await settle(...all, dave.m)
    const toDave = [...sentByMac, ...sentByLaptop].filter(([chat, d]) => chat === ws && d === dave.d)
    expect(toDave.length).toBe(1)
    // One answer for the workspace, and one for #general (a default channel he then joins by himself).
    expect(await until(() => dave.m.chat(mac.m.chat(ws)!.x!.defaults![0])?.state === 'active', [...all, dave.m])).toBe(true)
    await settle(...all, dave.m)
    expect(answers.length).toBe(dave.m.getSnapshot().chats.length)
    expect(answers.length).toBe(2)
    const members = await membersOf(mac, ws)
    expect(members.filter(d => d === dave.d).length).toBe(1)
    expect(members.length).toBe(4)
    expect(laptop.m.chat(ws)!.persons).toContain(dave.w)
    expect(bob.m.chat(ws)!.persons).toContain(dave.w)
  }, 240_000)

  test('a request to join an open channel, answered by both of the creator\'s devices: one invites, the joiner joins once', async () => {
    const { mac, laptop, bob, dev, all } = await aliceOnTwoDevices()
    const sentByMac = countInvites(mac)
    const sentByLaptop = countInvites(laptop)
    const answers = countAnswers(bob)
    await bob.m.joinChannel(dev)
    expect(await until(() => bob.m.chat(dev)?.state === 'active', all)).toBe(true)
    await settle(...all)
    expect([...sentByMac, ...sentByLaptop].filter(([chat, d]) => chat === dev && d === bob.d).length).toBe(1)
    expect(answers.length).toBe(1)
    const members = await membersOf(mac, dev)
    expect(members.filter(d => d === bob.d).length).toBe(1)
    expect(members.length).toBe(3)
  }, 240_000)

  test('a joiner that is invited by two devices at once answers one invitation and turns the other down', async () => {
    const { mac, laptop, bob, ws, dev, all } = await aliceOnTwoDevices()
    const answers = countAnswers(bob)
    // Bob is waiting to join #dev (as `joinChannel` leaves him), without asking anyone.
    await (bob.m as any).saveChat({ id: dev, name: 'dev', persons: [bob.w], createdBy: mac.w, state: 'joining', createdAt: new Date().toISOString(), space: { kind: 'channel', ws } })
    await Promise.all([(mac.m as any).invite(dev, bob.d), (laptop.m as any).invite(dev, bob.d)])
    expect(await until(() => bob.m.chat(dev)?.state === 'active', all)).toBe(true)
    await settle(...all)
    expect(answers.length).toBe(1)
    expect((await membersOf(mac, dev)).filter(d => d === bob.d).length).toBe(1)
    expect(await membersOf(bob, dev)).toHaveLength(3)
  }, 240_000)

  test('an invitation for a chat that is already set up here is turned down, not answered', async () => {
    const { mac, laptop, bob, general, all } = await aliceOnTwoDevices()
    const answers = countAnswers(bob)
    const before = (await membersOf(bob, general)).length
    // Bob is in #general already; a late second invitation (a copy from another device) changes nothing.
    ;(laptop.m as any).invitedAt.clear()
    await (laptop.m as any).client.invites.send(bob.d, { chatName: general })
    await settle(...all)
    expect(answers.length).toBe(0)
    expect((await membersOf(bob, general)).length).toBe(before)
    expect(mac.m.chat(general)?.state).toBe('active')
  }, 240_000)
})
