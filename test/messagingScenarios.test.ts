/**
 * Multi-device scenarios for the end-to-end encrypted Messages core (src/lib/services/messaging/),
 * with real MLS between real ProtoWallets over an in-memory MessageBox. Several people, and a second
 * device for some of them, go through whole stories rather than single rules.
 *
 * Covers: joining a workspace (by identifier, by link, by link with approval, with the person who
 * brought them in away from the creator), channels (open, private, archived, leaving and joining
 * again), leaving, permissions (admins only, forged hidden messages, who may delete), several
 * workspaces at once, and the same person's second device through all of it.
 *
 * Bugs these stories found are fixed, and each keeps a `Regression:` comment saying what went wrong.
 * A newly found bug goes in as `test.fails` with such a comment until it's fixed. Waits are polls
 * (`until`), never fixed sleeps, except where the story is that nothing happens (`quiet`).
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { Messenger } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { sharedSpaces } from '../src/lib/services/messaging/spaces'
import { sha256Hex } from '../src/lib/services/messaging/seal'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// ── Harness ──────────────────────────────────────────────────────────────────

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

interface Dev { m: Messenger; w: string; d: string; kv: MemoryKv; root: PrivateKey; label: string; contacts: string[]; off: boolean; notes: Array<{ chat: string; person: string; title?: string }> }

const opened: Messenger[] = []
/** Devices of a world built once for a whole describe (see `beforeAll`): not closed after each test. */
const kept: Messenger[] = []
let keeping = false
let errors: Error[] = []
/**
 * Errors the core reports, except what is noise in these stories: failed deliveries (kept and retried
 * by design: a member only just added may miss one at first), and the races of two devices acting on
 * one membership change ("No chat", "is not a member of this group", a message from the epoch before a
 * commit). Each story checks what people see instead; none of these showed up as anything visible.
 */
const hardErrors = () => errors.filter(e => e.name !== 'BroadcastError' && e.name !== 'WelcomeDeliveryError'
  && !/^No chat |is not a member of this group|cannot be processed at epoch/.test(e.message))
beforeEach(() => { errors = [] })
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })

async function open (server: FakeServer, dev: Pick<Dev, 'root' | 'label' | 'contacts' | 'kv' | 'notes'>): Promise<Messenger> {
  const w = dev.root.toPublicKey().toString()
  const m = await Messenger.open({
    wallet: new ProtoWallet(dev.root) as any, messageBox: server.clientFor(w), kv: dev.kv, random, deviceLabel: dev.label,
    isContact: p => dev.contacts.includes(p), onError: e => errors.push(e),
    onNotify: n => dev.notes.push({ chat: n.chat, person: n.person, title: n.title }),
  })
  ;(keeping ? kept : opened).push(m)
  return m
}

/** One device of a person. `contacts`: people whose invitations this person accepts straight away (kept by reference). */
async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = []): Promise<Dev> {
  const dev = { root, label, contacts, kv: new MemoryKv(), off: false, notes: [] as Dev['notes'] }
  const m = await open(server, dev)
  return { ...dev, m, w: root.toPublicKey().toString(), d: m.getSnapshot().me!.d }
}
/** A new person on their first device. */
const person = (server: FakeServer, label: string, contacts: string[] = []) => device(server, PrivateKey.fromRandom(), label, contacts)
/** The same person on another device. */
const sibling = (server: FakeServer, of: Dev, label: string) => device(server, of.root, label, of.contacts)

/** Closes a device (it stays closed until `back`); its mailbox keeps filling. */
async function offline (dev: Dev) { dev.off = true; await dev.m.close() }
/** Opens a closed device again over its own storage. */
async function back (server: FakeServer, dev: Dev) { dev.m = await open(server, dev); dev.off = false }

/** Polls until `check` holds (or the time runs out); returns whether it did. Closed devices aren't polled. */
async function until (check: () => boolean | Promise<boolean>, devs: Dev[], ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    if (await check()) return true
    if (Date.now() > end) return false
    for (const d of devs) if (!d.off) await d.m.refresh()
    await sleep(40)
  }
}
async function ok (check: () => boolean | Promise<boolean>, devs: Dev[], what: string, ms?: number) {
  expect(await until(check, devs, ms), what).toBe(true)
}
/** For stories where nothing should happen: polls everyone for `ms`. */
async function quiet (devs: Dev[], ms = 3000) {
  const end = Date.now() + ms
  while (Date.now() < end) { for (const d of devs) if (!d.off) await d.m.refresh(); await sleep(40) }
}

/** The group's content, as a member's device would send it (a forgery when it shouldn't be allowed). */
async function forge (m: Messenger, chat: string, type: string, extra: Record<string, unknown> = {}) {
  const group = await (m as any).client.getGroup(chat)
  return await group.sendContent({ v: 1, type, body: '', extra }) as string
}

/** The device keys in a chat's group, as this device sees the group. */
const devicesIn = async (d: Dev, chat: string): Promise<string[]> => ((await (await (d.m as any).client.getGroup(chat))?.info())?.members ?? []).map((m: any) => m.identityKey)
const hasGroup = async (d: Dev, chat: string) => !!(await (d.m as any).client.getGroup(chat))
const state = (d: Dev, chat: string) => d.m.chat(chat)?.state
const active = (d: Dev, ...chats: string[]) => chats.every(c => state(d, c) === 'active')
const persons = (d: Dev, chat: string) => [...(d.m.chat(chat)?.persons ?? [])].sort()
const sorted = (...ws: string[]) => [...ws].sort()
const bodies = (d: Dev, chat: string) => d.m.messagesOf(chat).map(m => m.body)
const channelIds = (d: Dev, ws: string) => d.m.channelsOf(ws).map(c => c.id).sort()
/** The directory without what is only one device's view (joined, members) and without `at`, which two devices of one admin can stamp differently for the same revision. */
const listing = (d: Dev, ws: string) => d.m.channelDirectory(ws).map(({ joined: _j, members: _m, at: _a, ...e }) => e)
const snap = (d: Dev) => d.m.getSnapshot()

/**
 * As if ten minutes had passed on these devices. Within ten minutes a device turns down a second
 * invitation to a chat it answered one for (`answeredFor`) and doesn't invite the same device again
 * (`invitedAt`, `readdedAt`), which is meant for lost messages but also stops a quick return.
 */
const tenMinutesLater = (...ds: Dev[]) => { for (const d of ds) for (const k of ['answeredFor', 'invitedAt', 'readdedAt']) (d.m as any)[k].clear() }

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
/**
 * Makes the waits for "another member answers later" (RECHECK_MS, 90 s per rank, messenger.ts) 1/300
 * as long on this device, so the story fits in a test. The order of who acts is untouched.
 */
function hurry (d: Dev) {
  ;(d.m as any).later = (ms: number, fn: () => Promise<void>) => { setTimeout(() => { void fn().catch(e => errors.push(e)) }, Math.max(20, ms / 300)) }
}

interface Team { server: FakeServer; alice: Dev; bob: Dev; carol: Dev; ws: string; general: string; all: Dev[] }

/** Alice's workspace "Babbage" with Bob and Carol (contacts of Alice) in it and in #general. */
async function team (): Promise<Team> {
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const A = aliceKey.toPublicKey().toString()
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await person(server, 'Pixel', [A])
  const carol = await person(server, 'iPhone', [A])
  const ws = await alice.m.createWorkspace('Babbage')
  const general = alice.m.chat(ws)!.x!.defaults![0]
  await alice.m.addPeople(ws, [bob.w, carol.w])
  const all = [alice, bob, carol]
  await ok(() => [bob, carol].every(d => active(d, ws, general)) && persons(alice, general).length === 3
    && [bob, carol].every(d => d.m.devicesOf(alice.w).length > 0 && d.m.devicesOf(bob.w).length > 0 && d.m.devicesOf(carol.w).length > 0), all, 'the team is in the workspace and #general')
  await quiet(all, 500)
  return { server, alice, bob, carol, ws, general, all }
}

/** Everyone in `devs` has this person's chat of `chat` with exactly these people. */
const samePersons = (devs: Dev[], chat: string, who: string[]) => devs.every(d => persons(d, chat).join() === sorted(...who).join())

// ── 1. Joining a workspace ───────────────────────────────────────────────────

describe('joining by identifier (an invitation in Requests)', () => {
  test('a stranger sees the invitation in Requests, accepts it much later, and lands in the workspace and #general; everyone agrees who is in', async () => {
    const t = await team()
    const dave = await person(t.server, 'Mac')
    await t.alice.m.addPeople(t.ws, [dave.w])
    await ok(() => snap(dave).requests.some(r => r.id === t.ws), [...t.all, dave], 'the invitation reaches Requests')
    expect(snap(dave).requests.find(r => r.id === t.ws)).toMatchObject({ kind: 'workspace', state: 'request' })
    expect(snap(dave).chats).toEqual([])
    // Not accepted yet: he isn't in anything, and Alice sees him as invited, not joined.
    await quiet([...t.all, dave], 2500)
    expect(dave.m.chat(t.general)).toBeUndefined()
    expect(snap(dave).requests.length).toBe(1)
    expect((await t.alice.m.memberDetails(t.ws)).find(p => p.person === dave.w)).toMatchObject({ joined: false })

    await dave.m.accept(t.ws)
    await ok(() => active(dave, t.ws, t.general), [...t.all, dave], 'he is in the workspace and #general')
    await ok(() => samePersons([...t.all, dave], t.ws, [t.alice.w, t.bob.w, t.carol.w, dave.w]) && samePersons([...t.all, dave], t.general, [t.alice.w, t.bob.w, t.carol.w, dave.w]), [...t.all, dave], 'every device lists the same people')
    expect(snap(dave).requests).toEqual([])
    expect((await t.alice.m.memberDetails(t.ws)).find(p => p.person === dave.w)).toMatchObject({ joined: true })
    await dave.m.send(t.general, 'hi all, late as usual')
    await ok(() => t.all.every(d => bodies(d, t.general).includes('hi all, late as usual')), [...t.all, dave], 'his first message reaches everyone')
    expect(hardErrors()).toEqual([])
  }, 240_000)

  test('declined: nothing is joined and the request is gone for him; the others don\'t get a message from him', async () => {
    const t = await team()
    const dave = await person(t.server, 'Mac')
    await t.alice.m.addPeople(t.ws, [dave.w])
    await ok(() => snap(dave).requests.length === 1, [...t.all, dave], 'the invitation arrives')
    await dave.m.decline(t.ws)
    await quiet([...t.all, dave], 2500)
    expect(snap(dave).requests).toEqual([])
    expect(snap(dave).chats).toEqual([])
    expect(state(dave, t.ws)).toBe('declined')
    expect(dave.m.chat(t.general)).toBeUndefined()
    expect(await hasGroup(dave, t.ws)).toBe(false)
    expect((await devicesIn(t.alice, t.ws)).length).toBe(3)
    expect(hardErrors()).toEqual([])
  }, 240_000)

  // Regression: `addPeople` kept only people missing from `meta.persons`, so someone who declined could never be asked again.
  test('declined, then asked again by the same person: a new invitation arrives and can be accepted', async () => {
    const t = await team()
    const dave = await person(t.server, 'Mac')
    await t.alice.m.addPeople(t.ws, [dave.w])
    await ok(() => snap(dave).requests.length === 1, [...t.all, dave], 'the first invitation arrives')
    await dave.m.decline(t.ws)
    await quiet([...t.all, dave], 1000)
    await t.alice.m.addPeople(t.ws, [dave.w])
    await ok(() => snap(dave).requests.some(r => r.id === t.ws), [...t.all, dave], 'a second invitation arrives', 8000)
    await dave.m.accept(t.ws)
    await ok(() => active(dave, t.ws), [...t.all, dave], 'he joins')
  }, 240_000)

  test('a workspace with named defaults: contacts and strangers who accept both start in exactly those channels', async () => {
    const t = await team()
    const news = await t.alice.m.createChannel(t.ws, 'news')
    await t.alice.m.createChannel(t.ws, 'random')
    await t.alice.m.createChannel(t.ws, 'leads', { private: true })
    await t.alice.m.updateSpace(t.ws, { defaults: [news] })
    await ok(() => t.bob.m.chat(t.ws)?.x?.defaults?.[0] === news, t.all, 'defaults reach Bob')
    const erin = await person(t.server, 'Mac', [t.alice.w])
    const dave = await person(t.server, 'Mac')
    await t.alice.m.addPeople(t.ws, [erin.w, dave.w])
    await ok(() => snap(dave).requests.length === 1, [...t.all, erin, dave], 'Dave\'s invitation arrives')
    await dave.m.accept(t.ws)
    await ok(() => active(erin, t.ws, news) && active(dave, t.ws, news), [...t.all, erin, dave], 'both are in the workspace and #news')
    await quiet([...t.all, erin, dave], 2500)
    for (const d of [erin, dave]) expect(channelIds(d, t.ws)).toEqual([news])
    // Not #general: it is no longer a default.
    expect(erin.m.chat(t.general)).toBeUndefined()
    expect(dave.m.chat(t.general)).toBeUndefined()
    expect(hardErrors()).toEqual([])
  }, 240_000)
})

