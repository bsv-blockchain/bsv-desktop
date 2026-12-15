/**
 * Workspaces and channels at the edges (src/lib/services/messaging/messenger.ts, spaces.ts), with
 * real MLS between real wallets over an in-memory MessageBox.
 *
 * Covers: default channels (a default that was archived, defaults changed by an admin, a member who
 * left a default, the rules that clean a defaults list); a second device of the same profile
 * (workspaces, channels, pins, links and chosen names through history and links); leaving a
 * workspace on one device leaving its channels on all; and history imported over a chat that has
 * workspace state. Bugs found along the way are kept as regression tests, each with a comment saying what was wrong.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { applyDirEntry, cleanState, joinDelayMs } from '../src/lib/services/messaging/spaces'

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

const opened: Messenger[] = []
afterEach(async () => { for (const m of opened.splice(0)) await m.close() })
const errors: Error[] = []

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = [], kv = new MemoryKv()) {
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: new ProtoWallet(root) as any, messageBox: server.clientFor(w), kv, random, deviceLabel: label, isContact: p => contacts.includes(p), onError: e => errors.push(e) })
  opened.push(m)
  return { m, w, kv }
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
async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 120) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
  return check()
}

/** Alice's workspace with Bob (a contact of Alice) in it and in #general. */
async function workspaceWithTwo () {
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString()])
  const ws = await alice.m.createWorkspace('Babbage')
  await alice.m.addPeople(ws, [bob.w])
  const general = alice.m.chat(ws)!.x!.defaults![0]
  expect(await until(() => bob.m.chat(ws)?.state === 'active' && bob.m.chat(general)?.state === 'active', [alice.m, bob.m])).toBe(true)
  return { server, aliceKey, alice, bob, ws, general }
}

// ── Default channels ─────────────────────────────────────────────────────────