describe('joining by invite link, straight in', () => {
  test('a stranger with a link is let in by its maker and starts in #general; his chosen name arrives with him; everyone lists him', async () => {
    const t = await team()
    const dave = await person(t.server, 'Mac')
    await dave.m.setDisplayName('Dave D')
    const link = await t.alice.m.createInviteLink(t.ws)
    await dave.m.joinWithLink(link)
    await ok(() => active(dave, t.ws, t.general), [...t.all, dave], 'he is in the workspace and #general')
    await ok(() => samePersons([...t.all, dave], t.ws, [t.alice.w, t.bob.w, t.carol.w, dave.w]) && samePersons([...t.all, dave], t.general, [t.alice.w, t.bob.w, t.carol.w, dave.w]), [...t.all, dave], 'every device lists the same people')
    await ok(() => t.alice.m.chosenNameOf(dave.w) === 'Dave D', [...t.all, dave], 'Alice shows his chosen name')
    expect(dave.m.channelDirectory(t.ws).map(e => [e.name, e.joined])).toEqual([['general', true]])
    expect(dave.m.chat(t.ws)!.x!.name).toBe('Babbage')
    expect(hardErrors()).toEqual([])
  }, 240_000)

  test('a link used twice by the same person (before and after he is in) leaves one membership and no knocks', async () => {
    const t = await team()
    const dave = await person(t.server, 'Mac')
    const link = await t.alice.m.createInviteLink(t.ws)
    await dave.m.joinWithLink(link)
    await dave.m.joinWithLink(link)
    await ok(() => active(dave, t.ws, t.general), [...t.all, dave], 'he is in')
    await dave.m.joinWithLink(link)
    await quiet([...t.all, dave], 2500)
    for (const chat of [t.ws, t.general]) {
      const keys = await devicesIn(t.alice, chat)
      expect(keys.filter(k => k === dave.d).length, `one device of Dave in ${chat}`).toBe(1)
      expect(persons(t.alice, chat).filter(p => p === dave.w).length).toBe(1)
    }
    expect(t.alice.m.chat(t.ws)!.knocks ?? []).toEqual([])
    expect(state(dave, t.ws)).toBe('active')
    expect(hardErrors()).toEqual([])
  }, 240_000)

  test('by link, approved or straight in: newcomers start in the named default channels, or in #general when none are named', async () => {
    const t = await team()
    const news = await t.alice.m.createChannel(t.ws, 'news')
    await t.alice.m.updateSpace(t.ws, { defaults: [news] })
    await ok(() => t.bob.m.chat(t.ws)!.x!.defaults?.[0] === news && t.bob.m.channelDirectory(t.ws).some(e => e.id === news), t.all, 'the default reaches Bob')
    const open = await t.alice.m.createInviteLink(t.ws)
    const gated = await t.alice.m.createInviteLink(t.ws, { approve: true })
    const dave = await person(t.server, 'Mac')
    const erin = await person(t.server, 'Mac')
    const all = [...t.all, dave, erin]
    await dave.m.joinWithLink(open)
    await erin.m.joinWithLink(gated)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).length === 1, all, 'Erin\'s knock waits')
    await t.alice.m.answerKnock(t.ws, erin.w, true)
    await ok(() => active(dave, t.ws, news) && active(erin, t.ws, news), all, 'both are in the workspace and #news')
    await quiet(all, 2500)
    for (const d of [dave, erin]) { expect(channelIds(d, t.ws)).toEqual([news]); expect(d.m.chat(t.general)).toBeUndefined() }

    // No default named: #general.
    await t.alice.m.updateSpace(t.ws, { defaults: [] })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.defaults?.length === 0), all, 'the empty list reaches everyone')
    const frank = await person(t.server, 'Mac')
    const gina = await person(t.server, 'Mac')
    await frank.m.joinWithLink(open)
    await gina.m.joinWithLink(gated)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).some(k => k.person === gina.w), [...all, frank, gina], 'Gina\'s knock waits')
    await t.alice.m.answerKnock(t.ws, gina.w, true)
    await ok(() => active(frank, t.ws, t.general) && active(gina, t.ws, t.general), [...all, frank, gina], 'both are in the workspace and #general')
    await quiet([...all, frank, gina], 2500)
    for (const d of [frank, gina]) expect(channelIds(d, t.ws)).toEqual([t.general])
  }, 400_000)

  test('links stopped or run out: one stopped by an admin who is not its maker lets nobody in; one stopped by a plain member who isn\'t its maker still works', async () => {
    const t = await team()
    const bobsLink = await t.bob.m.createInviteLink(t.ws)
    const carolsLink = await t.carol.m.createInviteLink(t.ws)
    await ok(() => t.all.every(d => (d.m.chat(t.ws)!.links ?? []).length === 2), t.all, 'both links are known everywhere')
    // Alice (admin) stops Bob's link; Bob (plain member) tries to stop Carol's.
    await t.alice.m.revokeInviteLink(t.ws, sha256Hex(bobsLink.token))
    await expect(t.bob.m.revokeInviteLink(t.ws, sha256Hex(carolsLink.token))).rejects.toThrow(/Only who made the link/)
    await ok(() => (t.bob.m.chat(t.ws)!.links ?? []).some(l => l.revoked), t.all, 'the stop reaches Bob')
    const dave = await person(t.server, 'Mac')
    const erin = await person(t.server, 'Mac')
    await dave.m.joinWithLink(bobsLink)
    await erin.m.joinWithLink(carolsLink)
    await ok(() => active(erin, t.ws, t.general), [...t.all, dave, erin], 'Erin gets in through Carol\'s link')
    expect(state(dave, t.ws)).toBe('joining')
    expect(persons(t.alice, t.ws)).not.toContain(dave.w)
    expect(persons(t.bob, t.ws)).not.toContain(dave.w)
    expect(hardErrors()).toEqual([])
  }, 240_000)
})

describe('joining by a link that needs approval', () => {
  test('knocks wait for the maker: one is let in after a while, one is turned away (and can knock again); both are told nothing wrong', async () => {
    const t = await team()
    const link = await t.alice.m.createInviteLink(t.ws, { approve: true })
    const dave = await person(t.server, 'Mac')
    const erin = await person(t.server, 'Mac')
    const all = [...t.all, dave, erin]
    await dave.m.joinWithLink(link)
    await erin.m.joinWithLink(link)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).length === 2, all, 'both knocks reach Alice')
    expect(t.alice.notes.filter(n => n.chat === t.ws).map(n => n.person).sort()).toEqual(sorted(dave.w, erin.w))
    // Nobody is let in by themselves, however long it takes.
    await quiet(all, 3000)
    expect(state(dave, t.ws)).toBe('joining')
    expect(state(erin, t.ws)).toBe('joining')
    expect(persons(t.alice, t.ws)).not.toContain(erin.w)

    await t.alice.m.answerKnock(t.ws, dave.w, false)
    await t.alice.m.answerKnock(t.ws, erin.w, true)
    await ok(() => active(erin, t.ws, t.general), all, 'Erin is in the workspace and #general')
    expect(samePersons([...t.all, erin], t.ws, [t.alice.w, t.bob.w, t.carol.w, erin.w])).toBe(true)
    await quiet(all, 2000)
    expect(state(dave, t.ws)).toBe('joining')
    expect(dave.m.chat(t.general)).toBeUndefined()
    expect(persons(t.alice, t.ws)).not.toContain(dave.w)
    expect(t.alice.m.chat(t.ws)!.knocks).toEqual([])
    // He may knock again; it is asked again, not remembered as a no.
    await dave.m.joinWithLink(link)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).some(k => k.person === dave.w), all, 'his second knock arrives')
    await t.alice.m.answerKnock(t.ws, dave.w, true)
    await ok(() => active(dave, t.ws, t.general), all, 'and now he is let in')
    expect(hardErrors()).toEqual([])
  }, 300_000)

  test('a plain member who made the approving link answers its knocks (not the creator); with the creator offline the newcomer still gets #general', async () => {
    const t = await team()
    const link = await t.bob.m.createInviteLink(t.ws, { approve: true })
    await ok(() => (t.carol.m.chat(t.ws)!.links ?? []).length === 1, t.all, 'the link is known')
    await offline(t.alice)
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => (t.bob.m.chat(t.ws)!.knocks ?? []).length === 1, [t.bob, t.carol, dave], 'the knock reaches Bob')
    expect(t.carol.m.chat(t.ws)!.knocks ?? []).toEqual([])
    await t.bob.m.answerKnock(t.ws, dave.w, true)
    await ok(() => active(dave, t.ws, t.general), [t.bob, t.carol, dave], 'Dave is in, and in #general, with Alice offline')
    expect(persons(t.carol, t.ws)).toContain(dave.w)
    expect(hardErrors()).toEqual([])
  }, 300_000)

  // Regression: answering a knock cleared it only on the device that answered; the maker's other devices kept asking.
  test('the approver\'s other device: a knock answered on the laptop is gone from the Mac too', async () => {
    const t = await team()
    const laptop = await sibling(t.server, t.alice, 'Laptop')
    const all = [...t.all, laptop]
    await ok(() => active(laptop, t.ws, t.general), all, 'the laptop is a full member')
    const link = await t.alice.m.createInviteLink(t.ws, { approve: true })
    await ok(() => (laptop.m.chat(t.ws)!.links ?? []).length === 1, all, 'the laptop knows the link')
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).length === 1 && (laptop.m.chat(t.ws)!.knocks ?? []).length === 1, [...all, dave], 'the knock shows on both devices')
    await laptop.m.answerKnock(t.ws, dave.w, true)
    await ok(() => active(dave, t.ws, t.general), [...all, dave], 'Dave is in')
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).length === 0, [...all, dave], 'the Mac no longer lists his knock', 8000)
  }, 300_000)

  test('the approver\'s other device lets the newcomer in once: one invitation, one membership, #general too', async () => {
    const t = await team()
    const laptop = await sibling(t.server, t.alice, 'Laptop')
    const all = [...t.all, laptop]
    await ok(() => active(laptop, t.ws, t.general), all, 'the laptop is a full member')
    const sentByMac = countInvites(t.alice)
    const sentByLaptop = countInvites(laptop)
    const link = await t.alice.m.createInviteLink(t.ws, { approve: true })
    await ok(() => (laptop.m.chat(t.ws)!.links ?? []).length === 1, all, 'the laptop knows the link')
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => (laptop.m.chat(t.ws)!.knocks ?? []).length === 1, [...all, dave], 'the knock reaches the laptop')
    await laptop.m.answerKnock(t.ws, dave.w, true)
    await ok(() => active(dave, t.ws, t.general), [...all, dave], 'Dave is in the workspace and #general')
    await quiet([...all, dave], 2000)
    expect([...sentByMac, ...sentByLaptop].filter(([chat, d]) => chat === t.ws && d === dave.d).length).toBe(1)
    expect((await devicesIn(laptop, t.ws)).filter(k => k === dave.d).length).toBe(1)
    expect(samePersons([...all, dave], t.ws, [t.alice.w, t.bob.w, t.carol.w, dave.w])).toBe(true)
    expect(hardErrors()).toEqual([])
  }, 300_000)
})

describe('someone removed earlier, using a link', () => {
  test('an admin\'s link does not let a removed person straight back in; the admin may let him in', async () => {
    const t = await team()
    await t.alice.m.removePerson(t.ws, t.bob.w)
    await ok(() => state(t.bob, t.ws) === 'left' && state(t.bob, t.general) === 'left' && !persons(t.carol, t.ws).includes(t.bob.w), t.all, 'Bob is out of the workspace and #general')
    const link = await t.alice.m.createInviteLink(t.ws)
    await t.bob.m.joinWithLink(link)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).some(k => k.person === t.bob.w), t.all, 'his knock waits for Alice')
    await quiet(t.all, 2500)
    expect(state(t.bob, t.ws)).toBe('joining')
    expect(persons(t.alice, t.ws)).not.toContain(t.bob.w)
    // As if ten minutes had passed: a device turns down a second invitation to a chat it answered one for lately (the rejoin stories below are about that).
    tenMinutesLater(t.bob, t.alice, t.carol)
    await t.alice.m.answerKnock(t.ws, t.bob.w, true)
    await ok(() => active(t.bob, t.ws), t.all, 'Alice lets him back in')
    await ok(() => samePersons(t.all, t.ws, [t.alice.w, t.bob.w, t.carol.w]), t.all, 'everyone lists him again')
    expect(hardErrors()).toEqual([])
  }, 300_000)

  // Regression: a plain member's link let back in someone an admin removed. Only an admin may (`answerKnock`).
  test('a plain member\'s link can\'t put a person an admin removed back in', async () => {
    const t = await team()
    await t.alice.m.removePerson(t.ws, t.bob.w)
    await ok(() => state(t.bob, t.ws) === 'left' && !persons(t.carol, t.ws).includes(t.bob.w), t.all, 'Bob is out')
    const link = await t.carol.m.createInviteLink(t.ws)
    await ok(() => (t.alice.m.chat(t.ws)!.links ?? []).length === 1, t.all, 'the link is known')
    await t.bob.m.joinWithLink(link)
    await ok(() => (t.carol.m.chat(t.ws)!.knocks ?? []).some(k => k.person === t.bob.w), t.all, 'the knock waits for Carol')
    tenMinutesLater(t.bob, t.alice, t.carol)
    await t.carol.m.answerKnock(t.ws, t.bob.w, true).catch(() => undefined)
    await quiet(t.all, 3000)
    expect(persons(t.alice, t.ws)).not.toContain(t.bob.w)
    expect(state(t.bob, t.ws)).not.toBe('active')
  }, 300_000)
})

describe('an expiring link', () => {
  test('a knock made while it lived waits for its maker; one made after it ran out is never seen', async () => {
    const t = await team()
    const link = await t.alice.m.createInviteLink(t.ws, { approve: true, days: 5e-5 })
    const dave = await person(t.server, 'Mac')
    const erin = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => (t.alice.m.chat(t.ws)!.knocks ?? []).length === 1, [...t.all, dave], 'Dave\'s knock waits')
    await quiet([...t.all, dave], 4800)
    await erin.m.joinWithLink(link)
    await quiet([...t.all, dave, erin], 2500)
    expect((t.alice.m.chat(t.ws)!.knocks ?? []).map(k => k.person)).toEqual([dave.w])
    expect(state(erin, t.ws)).toBe('joining')
    // The maker's answer to Dave stands, as she saw his knock in time.
    await t.alice.m.answerKnock(t.ws, dave.w, true)
    await ok(() => active(dave, t.ws, t.general), [...t.all, dave, erin], 'Dave is let in')
    expect(persons(t.alice, t.ws)).not.toContain(erin.w)
  }, 300_000)
})

// ── The person who brought a newcomer in ─────────────────────────────────────

describe('the person who brought a newcomer in adds them to channels while the creator and admins are away', () => {
  /** Alice's #dev with Bob and Carol in it (a non-default open channel). */
  async function withDev () {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => [t.bob, t.carol].every(d => d.m.channelDirectory(t.ws).some(e => e.id === dev)), t.all, '#dev is listed for everyone')
    await t.bob.m.joinChannel(dev)
    await t.carol.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && active(t.carol, dev) && persons(t.alice, dev).length === 3 && persons(t.bob, dev).length === 3, t.all, 'Bob and Carol are in #dev')
    await quiet(t.all, 500)
    return { ...t, dev }
  }

  test('by link: with the creator (and only admin) away, the link\'s maker adds the newcomer to #general and to #dev; a member who didn\'t bring him in doesn\'t', async () => {
    const t = await withDev()
    const link = await t.bob.m.createInviteLink(t.ws)
    await ok(() => t.all.every(d => (d.m.chat(t.ws)!.links ?? []).length === 1), t.all, 'the link is known')
    await offline(t.alice)
    const live = [t.bob, t.carol]
    const sentByBob = countInvites(t.bob)
    const sentByCarol = countInvites(t.carol)
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => active(dave, t.ws, t.general), [...live, dave], 'Dave is in the workspace and #general')
    await dave.m.joinChannel(t.dev)
    await ok(() => active(dave, t.dev), [...live, dave], 'and in #dev')
    await quiet([...live, dave], 1500)
    await dave.m.send(t.dev, 'hello from the newcomer')
    await ok(() => live.every(d => bodies(d, t.dev).includes('hello from the newcomer')), [...live, dave], 'everyone in #dev reads him')
    expect(sentByBob.filter(([chat, d]) => chat === t.dev && d === dave.d).length).toBe(1)
    expect(sentByCarol.filter(([chat, d]) => chat === t.dev && d === dave.d)).toEqual([])
    expect(sorted(...(await devicesIn(dave, t.dev)))).toEqual(sorted(t.alice.d, t.bob.d, t.carol.d, dave.d))
    expect(hardErrors()).toEqual([])
  }, 300_000)

  test('by identifier: a non-admin who invited a contact into the workspace is the one who adds him to channels, with the creator away', async () => {
    const t = await withDev()
    const dave = await person(t.server, 'Mac', [t.bob.w])
    await offline(t.alice)
    const live = [t.bob, t.carol]
    await t.bob.m.addPeople(t.ws, [dave.w])
    await ok(() => active(dave, t.ws, t.general), [...live, dave], 'Dave is in the workspace and #general')
    await dave.m.joinChannel(t.dev)
    await ok(() => active(dave, t.dev), [...live, dave], 'and in #dev')
    expect(persons(t.carol, t.dev)).toContain(dave.w)
    expect(hardErrors()).toEqual([])
  }, 300_000)

  test('a member who did not bring him in can\'t put him into a fake group under the channel id, nor into the real one on their own; the joiner refuses both, and the introducer coming back adds him', async () => {
    const t = await withDev()
    // Erin is in the workspace (not #dev), through Alice's link; Dave comes through Bob's.
    const erin = await person(t.server, 'Mac')
    await erin.m.joinWithLink(await t.alice.m.createInviteLink(t.ws))
    await ok(() => active(erin, t.ws, t.general), [...t.all, erin], 'Erin is in')
    const link = await t.bob.m.createInviteLink(t.ws)
    await ok(() => [...t.all, erin].every(d => (d.m.chat(t.ws)!.links ?? []).length === 2), [...t.all, erin], 'both links are known')
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => active(dave, t.ws, t.general) && erin.m.chat(t.ws)!.persons.includes(dave.w), [...t.all, erin, dave], 'Dave is in')
    // The creator and the introducer are away; Dave asks to join #dev.
    await offline(t.alice)
    await offline(t.bob)
    const live = [t.carol, erin, dave]
    const answers = countAnswers(dave)
    await dave.m.joinChannel(t.dev)
    await ok(() => (t.carol.m.chat(t.dev)!.persons.includes(dave.w) === false) && dave.m.chat(t.dev)?.state === 'joining', live, 'his request is out')
    // Erin makes a group of her own under #dev's id, and invites him into it; Carol (really in #dev) invites him too.
    await (erin.m as any).createSoloGroup(t.dev)
    await (erin.m as any).invite(t.dev, dave.d)
    await (t.carol.m as any).invite(t.dev, dave.d)
    await quiet(live, 5000)
    expect(answers, 'Dave answered no invitation to #dev').toEqual([])
    expect(state(dave, t.dev)).toBe('joining')
    expect(await hasGroup(dave, t.dev)).toBe(false)
    expect(await devicesIn(erin, t.dev)).toEqual([erin.d])
    expect(sorted(...(await devicesIn(t.carol, t.dev)))).toEqual(sorted(t.alice.d, t.bob.d, t.carol.d))

    // Control: the person who brought him in comes back and adds him.
    await back(t.server, t.bob)
    await ok(() => active(dave, t.dev), [...live, t.bob], 'Bob, who brought him in, adds him once he is back')
    expect(sorted(...(await devicesIn(dave, t.dev)))).toEqual(sorted(t.alice.d, t.bob.d, t.carol.d, dave.d))
    expect(answers.length).toBe(1)
  }, 400_000)

  // The docs (messages-channels.md, bsv.join row) say the creator answers first, admins after 3 s and
  // any member after 8 s. The code lets only the person who brought him in, the creator, the lister and
  // admins answer (`onJoinAsked`, and `onInvite` on the joiner's side, messenger.ts), and each waits
  // 90 s per rank (RECHECK_MS), so with the creator and admins away and the joiner brought in by one of
  // them, a plain member of the channel never adds him. This pins what happens today, on purpose
  // (a member answering is how the fake-group trick above works). The docs table is out of date.
  test('with the creator, the admins and his introducer all away, a plain member of the channel does not add him; he is added when the creator is back', async () => {
    const t = await withDev()
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(await t.alice.m.createInviteLink(t.ws))
    await ok(() => active(dave, t.ws, t.general), t.all.concat(dave), 'Dave is in')
    await offline(t.alice)
    const live = [t.bob, t.carol, dave]
    await dave.m.joinChannel(t.dev)
    await quiet(live, 6000)
    expect(state(dave, t.dev)).toBe('joining')
    expect(persons(t.bob, t.dev)).not.toContain(dave.w)
    await back(t.server, t.alice)
    await ok(() => active(dave, t.dev), [...live, t.alice], 'Alice adds him as soon as she is back')
  }, 300_000)
})

// ── 2. Channels ──────────────────────────────────────────────────────────────

describe('open and private channels', () => {
  test('a private channel is never listed or joinable; only the people invited get in, and a second device of Carol shows the same directory as her phone', async () => {
    const t = await team()
    const carol2 = await sibling(t.server, t.carol, 'Laptop')
    const all = [...t.all, carol2]
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    const leads = await t.alice.m.createChannel(t.ws, 'leads', { private: true })
    await ok(() => [t.bob, t.carol, carol2].every(d => d.m.channelDirectory(t.ws).some(e => e.id === dev)) && active(carol2, t.ws, t.general), all, '#dev is listed on every device')
    for (const d of [t.bob, t.carol, carol2]) {
      expect(d.m.channelDirectory(t.ws).map(e => e.name)).toEqual(['dev', 'general'])
      await expect(d.m.joinChannel(leads)).rejects.toThrow(/isn't open/)
      expect(d.m.chat(leads)).toBeUndefined()
    }
    expect(t.alice.m.channelDirectory(t.ws).map(e => e.name)).toEqual(['dev', 'general'])
    // Only Bob is invited: straight in. Carol, on both devices, never sees it.
    await t.alice.m.addPeople(leads, [t.bob.w])
    await ok(() => active(t.bob, leads), all, 'Bob is in #leads')
    await quiet(all, 2000)
    expect(persons(t.alice, leads)).toEqual(sorted(t.alice.w, t.bob.w))
    expect(t.carol.m.chat(leads)).toBeUndefined()
    expect(carol2.m.chat(leads)).toBeUndefined()
    expect(t.bob.m.channelDirectory(t.ws).some(e => e.id === leads)).toBe(false)
    // Bob adds Carol: she is in it on both devices.
    await t.bob.m.addPeople(leads, [t.carol.w])
    await ok(() => active(t.carol, leads) && active(carol2, leads), all, 'Carol is in on both devices once Bob adds her')
    expect(carol2.m.chat(leads)!.x).toMatchObject({ private: true, name: 'leads' })
    expect(carol2.m.channelDirectory(t.ws).some(e => e.id === leads)).toBe(false)
    expect(hardErrors()).toEqual([])
  }, 300_000)

  test('creating an open channel under a name that is taken is refused; a private one may share it', async () => {
    const t = await team()
    await expect(t.alice.m.createChannel(t.ws, 'General')).rejects.toThrow(/already exists/)
    await expect(t.bob.m.createChannel(t.ws, '#general')).rejects.toThrow(/already exists/)
    const secret = await t.alice.m.createChannel(t.ws, 'general', { private: true })
    expect(t.alice.m.chat(secret)!.x).toMatchObject({ private: true, name: 'general' })
    expect(t.alice.m.channelDirectory(t.ws).filter(e => e.name === 'general').length).toBe(1)
  }, 120_000)

  // Regression: `updateSpace` let a channel take another open channel's name, which `createChannel` refuses.
  test('renaming a channel to a name another open channel has is refused, as creating one is', async () => {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await expect(t.alice.m.updateSpace(dev, { name: 'general' })).rejects.toThrow(/already exists/)
  }, 120_000)
})

describe('joining a channel when its creator is away', () => {
  test('another admin who is in the channel answers after the creator\'s turn; the creator coming back adds nobody twice', async () => {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev), t.all, '#dev is listed')
    await t.bob.m.joinChannel(dev)
    await ok(() => active(t.bob, dev), t.all, 'Bob is in #dev')
    await t.alice.m.updateSpace(t.ws, { admins: [t.alice.w, t.bob.w] })
    await ok(() => t.bob.m.chat(t.ws)!.x!.admins.includes(t.bob.w) && t.carol.m.chat(t.ws)!.x!.admins.includes(t.bob.w), t.all, 'Bob is an admin everywhere')
    hurry(t.bob)
    await offline(t.alice)
    await t.carol.m.joinChannel(dev)
    await ok(() => active(t.carol, dev), [t.bob, t.carol], 'Bob adds Carol while Alice is away')
    await t.carol.m.send(dev, 'in without the creator')
    await ok(() => bodies(t.bob, dev).includes('in without the creator'), [t.bob, t.carol], 'Bob reads her')
    await back(t.server, t.alice)
    await ok(() => bodies(t.alice, dev).includes('in without the creator'), t.all, 'Alice catches up')
    await quiet(t.all, 3000)
    const keys = await devicesIn(t.alice, dev)
    expect(keys.filter(k => k === t.carol.d).length).toBe(1)
    expect(sorted(...keys)).toEqual(sorted(t.alice.d, t.bob.d, t.carol.d))
    expect(samePersons(t.all, dev, [t.alice.w, t.bob.w, t.carol.w])).toBe(true)
  }, 300_000)

  test('browsing finds the channel and the request waits while the creator is away; it is answered the moment she is back', async () => {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev', { topic: 'Builds' })
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev), t.all, '#dev is listed')
    await offline(t.alice)
    expect(t.bob.m.channelDirectory(t.ws).find(e => e.id === dev)).toMatchObject({ name: 'dev', topic: 'Builds', joined: false })
    await t.bob.m.joinChannel(dev)
    expect(t.bob.m.channelDirectory(t.ws).find(e => e.id === dev)).toMatchObject({ joined: true })
    expect(state(t.bob, dev)).toBe('joining')
    await quiet([t.bob, t.carol], 3000)
    expect(state(t.bob, dev)).toBe('joining')
    await back(t.server, t.alice)
    await ok(() => active(t.bob, dev), t.all, 'Bob is in as soon as Alice is back')
    expect(persons(t.alice, dev)).toEqual(sorted(t.alice.w, t.bob.w))
  }, 300_000)
})