describe('default channels', () => {
  test('a member joining a workspace whose default channel was archived stays out of it; it can\'t be joined by hand, and nothing is reported', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString()])
    const ws = await alice.m.createWorkspace('Babbage')
    const general = alice.m.chat(ws)!.x!.defaults![0]
    const news = await alice.m.createChannel(ws, 'news')
    await alice.m.updateSpace(ws, { defaults: [general, news] })
    await alice.m.updateSpace(general, { archived: true })
    expect(alice.m.chat(general)!.x!.archived).toBe(true)
    expect(alice.m.channelDirectory(ws).find(e => e.id === general)?.archived).toBe(true)
    await expect(alice.m.send(general, 'anyone?')).rejects.toThrow(/archived/)

    errors.length = 0
    await alice.m.addPeople(ws, [bob.w])
    expect(await until(() => bob.m.chat(ws)?.state === 'active' && bob.m.chat(news)?.state === 'active', [alice.m, bob.m])).toBe(true)
    await sleep(2500)
    await settle(alice.m, bob.m)
    // The other default is joined; the archived one is listed as archived and not joined.
    expect(bob.m.chat(general)).toBeUndefined()
    expect(alice.m.chat(general)!.persons).toEqual([alice.w])
    expect(bob.m.channelDirectory(ws).find(e => e.id === general)).toMatchObject({ archived: true, joined: false })
    expect(bob.m.chat(ws)!.x!.defaults).toEqual([general, news])
    await expect(bob.m.joinChannel(general)).rejects.toThrow(/isn't open/)
    expect(bob.m.chat(general)).toBeUndefined()
    expect(errors).toEqual([])

    // Unarchived later: not joined behind Bob's back (defaults are for the day he arrives), but open.
    await alice.m.updateSpace(general, { archived: false })
    expect(await until(() => bob.m.channelDirectory(ws).find(e => e.id === general)?.archived !== true, [alice.m, bob.m])).toBe(true)
    await sleep(1500)
    await settle(alice.m, bob.m)
    expect(bob.m.chat(general)).toBeUndefined()
    await bob.m.joinChannel(general)
    expect(await until(() => bob.m.chat(general)?.state === 'active', [alice.m, bob.m])).toBe(true)
  }, 300_000)

  test('defaults changed by an admin: new members follow the new list, members already in aren\'t moved, bad ids are dropped, a non-admin can\'t', async () => {
    const { server, aliceKey, alice, bob, ws, general } = await workspaceWithTwo()
    const dev = await alice.m.createChannel(ws, 'dev')
    const random2 = await alice.m.createChannel(ws, 'random')
    const secret = await alice.m.createChannel(ws, 'leads', { private: true })
    await settle(alice.m, bob.m)

    await expect(bob.m.updateSpace(ws, { defaults: [] })).rejects.toThrow(/admins/)
    // Only channels in the directory: made-up ids, the private channel and repeats are dropped.
    await alice.m.updateSpace(ws, { defaults: [dev, 'nonsense', secret, dev, '66666666-6666-4666-8666-666666666666'] })
    expect(alice.m.chat(ws)!.x!.defaults).toEqual([dev])
    await settle(alice.m, bob.m)
    expect(bob.m.chat(ws)!.x!.defaults).toEqual([dev])
    // Bob was already in; he isn't moved to #dev, and still is in #general.
    await sleep(2000)
    await settle(alice.m, bob.m)
    expect(bob.m.chat(dev)).toBeUndefined()
    expect(bob.m.chat(general)?.state).toBe('active')

    const carol = await device(server, PrivateKey.fromRandom(), 'iPhone', [aliceKey.toPublicKey().toString()])
    await alice.m.addPeople(ws, [carol.w])
    expect(await until(() => carol.m.chat(dev)?.state === 'active', [alice.m, bob.m, carol.m])).toBe(true)
    await sleep(2000)
    await settle(alice.m, bob.m, carol.m)
    expect(carol.m.chat(general)).toBeUndefined()
    expect(carol.m.chat(random2)).toBeUndefined()
    expect(carol.m.chat(secret)).toBeUndefined()

    // No defaults named: the next arrival starts in #general, as every workspace begins with it (as in Slack).
    await alice.m.updateSpace(ws, { defaults: [] })
    expect(alice.m.chat(ws)!.x!.defaults).toEqual([])
    const dave = await device(server, PrivateKey.fromRandom(), 'Mac', [aliceKey.toPublicKey().toString()])
    await alice.m.addPeople(ws, [dave.w])
    expect(await until(() => dave.m.chat(ws)?.state === 'active', [alice.m, bob.m, carol.m, dave.m])).toBe(true)
    expect(await until(() => dave.m.chat(general)?.state === 'active', [alice.m, dave.m])).toBe(true)
    await sleep(2500)
    await settle(alice.m, dave.m)
    expect(dave.m.getSnapshot().chats.filter(c => c.x?.kind === 'channel').map(c => c.id)).toEqual([general])
    expect(errors).toEqual([])
  }, 400_000)

  test('a member who left a default channel is not put back in it when more people arrive', async () => {
    const { server, aliceKey, alice, bob, ws, general } = await workspaceWithTwo()
    await bob.m.leave(general)
    expect(await until(() => alice.m.chat(general)!.persons.every(p => p !== bob.w), [alice.m, bob.m])).toBe(true)
    const carol = await device(server, PrivateKey.fromRandom(), 'iPhone', [aliceKey.toPublicKey().toString()])
    await alice.m.addPeople(ws, [carol.w])
    expect(await until(() => carol.m.chat(general)?.state === 'active', [alice.m, bob.m, carol.m])).toBe(true)
    await sleep(2500)
    await settle(alice.m, bob.m, carol.m)
    expect(bob.m.chat(general)?.state).toBe('left')
    expect(alice.m.chat(general)!.persons.sort()).toEqual([alice.w, carol.w].sort())
  }, 300_000)

  // Was a bug, fixed: a channel admin who isn't the channel's creator or a workspace admin changes the
  // channel (here: archives it), but the workspace directory keeps listing it as open. Root cause:
  // `listChannel` (messenger.ts) sends the new listing, and `applyDirEntry` (spaces.ts) accepts a
  // change only from the entry's creator or a workspace admin, so the channel admin's own device
  // drops it, and nobody else relists it (`bsv.state` handling relists only when `kept.by` is the
  // device's own profile). New members then see an archived channel as open, auto-join it when it is
  // a default, and their request is ignored by `onJoinAsked` (archived), so it hangs on "joining".
  // Fixed by: in `bsv.state` handling, any member who may relist (creator or workspace admin) relists
  // when the channel's name, topic or archived flag differs from its directory entry.
  test('a channel admin (not its creator, not a workspace admin) archives it: the workspace directory follows', async () => {
    const { server, aliceKey, alice, bob, ws } = await workspaceWithTwo()
    const dev = await alice.m.createChannel(ws, 'dev')
    await settle(alice.m, bob.m)
    await bob.m.joinChannel(dev)
    expect(await until(() => bob.m.chat(dev)?.state === 'active', [alice.m, bob.m])).toBe(true)
    await alice.m.updateSpace(dev, { admins: [alice.w, bob.w] })
    expect(await until(() => bob.m.chat(dev)?.x?.admins.includes(bob.w) === true, [alice.m, bob.m])).toBe(true)

    await bob.m.updateSpace(dev, { archived: true })
    expect(await until(() => alice.m.chat(dev)?.x?.archived === true, [alice.m, bob.m])).toBe(true)
    await settle(alice.m, bob.m)
    const carol = await device(server, PrivateKey.fromRandom(), 'iPhone', [aliceKey.toPublicKey().toString()])
    await alice.m.addPeople(ws, [carol.w])
    expect(await until(() => carol.m.chat(ws)?.state === 'active', [alice.m, bob.m, carol.m])).toBe(true)
    for (const d of [alice, bob, carol]) expect(d.m.channelDirectory(ws).find(e => e.id === dev)?.archived).toBe(true)
  }, 300_000)

  test('rules: a defaults list is kept to channel ids, no repeats, at most 20, on workspaces only', () => {
    const A = '02' + 'a'.repeat(64)
    const at = '2026-12-15T00:00:00.000Z'
    const ids = Array.from({ length: 30 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`)
    const ws = cleanState({ kind: 'workspace', name: 'W', admins: [A], rev: 1, by: A, at, defaults: [...ids, ids[0], 'junk', 7, null, ids[0].toUpperCase()] })!
    expect(ws.defaults).toEqual(ids.slice(0, 20))
    expect(cleanState({ kind: 'workspace', name: 'W', admins: [A], rev: 1, by: A, at, defaults: 'x' })!.defaults).toBeUndefined()
    expect(cleanState({ kind: 'channel', name: 'c', admins: [A], rev: 1, by: A, at, defaults: ids.slice(0, 2) })!.defaults).toBeUndefined()
    // Another channel admin who isn't the listing's owner or a workspace admin can't change a listing.
    const B = '03' + 'b'.repeat(64)
    const d = applyDirEntry({}, { id: ids[0], name: 'dev', by: A, rev: 1, at }, A, [A])!
    expect(applyDirEntry(d, { id: ids[0], name: 'dev', archived: true, by: B, rev: 2, at }, B, [A])).toBeUndefined()
    expect(joinDelayMs(A, undefined, A, 0.999)).toBeLessThan(1500)
    expect(joinDelayMs(B, undefined, A, 0)).toBe(8000)
  })
})

// ── A second device of the same profile ──────────────────────────────────────

/** Alice (Mac) with a workspace, an open channel with a pin, a private channel, chosen names and a link; Bob in all of it. */
async function aliceWithHistory () {
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const A = aliceKey.toPublicKey().toString()
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [A])
  await alice.m.setDisplayName('Alice A')
  await bob.m.setDisplayName('Bobby')
  const ws = await alice.m.createWorkspace('Babbage')
  await alice.m.addPeople(ws, [bob.w])
  const general = alice.m.chat(ws)!.x!.defaults![0]
  const dev = await alice.m.createChannel(ws, 'dev', { topic: 'Builds' })
  await alice.m.updateSpace(ws, { about: 'Where the agents live' })
  const leads = await alice.m.createChannel(ws, 'leads', { private: true })
  expect(await until(() => bob.m.chat(ws)?.state === 'active' && bob.m.chat(general)?.state === 'active' && !!bob.m.channelDirectory(ws).find(e => e.id === dev), [alice.m, bob.m])).toBe(true)
  await bob.m.joinChannel(dev)
  await alice.m.addPeople(leads, [bob.w])
  expect(await until(() => bob.m.chat(dev)?.state === 'active' && bob.m.chat(leads)?.state === 'active', [alice.m, bob.m])).toBe(true)
  const agenda = await alice.m.send(dev, 'Agenda for Friday')
  const notes = await bob.m.send(dev, 'Notes from Monday')
  expect(await until(() => alice.m.messagesOf(dev).length === 2 && bob.m.messagesOf(dev).length === 2, [alice.m, bob.m])).toBe(true)
  await bob.m.pin(dev, agenda!, true)
  await alice.m.pin(dev, notes!, true)
  const link = await alice.m.createInviteLink(ws)
  expect(await until(() => alice.m.chosenNameOf(bob.w) === 'Bobby' && bob.m.chosenNameOf(alice.w) === 'Alice A', [alice.m, bob.m])).toBe(true)
  expect(await until(() => alice.m.chat(dev)?.pins?.length === 2, [alice.m, bob.m])).toBe(true)
  return { server, aliceKey, alice, bob, ws, general, dev, leads, agenda: agenda!, notes: notes!, link }
}

/** Alice's second device, once it is in every chat of the first. */
async function secondDevice (f: Awaited<ReturnType<typeof aliceWithHistory>>) {
  const laptop = await device(f.server, f.aliceKey, 'Laptop')
  const all = [f.alice.m, f.bob.m, laptop.m]
  const mine = [f.ws, f.general, f.dev, f.leads]
  expect(await until(() => mine.every(c => laptop.m.chat(c)?.state === 'active') && laptop.m.messagesOf(f.dev).length >= 2, all, 400)).toBe(true)
  await settle(...all)
  return { laptop, all }
}

describe('a second device of the same profile', () => {
  test('gets the workspace, its channels (private one too), pins, links and history, and the directory shows them joined', async () => {
    const f = await aliceWithHistory()
    const { laptop } = await secondDevice(f)
    const { alice, bob, ws, general, dev, leads, agenda, notes } = f

    expect(laptop.m.chat(ws)!.x).toEqual(alice.m.chat(ws)!.x)
    expect(laptop.m.chat(ws)!.x).toMatchObject({ kind: 'workspace', name: 'Babbage', about: 'Where the agents live', admins: [alice.w], defaults: [general] })
    expect(Object.keys(laptop.m.chat(ws)!.dir ?? {}).sort()).toEqual([general, dev].sort())
    expect(laptop.m.chat(ws)!.links).toEqual(alice.m.chat(ws)!.links)
    expect(laptop.m.chat(dev)!.x).toMatchObject({ kind: 'channel', ws, name: 'dev', topic: 'Builds' })
    expect(laptop.m.chat(leads)!.x).toMatchObject({ kind: 'channel', ws, name: 'leads', private: true })
    expect(laptop.m.channelDirectory(ws).map(e => [e.name, e.joined])).toEqual([['dev', true], ['general', true]])
    expect(laptop.m.channelsOf(ws).map(c => c.id).sort()).toEqual([general, dev, leads].sort())
    expect(laptop.m.chat(dev)!.persons.sort()).toEqual([alice.w, bob.w].sort())
    expect(laptop.m.messagesOf(dev).map(m => m.body)).toEqual(['Agenda for Friday', 'Notes from Monday'])
    expect(laptop.m.messagesOf(dev).map(m => m.own)).toEqual([true, false])
    expect(laptop.m.getSnapshot().devices.map(d => d.label).sort()).toEqual(['Laptop', 'Mac'])
    // Pins, with who pinned them.
    expect((laptop.m.chat(dev)!.pins ?? []).map(p => [p.id, p.by]).sort()).toEqual([[agenda, bob.w], [notes, alice.w]].sort())
    expect((await laptop.m.pinned(dev)).map(p => p.message?.body).sort()).toEqual(['Agenda for Friday', 'Notes from Monday'])
    // Bob sees one Alice, with two devices.
    expect(bob.m.devicesOf(alice.w).length).toBe(2)
    expect(bob.m.chat(dev)!.persons.filter(p => p === alice.w).length).toBe(1)
    // And the second device is a full member: what it says reaches Bob.
    await laptop.m.send(dev, 'from the laptop')
    expect(await until(() => bob.m.messagesOf(dev).some(m => m.body === 'from the laptop'), [alice.m, bob.m, laptop.m])).toBe(true)
  }, 400_000)

  // Was a bug, fixed: chosen names don't follow a profile to its second device. `myName` and the names a
  // device has learned (`names`) live only in that device's own store (`my-name`, `names`): they are
  // not in the link (link.ts copies only the joiner's library store), not in a history part's meta,
  // and a name is announced once per chat (`nameSent`), by whoever chose it. So the new device shows
  // Bob as a bare key until he changes his name, and sends requests and knocks without Alice's.
  // Fixed by: carry `names` (and `my-name`) in `HistoryMeta` for a profile's own devices and merge them in
  // `importPart`; or have a device resend `bsv.profile` when a new device is admitted to a chat.
  test('gets chosen names: its own, and the ones other people chose', async () => {
    const f = await aliceWithHistory()
    const { laptop } = await secondDevice(f)
    expect(await until(() => laptop.m.chosenNameOf(f.bob.w) === 'Bobby' && laptop.m.displayName === 'Alice A', [f.alice.m, f.bob.m, laptop.m], 100)).toBe(true)
  }, 400_000)

  test('leaving a workspace on one device leaves it, and every channel in it (private too), on all of that profile\'s devices', async () => {
    const f = await aliceWithHistory()
    const { laptop } = await secondDevice(f)
    const { alice, bob, ws, general, dev, leads } = f
    const all = [alice.m, bob.m, laptop.m]
    const mine = [ws, general, dev, leads]

    await alice.m.leave(ws)
    for (const chat of mine) expect(alice.m.chat(chat)?.state).toBe('left')
    expect(await until(() => mine.every(c => laptop.m.chat(c)?.state === 'left'), all, 200)).toBe(true)
    expect(await until(() => mine.every(c => !bob.m.chat(c)!.persons.includes(alice.w)), all, 200)).toBe(true)
    await settle(...all)
    // Gone from both devices' lists, nothing comes back, and Bob is left with his side intact.
    for (const d of [alice, laptop]) {
      expect(d.m.getSnapshot().chats.filter(c => mine.includes(c.id))).toEqual([])
      expect(d.m.channelDirectory(ws).every(e => !e.joined)).toBe(true)
      for (const chat of mine) expect(await (d.m as any).client.getGroup(chat)).toBeFalsy()
    }
    for (const chat of mine) expect(bob.m.chat(chat)?.state).toBe('active')
    expect(bob.m.chat(ws)!.persons).toEqual([bob.w])
    // The link Alice made still lists in the workspace, but she is no longer anyone's door.
    expect(bob.m.chat(ws)!.links!.length).toBe(1)
  }, 400_000)

  // Was a bug, fixed: history imported over a chat that already has workspace state drops the state the
  // import doesn't carry: pins, `defaultsJoined`, `knocks`, `removed`, `nameSent`, `space`. Root cause:
  // `importPart` (messenger.ts) saves a fresh ChatMeta built from a few fields plus `x`, `dir` and
  // `links`, instead of `{ ...existing, ... }`. It runs for every history part a new device gets, for
  // `history-more` repeats, and for a settings backup restored on a device that has pins.
  // Fixed by: start from `...existing` in that `saveChat`.
  test('history imported over a chat keeps its pins', async () => {
    const f = await aliceWithHistory()
    const before = f.alice.m.chat(f.dev)!.pins!.map(p => p.id).sort()
    expect(before.length).toBe(2)
    const parts = await f.alice.m.exportHistory()
    expect(await f.alice.m.importHistory(parts)).toBe(parts.length)
    expect((f.alice.m.chat(f.dev)!.pins ?? []).map(p => p.id).sort()).toEqual(before)
  }, 300_000)

  // Was a bug, fixed: same root cause as above, with a visible effect. `defaultsJoined` is forgotten, so
  // the next `bsv.devices` of the workspace runs `joinDefaults` again, and a default channel this
  // profile left is joined again behind its back.
  test('history imported over a workspace does not put a member back in a default channel they left', async () => {
    const f = await aliceWithHistory()
    const { server, aliceKey, alice, bob, ws, general } = f
    await bob.m.leave(general)
    expect(await until(() => alice.m.chat(general)!.persons.every(p => p !== bob.w), [alice.m, bob.m])).toBe(true)
    expect(bob.m.chat(ws)!.defaultsJoined).toBe(true)
    await bob.m.importHistory(await bob.m.exportHistory())
    expect(bob.m.chat(general)?.state).toBe('left')
    const carol = await device(server, PrivateKey.fromRandom(), 'iPhone', [aliceKey.toPublicKey().toString()])
    await alice.m.addPeople(ws, [carol.w])
    expect(await until(() => carol.m.chat(general)?.state === 'active', [alice.m, bob.m, carol.m])).toBe(true)
    await sleep(2500)
    await settle(alice.m, bob.m, carol.m)
    expect(bob.m.chat(general)?.state).toBe('left')
  }, 400_000)
})

// ── Joining by link, and the channels a newcomer starts in ──────────────────────

describe('joining a workspace by link', () => {
  test('a workspace that names no default channels starts newcomers in #general', async () => {
    const { alice, ws, general, server } = await workspaceWithTwo()
    await alice.m.updateSpace(ws, { defaults: [] })
    expect(alice.m.chat(ws)!.x!.defaults).toEqual([])
    const carol = await device(server, PrivateKey.fromRandom(), 'Laptop', [alice.w])
    await alice.m.addPeople(ws, [carol.w])
    expect(await until(() => carol.m.chat(ws)?.state === 'active' && carol.m.chat(general)?.state === 'active', [alice.m, carol.m])).toBe(true)
  }, 120_000)

  test('leaving a workspace and coming back through a link that needs approval, minutes later, works (and #general with it)', async () => {
    const { alice, bob, ws, general } = await workspaceWithTwo()
    await bob.m.leave(ws)
    expect(await until(() => !alice.m.chat(ws)!.persons.includes(bob.w) && bob.m.chat(ws)?.state === 'left', [alice.m, bob.m])).toBe(true)
    const link = await alice.m.createInviteLink(ws, { approve: true })
    await bob.m.joinWithLink(link)
    expect(await until(() => (alice.m.chat(ws)!.knocks ?? []).some(k => k.person === bob.w), [alice.m, bob.m])).toBe(true)
    await alice.m.answerKnock(ws, bob.w, true)
    // Before: Bob's device still remembered answering an invitation into this workspace when he first
    // joined, and turned Alice's new one down for 10 minutes, so he waited with no way through.
    expect(await until(() => bob.m.chat(ws)?.state === 'active', [alice.m, bob.m], 200)).toBe(true)
    expect(await until(() => bob.m.chat(general)?.state === 'active', [alice.m, bob.m], 200)).toBe(true)
  }, 180_000)

  test('a knock that went missing is sent again later, and the newcomer gets in', async () => {
    const { alice, bob, ws, general, server } = await workspaceWithTwo()
    const link = await alice.m.createInviteLink(ws)
    await settle(alice.m, bob.m)
    const carol = await device(server, PrivateKey.fromRandom(), 'Laptop')
    await carol.m.joinWithLink(link)
    // The knock never reaches Alice (lost on the way).
    for (const key of [...server.boxes.keys()]) if (key.startsWith(`${alice.w}|`)) server.boxes.set(key, [])
    await settle(alice.m, bob.m, carol.m)
    expect(carol.m.chat(ws)?.state).toBe('joining')
    expect(carol.m.chat(ws)?.knock).toBe(link.token)
    // Ten minutes on (as far as Carol's retry is concerned): she knocks again.
    ;(carol.m as any).askedAgainAt.set(ws, Date.now() - 11 * 60_000)
    expect(await until(() => carol.m.chat(ws)?.state === 'active', [alice.m, bob.m, carol.m], 200)).toBe(true)
    expect(await until(() => carol.m.chat(general)?.state === 'active', [alice.m, bob.m, carol.m], 200)).toBe(true)
    // In now: the link's secret isn't kept.
    ;(carol.m as any).askedAgainAt.set(ws, Date.now() - 11 * 60_000)
    expect(await until(() => carol.m.chat(ws)?.knock === undefined, [carol.m])).toBe(true)
  }, 180_000)

  test('the only admin is asked to hand over before leaving; once someone else is an admin, they can go', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    expect(alice.m.soleAdmin(ws)).toBe(true)
    expect(bob.m.soleAdmin(ws)).toBe(false)
    await alice.m.updateSpace(ws, { admins: [alice.w, bob.w] })
    expect(await until(() => bob.m.chat(ws)!.x!.admins.includes(bob.w), [alice.m, bob.m])).toBe(true)
    expect(alice.m.soleAdmin(ws)).toBe(false)
  }, 120_000)

  test("a workspace nobody else is in can be deleted: it and its messages go from all this profile's devices", async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const ws = await alice.m.createWorkspace('Solo')
    const general = alice.m.chat(ws)!.x!.defaults![0]
    await alice.m.send(general, 'note to self')
    const laptop = await device(server, aliceKey, 'Laptop')
    expect(await until(() => laptop.m.chat(ws)?.state === 'active' && laptop.m.messagesOf(general).some(m => m.body === 'note to self'), [alice.m, laptop.m], 200)).toBe(true)
    expect(alice.m.canDeleteWorkspace(ws)).toBe(true)
    await alice.m.deleteWorkspace(ws)
    expect(alice.m.messagesOf(general)).toEqual([])
    const gone = (m: Messenger) => !m.getSnapshot().chats.some(c => c.id === ws || c.id === general)
    expect(await until(() => gone(alice.m), [alice.m])).toBe(true)
    expect(await until(() => laptop.m.chat(ws)?.state === 'left' && laptop.m.messagesOf(general).length === 0 && gone(laptop.m), [alice.m, laptop.m])).toBe(true)
  }, 180_000)

  test('a workspace with someone else in it can only be left, not deleted', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    expect(alice.m.canDeleteWorkspace(ws)).toBe(false)
    expect(bob.m.canDeleteWorkspace(ws)).toBe(false)
    await expect(alice.m.deleteWorkspace(ws)).rejects.toThrow()
    expect(alice.m.chat(ws)!.state).toBe('active')
  }, 120_000)

  test('leaving a channel and joining it again straight away works', async () => {
    const { alice, bob, ws, general } = await workspaceWithTwo()
    await bob.m.leave(general)
    expect(await until(() => !alice.m.chat(general)!.persons.includes(bob.w), [alice.m, bob.m])).toBe(true)
    await bob.m.joinChannel(general)
    expect(await until(() => bob.m.chat(general)?.state === 'active', [alice.m, bob.m], 200)).toBe(true)
    await bob.m.send(general, 'back again')
    expect(await until(() => alice.m.messagesOf(general).some(m => m.body === 'back again'), [alice.m, bob.m])).toBe(true)
    expect(ws).toBeTruthy()
  }, 180_000)

  test('with its creator and only admin offline, the member whose link it was adds the newcomer to #general', async () => {
    const { alice, bob, ws, general, server } = await workspaceWithTwo()
    // Bob (a member, not an admin) makes a link that lets people straight in, then Alice goes offline.
    const link = await bob.m.createInviteLink(ws)
    await settle(alice.m, bob.m)
    await alice.m.close()
    const carol = await device(server, PrivateKey.fromRandom(), 'Laptop')
    await carol.m.joinWithLink(link)
    expect(await until(() => carol.m.chat(ws)?.state === 'active', [bob.m, carol.m], 200)).toBe(true)
    // Before: only the channel's creator, its lister or an admin could add her, so she waited for Alice.
    expect(await until(() => carol.m.chat(general)?.state === 'active', [bob.m, carol.m], 200)).toBe(true)
    await carol.m.send(general, 'hello from the link')
    expect(await until(() => bob.m.messagesOf(general).some(m => m.body === 'hello from the link'), [bob.m, carol.m])).toBe(true)
  }, 180_000)
})