describe('archived channels', () => {
  test('an archived channel is marked archived on every device (a second one too); it can\'t be joined or posted in, can be read, and joins again once it is open', async () => {
    const t = await team()
    const alice2 = await sibling(t.server, t.alice, 'Laptop')
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    const old = await t.alice.m.createChannel(t.ws, 'old-news')
    await ok(() => [t.bob, t.carol].every(d => d.m.channelDirectory(t.ws).length === 3) && active(alice2, t.ws, t.general, dev, old), [...t.all, alice2], 'all channels are listed, and the laptop has them')
    await t.carol.m.joinChannel(old)
    await ok(() => active(t.carol, old), [...t.all, alice2], 'Carol is in #old-news')
    await t.alice.m.send(old, 'last post')
    await ok(() => bodies(t.carol, old).includes('last post'), [...t.all, alice2], 'Carol reads it')
    await t.alice.m.updateSpace(old, { archived: true })
    const everyone = [...t.all, alice2]
    await ok(() => everyone.every(d => d.m.channelDirectory(t.ws).find(e => e.id === old)?.archived === true) && [t.carol, alice2].every(d => d.m.chat(old)?.x?.archived === true), everyone, 'archived everywhere')
    await expect(t.bob.m.joinChannel(old)).rejects.toThrow(/isn't open/)
    expect(t.bob.m.chat(old)).toBeUndefined()
    // Members may read, nobody posts (a second device of the admin too).
    for (const d of [t.alice, alice2, t.carol]) await expect(d.m.send(old, 'one more')).rejects.toThrow(/archived/)
    expect(bodies(t.carol, old)).toEqual(['last post'])
    // Open again: it can be joined, and posted in.
    await t.alice.m.updateSpace(old, { archived: false })
    await ok(() => everyone.every(d => d.m.channelDirectory(t.ws).find(e => e.id === old)?.archived !== true), everyone, 'open again everywhere')
    await t.bob.m.joinChannel(old)
    await ok(() => active(t.bob, old), everyone, 'Bob joins it now')
    await t.bob.m.send(old, 'back open')
    await ok(() => bodies(t.carol, old).includes('back open') && bodies(alice2, old).includes('back open'), everyone, 'it is read on the other devices')
  }, 300_000)
})

describe('leaving a channel and joining again', () => {
  test('leaving: the others stop listing the person, he gets nothing new and can\'t post; the directory shows it as not joined on his devices', async () => {
    const t = await team()
    const bob2 = await sibling(t.server, t.bob, 'Laptop')
    const all = [...t.all, bob2]
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev), all, '#dev is listed')
    await t.bob.m.joinChannel(dev)
    await t.carol.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && active(bob2, dev) && active(t.carol, dev) && persons(t.alice, dev).length === 3, all, 'everyone is in #dev')
    await t.bob.m.send(dev, 'before')
    await ok(() => bodies(t.carol, dev).includes('before') && bodies(bob2, dev).includes('before'), all, 'before is read everywhere')

    await t.bob.m.leave(dev)
    await ok(() => state(bob2, dev) === 'left' && persons(t.alice, dev).length === 2 && persons(t.carol, dev).length === 2, all, 'the others and his laptop know')
    expect(samePersons([t.alice, t.carol], dev, [t.alice.w, t.carol.w])).toBe(true)
    expect(t.alice.m.membersOf(dev).map(m => m.person).sort()).toEqual(sorted(t.alice.w, t.carol.w))
    await ok(() => [t.bob, bob2].every(d => !snap(d).chats.some(c => c.id === dev)), all, 'the channel is gone from his lists')
    for (const d of [t.bob, bob2]) {
      expect(d.m.channelDirectory(t.ws).find(e => e.id === dev)).toMatchObject({ joined: false })
      await expect(d.m.send(dev, 'still here?')).rejects.toThrow()
    }
    await t.alice.m.send(dev, 'after he left')
    await ok(() => bodies(t.carol, dev).includes('after he left'), all, 'Carol reads it')
    await quiet(all, 2500)
    for (const d of [t.bob, bob2]) expect(bodies(d, dev)).not.toContain('after he left')
    expect(sorted(...(await devicesIn(t.alice, dev)))).toEqual(sorted(t.alice.d, t.carol.d))
    // Still in the workspace and #general, on both devices.
    expect(active(t.bob, t.ws, t.general) && active(bob2, t.ws, t.general)).toBe(true)
  }, 300_000)

  // Was a bug (fixed in the working tree when this was run: `onJoinAsked` forgets `invitedAt`, `joinChannel`
  // forgets `answeredFor`): leaving an open channel and joining it again straight away never completed.
  // Two rate limits meant for lost messages blocked it, the creator's ("this device was invited a few
  // minutes ago") and the joiner's ("I answered an invitation for this chat lately"). He saw "Joining
  // #dev" for ten minutes or more.
  test('leaving #dev and joining it again straight away puts him back in', async () => {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev), t.all, '#dev is listed')
    await t.bob.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && persons(t.alice, dev).length === 2, t.all, 'Bob is in')
    await t.bob.m.leave(dev)
    await ok(() => persons(t.alice, dev).length === 1 && !persons(t.alice, dev).includes(t.bob.w), t.all, 'Alice knows he left')
    await t.bob.m.joinChannel(dev)
    await ok(() => active(t.bob, dev), t.all, 'he is back in #dev', 15_000)
  }, 300_000)

  test('after ten minutes, joining again works, and he reads what is said from then on, not what was said while he was out', async () => {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev), t.all, '#dev is listed')
    await t.bob.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && persons(t.alice, dev).length === 2, t.all, 'Bob is in')
    await t.bob.m.leave(dev)
    await ok(() => persons(t.alice, dev).length === 1, t.all, 'Alice knows he left')
    await t.alice.m.send(dev, 'said while he was out')
    // Ten minutes later, as far as both devices' rate limits go.
    tenMinutesLater(t.bob, t.alice)
    await t.bob.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && persons(t.alice, dev).length === 2, t.all, 'he is back in #dev')
    await t.alice.m.send(dev, 'said after he came back')
    await ok(() => bodies(t.bob, dev).includes('said after he came back'), t.all, 'he reads it')
    expect(bodies(t.bob, dev)).not.toContain('said while he was out')
    expect(t.bob.m.channelDirectory(t.ws).find(e => e.id === dev)).toMatchObject({ joined: true })
    expect(samePersons(t.all.slice(0, 2), dev, [t.alice.w, t.bob.w])).toBe(true)
  }, 300_000)
})

describe('the directory stays the same on every device', () => {
  test('creating, renaming, changing topics, archiving and joining from four people and a second device: every device lists the same channels', async () => {
    const t = await team()
    const alice2 = await sibling(t.server, t.alice, 'Laptop')
    const all = [...t.all, alice2]
    await ok(() => active(alice2, t.ws, t.general), all, 'the laptop is in')
    const dev = await t.alice.m.createChannel(t.ws, 'dev', { topic: 'Builds' })
    const ideas = await t.alice.m.createChannel(t.ws, 'ideas')
    const bobs = await t.bob.m.createChannel(t.ws, 'bobs-corner')
    await t.alice.m.createChannel(t.ws, 'leads', { private: true })
    await ok(() => all.every(d => d.m.channelDirectory(t.ws).length === 4), all, 'four open channels are listed everywhere')
    await t.alice.m.updateSpace(dev, { name: 'engineering', topic: 'Builds and releases' })
    await t.alice.m.updateSpace(ideas, { archived: true })
    await t.bob.m.updateSpace(bobs, { topic: 'Bob only' })
    await t.carol.m.joinChannel(bobs)
    await ok(() => active(t.carol, bobs), all, 'Carol joins #bobs-corner')
    const agree = () => {
      const first = JSON.stringify(listing(t.alice, t.ws))
      return all.every(d => JSON.stringify(listing(d, t.ws)) === first)
    }
    await ok(agree, all, 'the listings agree')
    const dir = listing(t.carol, t.ws)
    expect(dir.map(e => e.name)).toEqual(['bobs-corner', 'engineering', 'general', 'ideas'])
    expect(dir.find(e => e.id === dev)).toMatchObject({ name: 'engineering', topic: 'Builds and releases' })
    expect(dir.find(e => e.id === ideas)).toMatchObject({ archived: true })
    expect(dir.find(e => e.id === bobs)).toMatchObject({ topic: 'Bob only', by: t.bob.w })
    // What each device is in, and the private channel stays off every list.
    const joined = (d: Dev) => d.m.channelDirectory(t.ws).filter(e => e.joined).map(e => e.name)
    expect(joined(t.alice)).toEqual(['engineering', 'general', 'ideas'])
    expect(joined(alice2)).toEqual(['engineering', 'general', 'ideas'])
    expect(joined(t.bob)).toEqual(['bobs-corner', 'general'])
    expect(joined(t.carol)).toEqual(['bobs-corner', 'general'])
    expect(all.every(d => !d.m.channelDirectory(t.ws).some(e => e.name === 'leads'))).toBe(true)
    // Archived channels stay in the directory (as archived), never deleted.
    await t.alice.m.updateSpace(ideas, { archived: false })
    await ok(() => all.every(d => d.m.channelDirectory(t.ws).find(e => e.id === ideas)?.archived !== true), all, 'unarchived everywhere')
    await ok(agree, all, 'the listings still agree')
  }, 400_000)

  // Wasteful and visibly inconsistent: both devices of the admin who changed a channel send the
  // directory update. On a `bsv.state` from "me" every device of mine relists (`kept.by === this.self.w`,
  // `bsv.state` handler in messenger.ts), so one topic change is announced once per device, each stamped with its own
  // time for the same revision (the devices then disagree on `at`). Only the device that made the
  // change needs to list it.
  test('one change of a channel by an admin with two devices is listed in the directory once', async () => {
    const t = await team()
    const alice2 = await sibling(t.server, t.alice, 'Laptop')
    const all = [...t.all, alice2]
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => active(alice2, t.ws, t.general, dev), all, 'the laptop is in')
    const sent: string[] = []
    for (const d of [t.alice, alice2]) {
      const send = (d.m as any).sendHidden.bind(d.m)
      ;(d.m as any).sendHidden = async (chat: string, content: { type: string }, required?: boolean) => { if (content.type === 'bsv.dir') sent.push(d.label); return send(chat, content, required) }
    }
    await t.alice.m.updateSpace(dev, { topic: 'Builds' })
    await ok(() => all.every(d => d.m.channelDirectory(t.ws).find(e => e.id === dev)?.topic === 'Builds'), all, 'the topic is listed everywhere')
    await quiet(all, 1500)
    expect(sent).toEqual(['Mac'])
  }, 300_000)
})

// ── 3. Leaving ───────────────────────────────────────────────────────────────

/** Bob (phone and laptop) in Alice's workspace with #dev and a private #leads; Carol in #dev too. */
async function bobOnTwoDevices () {
  const t = await team()
  const bob2 = await sibling(t.server, t.bob, 'Laptop')
  const dev = await t.alice.m.createChannel(t.ws, 'dev')
  const leads = await t.alice.m.createChannel(t.ws, 'leads', { private: true })
  const all = [...t.all, bob2]
  await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev) && active(bob2, t.ws, t.general), all, '#dev is listed and the laptop is in')
  await t.bob.m.joinChannel(dev)
  await t.carol.m.joinChannel(dev)
  await t.alice.m.addPeople(leads, [t.bob.w])
  const mine = [t.ws, t.general, dev, leads]
  await ok(() => mine.every(c => active(t.bob, c) && active(bob2, c)) && active(t.carol, dev) && persons(t.alice, dev).length === 3, all, 'Bob is in everything on both devices')
  await quiet(all, 500)
  return { ...t, bob2, dev, leads, all, mine }
}

describe('leaving a workspace', () => {
  test('Bob leaves on his phone: his laptop leaves it and every channel (private too), the others list him no more, and he gets nothing new on either device', async () => {
    const t = await bobOnTwoDevices()
    const { bob2, dev, leads, mine, all } = t
    const link = await t.bob.m.createInviteLink(t.ws)
    await t.bob.m.send(dev, 'last words')
    await ok(() => bodies(t.carol, dev).includes('last words'), all, 'Carol reads it')

    await t.bob.m.leave(t.ws)
    for (const chat of mine) expect(state(t.bob, chat)).toBe('left')
    await ok(() => mine.every(c => state(bob2, c) === 'left'), all, 'his laptop leaves everything')
    await ok(() => samePersons([t.alice, t.carol], t.ws, [t.alice.w, t.carol.w]) && samePersons([t.alice, t.carol], t.general, [t.alice.w, t.carol.w]) && samePersons([t.alice, t.carol], dev, [t.alice.w, t.carol.w]) && persons(t.alice, leads).join() === t.alice.w, all, 'the others list him nowhere')
    await ok(() => [t.bob, bob2].every(d => snap(d).chats.length === 0 && snap(d).unread === 0), all, 'nothing is left in his lists')
    for (const chat of mine) { expect(await hasGroup(t.bob, chat)).toBe(false); expect(await hasGroup(bob2, chat)).toBe(false) }
    expect(t.alice.m.membersOf(t.ws).map(m => m.person).sort()).toEqual(sorted(t.alice.w, t.carol.w))
    // His devices leave the group a moment later, by one of the others' devices (a commit Alice then reads).
    await ok(async () => (await t.alice.m.memberDetails(t.ws)).map(m => m.person).sort().join() === sorted(t.alice.w, t.carol.w).join(), all, 'his devices are out of the group')
    // What the others say afterwards never reaches him; what he said stays for them.
    await t.alice.m.send(t.general, 'after he left')
    await t.carol.m.send(dev, 'after he left, in dev')
    await ok(() => bodies(t.carol, t.general).includes('after he left') && bodies(t.alice, dev).includes('after he left, in dev'), all, 'the others read each other')
    await quiet(all, 2500)
    for (const d of [t.bob, bob2]) for (const chat of mine) expect(bodies(d, chat)).not.toContain('after he left')
    expect(bodies(t.alice, dev)).toContain('last words')
    // His link is still on the list, but nobody of his is home: it lets nobody in.
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await quiet([...all, dave], 3000)
    expect(state(dave, t.ws)).toBe('joining')
    expect(persons(t.alice, t.ws)).not.toContain(dave.w)
    // The laptop is told twice (the lobby's `left`, then the group's `bsv.left`) and the second finds the
    // group already deleted: `removePersonDevices` (messenger.ts) reports "No chat" (filtered in hardErrors).
    expect(hardErrors()).toEqual([])
  }, 400_000)

  test('a laptop that was off when its owner left finds out when it is back, and never shows the workspace again', async () => {
    const t = await bobOnTwoDevices()
    const { bob2, dev, mine, all } = t
    await offline(bob2)
    await t.bob.m.leave(t.ws)
    await t.alice.m.send(t.general, 'while the laptop slept')
    await ok(() => bodies(t.carol, t.general).includes('while the laptop slept') && persons(t.alice, t.ws).length === 2, [t.alice, t.bob, t.carol], 'the others carry on')
    await back(t.server, bob2)
    await ok(() => mine.every(c => state(bob2, c) === 'left'), all, 'the laptop leaves everything')
    await quiet(all, 2000)
    expect(snap(bob2).chats).toEqual([])
    for (const chat of mine) expect(bodies(bob2, chat)).not.toContain('while the laptop slept')
    expect(snap(bob2).unread).toBe(0)
    expect(samePersons([t.alice, t.carol], dev, [t.alice.w, t.carol.w])).toBe(true)
  }, 400_000)

  // Regression: the only admin leaving left the workspace with no admin; `leave` now hands the role to a member first.
  test('the only admin leaves: the workspace is not left without an admin among its members', async () => {
    const t = await team()
    await t.alice.m.leave(t.ws)
    await ok(() => persons(t.bob, t.ws).length === 2 && persons(t.carol, t.ws).length === 2, t.all, 'Bob and Carol see her go')
    const stillThere = (d: Dev) => d.m.chat(t.ws)!.x!.admins.some(a => persons(d, t.ws).includes(a))
    await ok(() => stillThere(t.bob) && stillThere(t.carol), t.all, 'someone who is still in it is an admin', 8000)
  }, 300_000)
})

describe('coming back after leaving', () => {
  // Was a bug (fixed in the working tree when this was run, `joinWithLink` and `joinChannel` forget
  // `answeredFor`): leaving a workspace and using its link again soon after never completed. The maker
  // let him in and invited his device, but `acceptInvite` turned the invitation down, as the device had
  // answered one for that chat in the last 10 minutes. He saw "Waiting to join" for ten minutes or more.
  test('leaving the workspace and using the same link again, once the others have taken his device out of its group, puts him back in the workspace and #general', async () => {
    const t = await team()
    const link = await t.alice.m.createInviteLink(t.ws)
    await t.bob.m.leave(t.ws)
    await ok(async () => state(t.bob, t.general) === 'left' && !(await devicesIn(t.alice, t.ws)).includes(t.bob.d) && !(await devicesIn(t.alice, t.general)).includes(t.bob.d), t.all, 'Bob is out of both groups')
    await t.bob.m.joinWithLink(link)
    await ok(() => active(t.bob, t.ws, t.general), t.all, 'he is back in the workspace and #general')
  }, 300_000)

  /** Slows down taking a leaver's devices out of the group on these devices (a commit that is slow to arrive, or a device that is slow to act). */
  const slowRemoval = (...ds: Dev[]) => { for (const d of ds) { const f = (d.m as any).removePersonDevices.bind(d.m); (d.m as any).removePersonDevices = async (...a: unknown[]) => { await sleep(4000); return f(...a) } } }

  // Regression: leaving and using the link again right away was lost. The knock can reach the maker before the `bsv.left`
  // does, with his old device still in the group, so `invite` sent nothing; and his own `left` note, read back, undid the
  // new attempt. Seen without the delay below in about two runs of three.
  test('leaving and using the link again before the others have taken his device out of the group puts him back in', async () => {
    const t = await team()
    const link = await t.alice.m.createInviteLink(t.ws)
    slowRemoval(t.alice, t.carol)
    await t.bob.m.leave(t.ws)
    await t.bob.m.joinWithLink(link)
    await ok(() => active(t.bob, t.ws, t.general), t.all, 'he is back in the workspace and #general', 20_000)
  }, 300_000)

  // Regression: only the lowest-keyed remaining device took a leaver's devices out, with no fallback if it was away.
  test('someone leaves while the device that would take him out of the group is away: another device does', async () => {
    const t = await team()
    const [first, second] = [t.alice, t.carol].sort((a, b) => (a.d < b.d ? -1 : 1))
    hurry(second)
    await offline(first)
    await t.bob.m.leave(t.ws)
    await ok(async () => !(await devicesIn(second, t.ws)).includes(t.bob.d), [second, t.bob], 'his device is out of the group on the device that is still here', 10_000)
  }, 300_000)

  /** Bob (phone and laptop) leaves Alice's workspace on the phone, and uses a link of hers again on the phone, ten minutes later as far as the rate limits go. */
  async function bobComesBack () {
    const t = await bobOnTwoDevices()
    const { bob2, all } = t
    const link = await t.alice.m.createInviteLink(t.ws)
    await ok(() => (bob2.m.chat(t.ws)!.links ?? []).length === 1, all, 'the link is known')
    await t.bob.m.leave(t.ws)
    await ok(() => persons(t.alice, t.ws).length === 2 && state(bob2, t.ws) === 'left' && state(bob2, t.dev) === 'left', all, 'Bob is out on both devices')
    await ok(async () => !(await devicesIn(t.alice, t.ws)).some(k => k === t.bob.d || k === bob2.d), all, 'and out of the workspace\'s group')
    tenMinutesLater(...all)
    await t.bob.m.joinWithLink(link)
    await ok(() => active(t.bob, t.ws, t.general), all, 'the phone is back in the workspace and #general')
    await quiet(all, 2000)
    return t
  }

  test('using the link again after ten minutes: back in the workspace and #general on the phone (not in the other channels he was in), listed by everyone', async () => {
    const t = await bobComesBack()
    const { bob2, dev, leads } = t
    await ok(() => samePersons([t.alice, t.bob, t.carol], t.ws, [t.alice.w, t.bob.w, t.carol.w]) && samePersons([t.alice, t.bob, t.carol], t.general, [t.alice.w, t.bob.w, t.carol.w]), t.all, 'everyone lists him again')
    // Channels beyond the default are his to join again, and the private one needs an invitation.
    expect(t.bob.m.chat(dev)?.state).toBe('left')
    expect(t.bob.m.chat(leads)?.state).toBe('left')
    expect(t.bob.m.channelDirectory(t.ws).find(e => e.id === dev)).toMatchObject({ joined: false })
    const keys = await devicesIn(t.alice, t.general)
    expect(keys.filter(k => k === t.bob.d).length).toBe(1)
    await t.bob.m.send(t.general, 'back again')
    await ok(() => [t.alice, t.carol, t.bob].every(d => bodies(d, t.general).includes('back again')), t.all, 'the others read him')
    expect(bob2.m.chat(t.ws)).toBeDefined()
  }, 400_000)

  // Regression: his laptop was put back in the groups by its sibling, but its chats stayed `left` and never showed again.
  test('and his laptop is back in them too', async () => {
    const t = await bobComesBack()
    await ok(() => active(t.bob2, t.ws, t.general), t.all, 'the laptop shows the workspace and #general again', 15_000)
  }, 400_000)

  // Regression: `onLobby` ignored a request for a chat it had as `left`, so an invitation after leaving never arrived.
  // Alice is one of Bob's contacts, so her invitation is accepted straight away rather than waiting in Requests.
  test('leaving the workspace and being invited by identifier again: the invitation reaches him', async () => {
    const t = await team()
    await t.bob.m.leave(t.ws)
    await ok(() => persons(t.alice, t.ws).length === 2 && state(t.bob, t.general) === 'left', t.all, 'Bob is out')
    await t.alice.m.addPeople(t.ws, [t.bob.w])
    await ok(() => snap(t.bob).requests.some(r => r.id === t.ws) || state(t.bob, t.ws) === 'joining' || state(t.bob, t.ws) === 'active', t.all, 'the invitation reaches him', 8000)
  }, 300_000)

  test('removed by an admin, then invited by identifier again by that admin: the invitation shows in Requests', async () => {
    const t = await team()
    await t.alice.m.removePerson(t.ws, t.bob.w)
    await ok(() => state(t.bob, t.ws) === 'left' && persons(t.carol, t.ws).length === 2, t.all, 'Bob is out')
    await t.alice.m.addPeople(t.ws, [t.bob.w])
    await ok(() => snap(t.bob).requests.some(r => r.id === t.ws) || state(t.bob, t.ws) === 'joining' || state(t.bob, t.ws) === 'active', t.all, 'the invitation reaches him', 8000)
  }, 300_000)
})

// ── 4. Permissions ───────────────────────────────────────────────────────────

describe('only admins change things', () => {
  test('a plain member can\'t rename, change the topic, archive, set defaults, remove or make admins (on either of his devices); promoted he can, demoted he can\'t again, on every device, and his forged change is ignored', async () => {
    const t = await team()
    const bob2 = await sibling(t.server, t.bob, 'Laptop')
    const all = [...t.all, bob2]
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev) && active(bob2, t.ws, t.general), all, '#dev is listed and the laptop is in')
    await t.bob.m.joinChannel(dev)
    await t.carol.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && active(bob2, dev) && active(t.carol, dev), all, 'Bob and Carol are in #dev')

    const plain = [t.bob, bob2, t.carol]
    for (const d of plain) {
      for (const chat of [t.ws, dev]) {
        for (const patch of [{ name: 'taken' }, { topic: 'mine now' }, { archived: true }, { admins: [t.alice.w, d.w] }]) await expect(d.m.updateSpace(chat, patch), `${d.label} ${JSON.stringify(patch)}`).rejects.toThrow(/Only admins/)
        await expect(d.m.removePerson(chat, t.alice.w)).rejects.toThrow(/Only admins/)
      }
      await expect(d.m.updateSpace(t.ws, { defaults: [] })).rejects.toThrow(/Only admins/)
      await expect(d.m.updateSpace(t.ws, { about: 'ours' })).rejects.toThrow(/Only admins/)
    }

    // Promoted: Bob may, on both devices, and he makes Carol an admin too.
    await t.alice.m.updateSpace(t.ws, { admins: [t.alice.w, t.bob.w] })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.admins.includes(t.bob.w)), all, 'Bob is an admin on every device')
    await t.bob.m.updateSpace(t.ws, { name: 'Babbage HQ', about: 'the HQ' })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.name === 'Babbage HQ'), all, 'his rename reaches everyone')
    await bob2.m.updateSpace(t.ws, { admins: [t.alice.w, t.bob.w, t.carol.w] })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.admins.length === 3), all, 'Carol is an admin on every device')
    await t.carol.m.updateSpace(t.ws, { about: 'by Carol' })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.about === 'by Carol'), all, 'and her change reaches everyone')

    // Demoted by Alice: neither of Bob's devices may, and what he forges is ignored.
    await t.alice.m.updateSpace(t.ws, { admins: [t.alice.w, t.carol.w] })
    await ok(() => all.every(d => !d.m.chat(t.ws)!.x!.admins.includes(t.bob.w)), all, 'Bob is demoted on every device')
    for (const d of [t.bob, bob2]) {
      await expect(d.m.updateSpace(t.ws, { name: 'still mine' })).rejects.toThrow(/Only admins/)
      await expect(d.m.removePerson(t.ws, t.carol.w)).rejects.toThrow(/Only admins/)
    }
    const x = t.alice.m.chat(t.ws)!.x!
    await forge(t.bob.m, t.ws, 'bsv.state', { state: { ...x, name: 'pwned', admins: [t.bob.w], rev: x.rev + 1, by: t.bob.w, at: new Date().toISOString() } })
    await forge(bob2.m, t.ws, 'bsv.kick', { person: t.carol.w })
    await quiet(all, 3000)
    for (const d of all) expect(d.m.chat(t.ws)!.x, d.label).toMatchObject({ name: 'Babbage HQ', admins: [t.alice.w, t.carol.w], rev: x.rev })
    expect(active(t.carol, t.ws, t.general)).toBe(true)
    expect(persons(t.alice, t.ws)).toContain(t.carol.w)
    // Control: Alice's own change still goes through.
    await t.alice.m.updateSpace(t.ws, { name: 'Babbage' })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.name === 'Babbage'), all, 'a real admin\'s change is taken')
  }, 400_000)

  test('a non-admin\'s forged hidden messages (state, kick, directory, link, delete, edit) are ignored on every device, second devices included', async () => {
    const t = await team()
    const alice2 = await sibling(t.server, t.alice, 'Laptop')
    const carol2 = await sibling(t.server, t.carol, 'Laptop')
    const all = [...t.all, alice2, carol2]
    const watchers = [t.alice, alice2, t.carol, carol2]
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev) && active(alice2, t.ws, t.general, dev) && active(carol2, t.ws, t.general), all, 'the laptops are in')
    await t.bob.m.joinChannel(dev)
    await t.carol.m.joinChannel(dev)
    await ok(() => active(t.bob, dev) && active(t.carol, dev) && active(carol2, dev), all, 'everyone is in #dev')
    const link = await t.alice.m.createInviteLink(t.ws)
    const original = (await t.alice.m.send(dev, 'the original'))!
    await ok(() => watchers.every(d => bodies(d, dev).includes('the original') && (d.m.chat(t.ws)!.links ?? []).length === 1), all, 'the message and the link are everywhere')
    await quiet(all, 500)
    const before = { ws: t.alice.m.chat(t.ws)!.x!, dev: t.alice.m.chat(dev)!.x!, dir: t.alice.m.chat(t.ws)!.dir![dev], links: t.alice.m.chat(t.ws)!.links! }
    const at = new Date().toISOString()
    await forge(t.bob.m, dev, 'bsv.state', { state: { ...before.dev, name: 'pwned', admins: [t.bob.w], rev: before.dev.rev + 1, by: t.bob.w, at } })
    await forge(t.bob.m, dev, 'bsv.kick', { person: t.carol.w })
    await forge(t.bob.m, dev, 'bsv.delete', { message: original })
    await forge(t.bob.m, dev, 'bsv.edit', { message: original, text: 'edited by Bob' })
    await forge(t.bob.m, t.ws, 'bsv.state', { state: { ...before.ws, name: 'pwned', admins: [t.bob.w], defaults: [], rev: before.ws.rev + 1, by: t.bob.w, at } })
    await forge(t.bob.m, t.ws, 'bsv.dir', { entry: { ...before.dir, name: 'pwned', archived: true, rev: before.dir.rev + 1, at } })
    await forge(t.bob.m, t.ws, 'bsv.link', { link: { h: sha256Hex(link.token), by: t.alice.w, revoked: true } })
    await forge(t.bob.m, t.ws, 'bsv.kick', { person: t.carol.w })
    await forge(t.bob.m, t.ws, 'bsv.kick', { person: t.alice.w })
    await t.bob.m.send(dev, 'canary')
    await ok(() => watchers.every(d => bodies(d, dev).includes('canary')), all, 'the canary arrives after the forgeries')
    await quiet(all, 3000)
    for (const d of watchers) {
      expect(d.m.chat(t.ws)!.x, d.label).toEqual(before.ws)
      expect(d.m.chat(dev)!.x, d.label).toEqual(before.dev)
      expect(d.m.chat(t.ws)!.dir![dev], d.label).toEqual(before.dir)
      expect(d.m.chat(t.ws)!.links!.map(l => l.revoked), d.label).toEqual([undefined])
      const message = d.m.messagesOf(dev).find(m => m.id === original)!
      expect(message, d.label).toMatchObject({ body: 'the original' })
      expect(message.deleted, d.label).toBeFalsy()
      expect(message.edited, d.label).toBeFalsy()
    }
    for (const d of [t.carol, carol2]) expect(active(d, t.ws, t.general, dev), d.label).toBe(true)
    expect(persons(t.alice, dev)).toContain(t.carol.w)
    // The link still works.
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(link)
    await ok(() => active(dave, t.ws, t.general), [...all, dave], 'the link lets Dave in')
    // Control: Alice's own admin changes are taken everywhere.
    await t.alice.m.updateSpace(dev, { name: 'engineering' })
    await ok(() => watchers.every(d => d.m.chat(dev)!.x!.name === 'engineering'), all, 'a real admin\'s change is taken')
  }, 400_000)
})

describe('who may delete other people\'s messages', () => {
  test('its sender, the channel\'s admins, and the workspace\'s admins; a plain member never; a demoted admin loses it on every device and her forged delete is ignored', async () => {
    const t = await team()
    const bob2 = await sibling(t.server, t.bob, 'Laptop')
    const dave = await person(t.server, 'Mac')
    await dave.m.joinWithLink(await t.alice.m.createInviteLink(t.ws))
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    const all = [...t.all, bob2, dave]
    await ok(() => active(dave, t.ws, t.general) && active(bob2, t.ws, t.general) && all.every(d => d.m.channelDirectory(t.ws).some(e => e.id === dev)), all, 'everyone is in and sees #dev')
    for (const d of [t.bob, t.carol, dave]) await d.m.joinChannel(dev)
    await ok(() => [t.bob, bob2, t.carol, dave].every(d => active(d, dev)), all, 'everyone is in #dev')
    // Alice: workspace admin and #dev's admin. Bob: workspace admin only. Carol: #dev's admin only. Dave: plain.
    await t.alice.m.updateSpace(t.ws, { admins: [t.alice.w, t.bob.w] })
    await t.alice.m.updateSpace(dev, { admins: [t.alice.w, t.carol.w] })
    await ok(() => all.every(d => d.m.chat(t.ws)!.x!.admins.includes(t.bob.w) && d.m.chat(dev)!.x!.admins.includes(t.carol.w)), all, 'the admins are known everywhere')
    const sent = async (d: Dev, chat: string, text: string) => { const id = (await d.m.send(chat, text))!; await ok(() => all.every(x => bodies(x, chat).includes(text)), all, `${text} is read everywhere`); return id }
    const gone = (chat: string, id: string, who: Dev[] = all) => who.every(d => { const m = d.m.messagesOf(chat).find(x => x.id === id); return !m || m.deleted === true })
    const alices = await sent(t.alice, dev, 'alice in dev')
    const d1 = await sent(dave, dev, 'dave one')
    const d2 = await sent(dave, dev, 'dave two')
    const g1 = await sent(dave, t.general, 'dave general one')
    const g2 = await sent(dave, t.general, 'dave general two')
    const g3 = await sent(dave, t.general, 'dave general three')

    await expect(dave.m.remove(dev, alices)).rejects.toThrow(/Only its sender or an admin/)
    await expect(t.carol.m.remove(t.general, g1)).rejects.toThrow(/Only its sender or an admin/)
    // The channel's admin, in her channel.
    await t.carol.m.remove(dev, d1)
    await ok(() => gone(dev, d1), all, 'Carol\'s removal reaches every device')
    expect((await t.bob.m.searchMessages('dave one')).filter(m => m.chat === dev)).toEqual([])
    // The workspace's admin, in every channel, from either device.
    await t.bob.m.remove(dev, d2)
    await bob2.m.remove(t.general, g1)
    await ok(() => gone(dev, d2) && gone(t.general, g1), all, 'Bob\'s removals reach every device')
    // His own message, by its sender; and a message already removed can't be removed twice.
    await dave.m.remove(t.general, g3)
    await ok(() => gone(t.general, g3), all, 'Dave removes his own')
    // Demoted: Bob can't, on either device, and a forged delete is ignored by everyone.
    await t.alice.m.updateSpace(t.ws, { admins: [t.alice.w] })
    await ok(() => all.every(d => !d.m.chat(t.ws)!.x!.admins.includes(t.bob.w)), all, 'Bob is demoted everywhere')
    for (const d of [t.bob, bob2]) await expect(d.m.remove(t.general, g2)).rejects.toThrow(/Only its sender or an admin/)
    await forge(t.bob.m, t.general, 'bsv.delete', { message: g2 })
    await forge(bob2.m, t.general, 'bsv.delete', { message: g2 })
    await quiet(all, 2500)
    for (const d of all) expect(d.m.messagesOf(t.general).find(m => m.id === g2), d.label).toMatchObject({ body: 'dave general two' })
    expect((await t.carol.m.searchMessages('dave general two')).map(m => m.id)).toEqual([g2])
    expect(hardErrors()).toEqual([])
  }, 500_000)
})

// ── 5. Several workspaces at once ────────────────────────────────────────────

interface Multi { server: FakeServer; alice: Dev; bob: Dev; carol: Dev; dave: Dev; eve: Dev; all: Dev[]; alpha: string; beta: string; gamma: string
  g: { alpha: string; beta: string; gamma: string }; dev: { alpha: string; beta: string }; leads: string; old: string; ids: Record<string, string> }

/**
 * Three workspaces with overlapping people, each with its own #general; #dev in two of them.
 * Alpha (Alice): Alice, Bob, Carol, plus a private #leads (Alice, Carol) and an archived #old (Alice, Carol).
 * Beta (Bob): Bob, Carol, Dave. Gamma (Eve): Eve, Carol, Dave. Carol is in all three.
 */
async function threeWorkspaces (): Promise<Multi> {
  const server = new FakeServer()
  const keys = { alice: PrivateKey.fromRandom(), bob: PrivateKey.fromRandom(), carol: PrivateKey.fromRandom(), dave: PrivateKey.fromRandom(), eve: PrivateKey.fromRandom() }
  const everyone = Object.values(keys).map(k => k.toPublicKey().toString())
  const dev = (name: keyof typeof keys, label: string) => device(server, keys[name], label, everyone)
  const alice = await dev('alice', 'Mac'); const bob = await dev('bob', 'Pixel'); const carol = await dev('carol', 'iPhone'); const dave = await dev('dave', 'Laptop'); const eve = await dev('eve', 'Tablet')
  const all = [alice, bob, carol, dave, eve]
  const alpha = await alice.m.createWorkspace('Alpha')
  const beta = await bob.m.createWorkspace('Beta')
  const gamma = await eve.m.createWorkspace('Gamma')
  const general = (d: Dev, ws: string) => d.m.chat(ws)!.x!.defaults![0]
  const g = { alpha: general(alice, alpha), beta: general(bob, beta), gamma: general(eve, gamma) }
  await alice.m.addPeople(alpha, [bob.w, carol.w])
  await bob.m.addPeople(beta, [carol.w, dave.w])
  await eve.m.addPeople(gamma, [carol.w, dave.w])
  await ok(() => active(bob, alpha, g.alpha, beta, g.beta) && active(carol, alpha, g.alpha, beta, g.beta, gamma, g.gamma) && active(dave, beta, g.beta, gamma, g.gamma), all, 'everyone is in their workspaces and #general', 90_000)
  const devA = await alice.m.createChannel(alpha, 'dev')
  const devB = await bob.m.createChannel(beta, 'dev')
  const leads = await alice.m.createChannel(alpha, 'leads', { private: true })
  const old = await alice.m.createChannel(alpha, 'old')
  await ok(() => carol.m.channelDirectory(alpha).some(e => e.id === devA) && carol.m.channelDirectory(beta).some(e => e.id === devB) && dave.m.channelDirectory(beta).some(e => e.id === devB) && carol.m.channelDirectory(alpha).some(e => e.id === old), all, 'the channels are listed', 60_000)
  await carol.m.joinChannel(devA); await carol.m.joinChannel(devB); await dave.m.joinChannel(devB); await carol.m.joinChannel(old)
  await alice.m.addPeople(leads, [carol.w])
  await ok(() => active(carol, devA, devB, old, leads) && active(dave, devB) && persons(alice, old).length === 2 && persons(bob, devB).length === 3, all, 'the channels are joined', 90_000)
  await alice.m.updateSpace(old, { archived: true })
  const say = async (d: Dev, chat: string, text: string) => (await d.m.send(chat, text))!
  const ids: Record<string, string> = {}
  ids.alphaStandup = await say(alice, g.alpha, 'standup at ten'); await say(bob, g.alpha, 'alpha ping')
  await say(alice, devA, 'standup in dev'); await say(alice, leads, 'leads only: standup')
  ids.betaStandup = await say(bob, g.beta, 'standup at ten'); await say(dave, g.beta, 'beta ping'); await say(dave, g.beta, 'beta ping again')
  await say(dave, devB, 'standup moved to eleven')
  ids.gammaStandup = await say(eve, g.gamma, 'standup at ten'); await say(dave, g.gamma, 'gamma ping'); await say(eve, g.gamma, 'gamma ping again'); await say(eve, g.gamma, 'gamma ping three')
  const unreadWanted = { [g.alpha]: 2, [devA]: 1, [leads]: 1, [g.beta]: 3, [devB]: 1, [g.gamma]: 4 }
  await ok(() => Object.entries(unreadWanted).every(([chat, n]) => bodies(carol, chat).length >= n), all, 'Carol has read everything sent', 90_000)
  await quiet(all, 800)
  return { server, alice, bob, carol, dave, eve, all, alpha, beta, gamma, g, dev: { alpha: devA, beta: devB }, leads, old, ids }
}

describe('one person in three workspaces', () => {
  let w: Multi
  beforeAll(async () => { keeping = true; try { w = await threeWorkspaces() } finally { keeping = false } }, 400_000)
  afterAll(async () => { for (const m of kept.splice(0)) await m.close() })
  const wsOf = (d: Dev, chat: string) => d.m.chat(chat)?.x?.ws ?? chat
  const wsName = (d: Dev, chat: string) => d.m.chat(wsOf(d, chat))?.x?.name
  const unreadIn = (d: Dev, ws: string) => snap(d).chats.filter(c => c.x?.kind === 'channel' && c.x.ws === ws).reduce((n, c) => n + c.unread, 0)

  test('the three #general channels are different chats with the same name, and each workspace lists only its own channels', async () => {
    const { carol, alpha, beta, gamma, g, dev } = w
    expect(new Set([g.alpha, g.beta, g.gamma]).size).toBe(3)
    for (const [ws, id] of [[alpha, g.alpha], [beta, g.beta], [gamma, g.gamma]] as const) {
      expect(carol.m.chat(id)!.x).toMatchObject({ kind: 'channel', name: 'general', ws })
      expect(channelIds(carol, ws).includes(id)).toBe(true)
    }
    expect(carol.m.channelDirectory(alpha).map(e => e.name)).toEqual(['dev', 'general', 'old'])
    expect(carol.m.channelDirectory(beta).map(e => e.name)).toEqual(['dev', 'general'])
    expect(carol.m.channelDirectory(gamma).map(e => e.name)).toEqual(['general'])
    expect(carol.m.channelDirectory(alpha).find(e => e.name === 'dev')!.id).toBe(dev.alpha)
    expect(carol.m.channelDirectory(beta).find(e => e.name === 'dev')!.id).toBe(dev.beta)
    expect(channelIds(carol, alpha)).toEqual(sorted(g.alpha, dev.alpha, w.leads, w.old))
    expect(channelIds(carol, beta)).toEqual(sorted(g.beta, dev.beta))
    expect(channelIds(carol, gamma)).toEqual([g.gamma])
    // Other people's persons lists, workspace by workspace.
    expect(persons(w.alice, alpha)).toEqual(sorted(w.alice.w, w.bob.w, w.carol.w))
    expect(persons(w.bob, beta)).toEqual(sorted(w.bob.w, w.carol.w, w.dave.w))
    expect(persons(w.eve, gamma)).toEqual(sorted(w.eve.w, w.carol.w, w.dave.w))
    expect(w.dave.m.chat(alpha)).toBeUndefined()
    expect(w.bob.m.chat(gamma)).toBeUndefined()
  })

  test('unread counts stay with the workspace their messages came in; reading one channel changes no other', async () => {
    const { carol, dave, alpha, beta, gamma, g, dev, leads } = w
    await ok(() => unreadIn(carol, alpha) === 4 && unreadIn(carol, beta) === 4 && unreadIn(carol, gamma) === 4, w.all, 'Carol\'s unread counts per workspace settle')
    const unread = (d: Dev, chat: string) => snap(d).chats.find(c => c.id === chat)!.unread
    expect([g.alpha, dev.alpha, leads, g.beta, dev.beta, g.gamma].map(c => unread(carol, c))).toEqual([2, 1, 1, 3, 1, 4])
    expect(snap(carol).unread).toBe(12)
    // Dave wrote most of Beta's messages, so he has only what others said.
    await ok(() => unreadIn(dave, beta) === 1 && unreadIn(dave, gamma) === 3, w.all, 'Dave\'s unread counts settle')
    expect(snap(dave).unread).toBe(4)
    await carol.m.markRead(g.beta)
    await ok(() => unread(carol, g.beta) === 0, w.all, 'Beta\'s #general is read')
    expect([g.alpha, dev.alpha, leads, dev.beta, g.gamma].map(c => unread(carol, c))).toEqual([2, 1, 1, 1, 4])
    expect(snap(carol).unread).toBe(9)
    expect(unread(dave, g.beta)).toBe(1)
    await carol.m.markRead(dev.beta)
    await ok(() => unread(carol, dev.beta) === 0, w.all, 'Beta\'s #dev is read')
    expect(unreadIn(carol, alpha)).toBe(4)
    expect(unreadIn(carol, gamma)).toBe(4)
  })

  test('threads stay in their own chat and workspace: counts, followers, unread, and the chat itself shows no replies', async () => {
    const { carol, bob, dave, eve, g, ids } = w
    const reply = async (d: Dev, chat: string, parent: string, text: string) => d.m.send(chat, text, { thread: parent })
    await reply(dave, g.beta, ids.betaStandup, 'works for beta')
    await reply(dave, g.beta, ids.betaStandup, 'works for beta, really')
    await reply(dave, g.gamma, ids.gammaStandup, 'works for gamma')
    await ok(() => carol.m.threadInfo(g.beta, ids.betaStandup).count === 2 && carol.m.threadInfo(g.gamma, ids.gammaStandup).count === 1, w.all, 'the replies reach Carol')
    await carol.m.followThread(g.beta, ids.betaStandup, true)
    await carol.m.followThread(g.gamma, ids.gammaStandup, true)
    await ok(() => snap(carol).threads.length === 2, w.all, 'two followed threads')
    expect(snap(carol).threads.map(t => [t.chat, t.parent, t.count, t.unread]).sort()).toEqual([[g.beta, ids.betaStandup, 2, 2], [g.gamma, ids.gammaStandup, 1, 1]].sort())
    expect(snap(carol).threadUnread).toBe(3)
    // The same words in the other workspaces' #general have no thread.
    expect(carol.m.threadInfo(g.alpha, ids.alphaStandup)).toMatchObject({ count: 0, unread: 0, followed: false })
    expect(carol.m.threadInfo(g.alpha, ids.betaStandup)).toMatchObject({ count: 0 })
    expect(carol.m.threadInfo(g.gamma, ids.betaStandup)).toMatchObject({ count: 0 })
    expect(bodies(carol, g.beta)).not.toContain('works for beta')
    // Bob is in Beta only (of the two): his thread is Beta's, and he has none in Gamma.
    expect(bob.m.threadInfo(g.beta, ids.betaStandup)).toMatchObject({ count: 2, persons: [dave.w] })
    expect(bob.m.chat(g.gamma)).toBeUndefined()
    expect(eve.m.threadInfo(g.gamma, ids.gammaStandup)).toMatchObject({ count: 1, persons: [dave.w] })
    expect(eve.m.chat(g.beta)).toBeUndefined()
    // Reading one thread leaves the other's unread alone.
    await carol.m.markThreadRead(g.beta, ids.betaStandup)
    await ok(() => snap(carol).threadUnread === 1, w.all, 'only Gamma\'s reply is unread')
    expect(carol.m.threadInfo(g.gamma, ids.gammaStandup).unread).toBe(1)
  })

  test('search finds messages from every workspace you are in, each tagged with its own workspace, and none from workspaces you are not in', async () => {
    const { alice, bob, carol, dave, g, dev, leads } = w
    const tagged = async (d: Dev, q: string) => (await d.m.searchMessages(q)).map(m => `${wsName(d, m.chat)}/${d.m.chat(m.chat)!.name}`).sort()
    expect(await tagged(carol, 'standup')).toEqual(['Alpha/dev', 'Alpha/general', 'Alpha/leads', 'Beta/dev', 'Beta/general', 'Gamma/general'])
    // The same words in three chats all called #general: three results, one per workspace.
    const same = await carol.m.searchMessages('standup at ten')
    expect(same.map(m => m.chat).sort()).toEqual(sorted(g.alpha, g.beta, g.gamma))
    expect(await tagged(carol, 'standup at ten')).toEqual(['Alpha/general', 'Beta/general', 'Gamma/general'])
    expect(await tagged(carol, 'works for')).toEqual(['Beta/general', 'Beta/general', 'Gamma/general'])
    // People in fewer workspaces see fewer, never another workspace's.
    expect(await tagged(bob, 'standup')).toEqual(['Alpha/general', 'Beta/dev', 'Beta/general'])
    expect(await tagged(dave, 'standup')).toEqual(['Beta/dev', 'Beta/general', 'Gamma/general'])
    expect(await tagged(alice, 'ping')).toEqual(['Alpha/general'])
    expect(await tagged(dave, 'alpha ping')).toEqual([])
    expect(new Set((await carol.m.searchMessages('standup')).map(m => m.chat))).toEqual(new Set([g.alpha, dev.alpha, leads, g.beta, dev.beta, g.gamma]))
  })

  test('"in common" lists, per person, the workspaces and channels you both are in (private ones too, archived ones not), from either side', async () => {
    const { alice, bob, carol, dave, eve, alpha, beta, gamma, g, dev, leads } = w
    const common = (d: Dev, other: Dev) => sharedSpaces(snap(d).chats, other.w, d.w).map(s => [s.ws.name, ...s.channels.map(c => (c.private ? '🔒' : '') + c.name)])
    expect(common(carol, alice)).toEqual([['Alpha', 'dev', 'general', '🔒leads']])
    expect(common(alice, carol)).toEqual([['Alpha', 'dev', 'general', '🔒leads']])
    expect(common(carol, bob)).toEqual([['Alpha', 'general'], ['Beta', 'dev', 'general']])
    expect(common(bob, carol)).toEqual([['Alpha', 'general'], ['Beta', 'dev', 'general']])
    expect(common(carol, dave)).toEqual([['Beta', 'dev', 'general'], ['Gamma', 'general']])
    expect(common(dave, carol)).toEqual([['Beta', 'dev', 'general'], ['Gamma', 'general']])
    expect(common(carol, eve)).toEqual([['Gamma', 'general']])
    expect(common(bob, dave)).toEqual([['Beta', 'dev', 'general']])
    expect(common(alice, eve)).toEqual([])
    expect(common(bob, eve)).toEqual([])
    expect(common(carol, carol)).toEqual([])
    // Each channel is its own workspace's (never listed under another with the same name).
    const shared = sharedSpaces(snap(carol).chats, bob.w, carol.w)
    expect(shared.find(s => s.ws.id === alpha)!.channels.map(c => c.id)).toEqual([g.alpha])
    expect(shared.find(s => s.ws.id === beta)!.channels.map(c => c.id).sort()).toEqual(sorted(g.beta, dev.beta))
    expect(shared.some(s => s.ws.id === gamma)).toBe(false)
    expect(shared.flatMap(s => s.channels.map(c => c.id))).not.toContain(dev.alpha)
    expect(shared.flatMap(s => s.channels.map(c => c.id))).not.toContain(leads)
  })

  test('a newcomer by link to one workspace lands in that workspace\'s #general and nowhere else', async () => {
    const { bob, carol, beta, g } = w
    const frank = await person(w.server, 'Mac')
    const link = await bob.m.createInviteLink(beta)
    await frank.m.joinWithLink(link)
    await ok(() => active(frank, beta, g.beta), [...w.all, frank], 'Frank is in Beta and its #general')
    await quiet([...w.all, frank], 1500)
    expect(snap(frank).chats.map(c => c.id).sort()).toEqual(sorted(beta, g.beta))
    expect(frank.m.chat(g.alpha)).toBeUndefined()
    expect(frank.m.chat(g.gamma)).toBeUndefined()
    expect(persons(carol, g.beta)).toContain(frank.w)
    expect(persons(carol, g.alpha)).not.toContain(frank.w)
    expect(persons(carol, g.gamma)).not.toContain(frank.w)
  })

  test('joining #dev in one workspace joins that one only: the same name in another is a different channel', async () => {
    const { bob, alpha, beta, dev } = w
    expect(active(bob, dev.beta)).toBe(true)
    expect(bob.m.channelDirectory(alpha).find(e => e.name === 'dev')).toMatchObject({ id: dev.alpha, joined: false })
    expect(bob.m.channelDirectory(beta).find(e => e.name === 'dev')).toMatchObject({ id: dev.beta, joined: true })
    await bob.m.joinChannel(dev.alpha)
    await ok(() => active(bob, dev.alpha), w.all, 'Bob is in Alpha\'s #dev')
    expect(bob.m.channelDirectory(alpha).find(e => e.id === dev.alpha)).toMatchObject({ joined: true })
    expect(channelIds(bob, alpha)).toEqual(sorted(w.g.alpha, dev.alpha))
    expect(channelIds(bob, beta)).toEqual(sorted(w.g.beta, dev.beta))
    expect(persons(w.carol, dev.alpha)).toContain(bob.w)
    expect(persons(w.carol, dev.beta)).toContain(bob.w)
    expect(w.dave.m.chat(dev.alpha)).toBeUndefined()
  })

  test('leaving one workspace touches neither of the others: they stay active, keep their unread and messages and go on both ways; the one left is gone from lists, search and "in common"', async () => {
    const { alice, bob, carol, dave, eve, alpha, beta, gamma, g, dev, leads, old } = w
    const tagged = async (d: Dev, q: string) => (await d.m.searchMessages(q)).map(m => `${wsName(d, m.chat)}/${d.m.chat(m.chat)!.name}`).sort()
    const before = { alpha: unreadIn(carol, alpha), gamma: unreadIn(carol, gamma), alphaBodies: bodies(carol, g.alpha), gammaBodies: bodies(carol, g.gamma) }
    expect(before.alpha).toBe(4)

    await carol.m.leave(beta)
    expect(state(carol, beta)).toBe('left')
    for (const chat of [g.beta, dev.beta]) expect(state(carol, chat)).toBe('left')
    await ok(() => persons(bob, beta).length === 3 && !persons(bob, beta).includes(carol.w) && !persons(dave, dev.beta).includes(carol.w) && !persons(bob, g.beta).includes(carol.w), w.all, 'Beta lists her no more')
    // Alpha and Gamma: untouched.
    for (const chat of [alpha, g.alpha, dev.alpha, leads, old, gamma, g.gamma]) expect(state(carol, chat), chat).toBe('active')
    expect(unreadIn(carol, alpha)).toBe(before.alpha)
    expect(unreadIn(carol, gamma)).toBe(before.gamma)
    expect(bodies(carol, g.alpha)).toEqual(before.alphaBodies)
    expect(bodies(carol, g.gamma)).toEqual(before.gammaBodies)
    expect(persons(alice, alpha)).toContain(carol.w)
    expect(persons(eve, gamma)).toContain(carol.w)
    expect(sorted(...snap(carol).chats.map(c => c.id))).toEqual(sorted(alpha, g.alpha, dev.alpha, leads, old, gamma, g.gamma))
    // Messages go both ways in the two she is still in, and none of Beta's reach her.
    await alice.m.send(g.alpha, 'alpha after')
    await eve.m.send(g.gamma, 'gamma after')
    await carol.m.send(g.gamma, 'carol in gamma')
    await bob.m.send(g.beta, 'beta after')
    await ok(() => bodies(carol, g.alpha).includes('alpha after') && bodies(carol, g.gamma).includes('gamma after') && bodies(eve, g.gamma).includes('carol in gamma') && bodies(dave, g.beta).includes('beta after') && bodies(dave, g.gamma).includes('carol in gamma'), w.all, 'messages flow where she is, and Beta carries on without her')
    await quiet(w.all, 1500)
    expect(bodies(carol, g.beta)).not.toContain('beta after')
    // Search: no Beta, the rest as before.
    expect(await tagged(carol, 'standup')).toEqual(['Alpha/dev', 'Alpha/general', 'Alpha/leads', 'Gamma/general'])
    expect(await tagged(carol, 'standup at ten')).toEqual(['Alpha/general', 'Gamma/general'])
    // In common, from every side: the workspace she left is no longer shared.
    const common = (d: Dev, other: Dev) => sharedSpaces(snap(d).chats, other.w, d.w).map(s => [s.ws.name, ...s.channels.map(c => c.name)])
    expect(common(carol, bob)).toEqual([['Alpha', 'dev', 'general']])
    expect(common(bob, carol)).toEqual([['Alpha', 'dev', 'general']])
    expect(common(carol, dave)).toEqual([['Gamma', 'general']])
    expect(common(dave, carol)).toEqual([['Gamma', 'general']])
    expect(common(bob, dave)).toEqual([['Beta', 'dev', 'general']])
    // Her followed thread in Beta is gone from Threads; Gamma's stays.
    expect(snap(carol).threads.map(t => t.chat)).toEqual([g.gamma])
    expect(hardErrors()).toEqual([])
  })
})

// ── 6. The same person on two devices ────────────────────────────────────────

describe('a second device through joins, answers and removals', () => {
  /** A new person (not a contact of anyone) on a phone and a laptop. */
  async function daveOnTwoDevices (t: Team) {
    const dave = await person(t.server, 'Phone')
    const dave2 = await sibling(t.server, dave, 'Laptop')
    return { dave, dave2, all: [...t.all, dave, dave2] }
  }

  test('an invitation by identifier reaches both devices; accepted on the laptop, both are in the workspace and #general exactly once, and the phone\'s request goes away', async () => {
    const t = await team()
    const { dave, dave2, all } = await daveOnTwoDevices(t)
    await t.alice.m.addPeople(t.ws, [dave.w])
    await ok(() => snap(dave).requests.some(r => r.id === t.ws) && snap(dave2).requests.some(r => r.id === t.ws), all, 'both devices show the invitation')
    await dave2.m.accept(t.ws)
    await ok(() => active(dave, t.ws, t.general) && active(dave2, t.ws, t.general), all, 'both devices are in the workspace and #general')
    await ok(() => snap(dave).requests.length === 0 && snap(dave2).requests.length === 0, all, 'no request is left on either')
    await quiet(all, 2500)
    for (const chat of [t.ws, t.general]) {
      const keys = await devicesIn(t.alice, chat)
      expect(keys.filter(k => k === dave.d).length, `phone in ${chat}`).toBe(1)
      expect(keys.filter(k => k === dave2.d).length, `laptop in ${chat}`).toBe(1)
      expect(samePersons(all, chat, [t.alice.w, t.bob.w, t.carol.w, dave.w]), chat).toBe(true)
    }
    expect(t.bob.m.devicesOf(dave.w).length).toBe(2)
    expect(t.alice.m.membersOf(t.ws).find(m => m.person === dave.w)).toMatchObject({ devices: 2 })
    await dave.m.send(t.general, 'from the phone')
    await dave2.m.send(t.general, 'from the laptop')
    await ok(() => all.every(d => bodies(d, t.general).includes('from the phone') && bodies(d, t.general).includes('from the laptop')), all, 'both devices read both')
    expect(hardErrors()).toEqual([])
  }, 400_000)

  test('declined on one device: the other shows nothing either, and neither is in anything', async () => {
    const t = await team()
    const { dave, dave2, all } = await daveOnTwoDevices(t)
    await t.alice.m.addPeople(t.ws, [dave.w])
    await ok(() => snap(dave).requests.length === 1 && snap(dave2).requests.length === 1, all, 'both devices show the invitation')
    await dave.m.decline(t.ws)
    await ok(() => state(dave2, t.ws) === 'declined' && snap(dave2).requests.length === 0, all, 'the laptop follows')
    await quiet(all, 2000)
    for (const d of [dave, dave2]) { expect(snap(d).chats).toEqual([]); expect(await hasGroup(d, t.ws)).toBe(false) }
    expect((await devicesIn(t.alice, t.ws)).length).toBe(3)
  }, 300_000)

  test('a link used on the phone: the laptop gets the workspace and #general by itself, once each', async () => {
    const t = await team()
    const { dave, dave2, all } = await daveOnTwoDevices(t)
    // The laptop is known to the phone first (they share a profile), as when both are open.
    await quiet(all, 800)
    await dave.m.joinWithLink(await t.alice.m.createInviteLink(t.ws))
    await ok(() => active(dave, t.ws, t.general), all, 'the phone is in')
    await ok(() => active(dave2, t.ws, t.general), all, 'the laptop is in the workspace and #general')
    await quiet(all, 2500)
    for (const chat of [t.ws, t.general]) {
      const keys = await devicesIn(t.alice, chat)
      expect(keys.filter(k => k === dave.d).length, `phone in ${chat}`).toBe(1)
      expect(keys.filter(k => k === dave2.d).length, `laptop in ${chat}`).toBe(1)
    }
    expect(samePersons(all, t.ws, [t.alice.w, t.bob.w, t.carol.w, dave.w])).toBe(true)
    expect(hardErrors()).toEqual([])
  }, 400_000)

  test('removed by an admin: both of his devices are out of the workspace and its channels (one was off at the time), flagged as removed, and nothing new reaches either', async () => {
    const t = await bobOnTwoDevices()
    const { bob2, dev, leads, mine, all } = t
    await offline(bob2)
    await t.alice.m.removePerson(t.ws, t.bob.w)
    await t.alice.m.send(dev, 'after the removal')
    await ok(() => mine.every(c => state(t.bob, c) === 'left') && persons(t.carol, dev).length === 2 && persons(t.carol, t.ws).length === 2, [t.alice, t.bob, t.carol], 'the phone is out of everything')
    await back(t.server, bob2)
    await ok(() => mine.every(c => state(bob2, c) === 'left'), all, 'the laptop is out of everything when it is back')
    await quiet(all, 2000)
    for (const d of [t.bob, bob2]) {
      for (const chat of mine) {
        expect(d.m.chat(chat)!.removed, `${d.label} ${chat}`).toBe(true)
        expect(bodies(d, chat)).not.toContain('after the removal')
        expect(await hasGroup(d, chat)).toBe(false)
      }
      expect(snap(d).chats).toEqual([])
    }
    expect(samePersons([t.alice, t.carol], t.ws, [t.alice.w, t.carol.w])).toBe(true)
    expect(persons(t.alice, leads)).toEqual([t.alice.w])
    // He can't put himself back with a bsv.join into a channel, and his devices can't talk into it.
    await expect(t.bob.m.joinChannel(dev)).rejects.toThrow(/isn't open/)
    expect(hardErrors()).toEqual([])
  }, 400_000)

  test('a second device added after the person is in a workspace with channels gets them all, and a person who then leaves on it takes the phone out too', async () => {
    const t = await team()
    const dev = await t.alice.m.createChannel(t.ws, 'dev')
    await ok(() => t.bob.m.channelDirectory(t.ws).some(e => e.id === dev), t.all, '#dev is listed')
    await t.bob.m.joinChannel(dev)
    await ok(() => active(t.bob, dev), t.all, 'Bob is in #dev')
    const bob2 = await sibling(t.server, t.bob, 'Laptop')
    const all = [...t.all, bob2]
    await ok(() => active(bob2, t.ws, t.general, dev), all, 'the new laptop has everything')
    await bob2.m.leave(dev)
    await ok(() => state(t.bob, dev) === 'left' && persons(t.alice, dev).length === 1, all, 'leaving on the laptop takes the phone out of #dev too')
    expect(active(t.bob, t.ws, t.general) && active(bob2, t.ws, t.general)).toBe(true)
    await bob2.m.leave(t.ws)
    await ok(() => state(t.bob, t.ws) === 'left' && state(t.bob, t.general) === 'left' && persons(t.carol, t.ws).length === 2, all, 'and so does leaving the workspace')
  }, 400_000)
})
