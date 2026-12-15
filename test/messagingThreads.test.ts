/**
 * Threads, edits and removals arriving out of order, and retention (src/lib/services/messaging).
 *
 * Covers: `mergeMessage` (an edit, a removal and an older copy meeting in any order); a message
 * changed before it has arrived (history out of order); thread replies arriving before their
 * parent; a deleted parent; unread counts across `markThreadRead`, unfollowing, muting and a reply
 * also sent to the chat; and retention pruning chats that have threads and pins.
 * Bugs found along the way are kept as regression tests, each with a comment saying what was wrong.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger, type ChatMessage } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { packPart } from '../src/lib/services/messaging/history'
import { mergeMessage } from '../src/lib/services/messaging/transcript'
import { mentionToken } from '../src/lib/services/messaging/format'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const DAY = 86_400_000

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

/** The clock every device in a test reads: real time plus however far the test has moved it. */
let skew = 0
const clock = () => Date.now() + skew
const notes: any[] = []

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = []) {
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: new ProtoWallet(root) as any, messageBox: server.clientFor(w), kv: new MemoryKv(), random, deviceLabel: label, isContact: p => contacts.includes(p), now: clock, onNotify: n => notes.push({ w, ...n }) })
  opened.push(m)
  return { m, w }
}
type Dev = Awaited<ReturnType<typeof device>>

async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) {
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
}
async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 120) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
  return check()
}
/** The snapshot is recomputed on a short timer. */
const snap = async (m: Messenger) => { await sleep(120); return m.getSnapshot() }

/** Alice and Bob (a contact of Alice) in a chat. */
async function dm () {
  skew = 0
  notes.length = 0
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString()])
  const chat = await alice.m.startChat([bob.w])
  expect(await until(() => alice.m.chat(chat)?.state === 'active' && bob.m.chat(chat)?.state === 'active', [alice.m, bob.m])).toBe(true)
  await settle(alice.m, bob.m)
  return { server, alice, bob, chat }
}

const iso = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()
const stored = (d: Dev, chat: string) => (d.m as any).transcript.readAll(chat) as Promise<ChatMessage[]>
/** A history part with these messages, as another device of the same profile would send it. */
const part = (chat: string, persons: string[], messages: Array<Partial<ChatMessage> & { id: string; person: string; at: string }>) =>
  packPart({ v: 1, chat, meta: { persons, createdBy: persons[0], createdAt: iso(0) }, messages: messages.map(m => ({ chat, device: 'x', own: false, kind: 'text', body: m.id, ...m })) as ChatMessage[] })

// ── mergeMessage: copies of one message meeting in any order ─────────────────

describe('mergeMessage', () => {
  const base = { id: 'm1', chat: 'c', at: iso(1), own: false, person: 'p' } as any
  const original = { ...base, body: 'v1' }
  const edited = (n: number, at: string) => ({ ...base, body: `v${n}`, edited: at })
  const gone = { ...base, body: '', deleted: true, reactions: {} }

  test('of two edits the later one wins, in either order; an older copy never undoes an edit', () => {
    expect(mergeMessage(edited(2, iso(10)), edited(3, iso(20))).body).toBe('v3')
    expect(mergeMessage(edited(3, iso(20)), edited(2, iso(10))).body).toBe('v3')
    expect(mergeMessage(edited(2, iso(10)), original).body).toBe('v2')
    expect(mergeMessage(original, edited(2, iso(10)))).toMatchObject({ body: 'v2', edited: iso(10), at: base.at })
    expect(mergeMessage(edited(2, iso(10)), edited(2, iso(10))).body).toBe('v2')
  })

  test('a removal wins over any copy, in either order, and the stored time stays', () => {
    for (const [stored, other] of [[original, gone], [gone, original], [edited(2, iso(9)), gone], [gone, edited(2, iso(9))]] as any[][]) {
      const merged = mergeMessage(stored, { ...other, at: iso(99) })
      expect(merged).toMatchObject({ deleted: true, body: '', at: stored.at })
    }
  })

  test('reactions: stored ones stay (a removed one doesn\'t come back); an unreacted copy takes the other\'s', () => {
    expect(mergeMessage({ ...original, reactions: {} }, { ...original, reactions: { '👍': ['a'] } }).reactions).toEqual({})
    expect(mergeMessage(original, { ...original, reactions: { '👍': ['a'] } }).reactions).toEqual({ '👍': ['a'] })
    expect(mergeMessage({ ...original, reactions: { '👍': ['b'] } }, { ...edited(2, iso(10)), reactions: { '👍': ['a'] } })).toMatchObject({ body: 'v2', reactions: { '👍': ['b'] } })
  })

  // Was a bug, fixed: an older copy of a message brings back text its edit or removal took away. The
  // merge starts from `{ ...other, ...stored }`, and an edit to plain text (or a removal) leaves the
  // `markdown`, `mentions` and `payment` keys off the stored copy altogether, so the older copy's
  // survive. A message edited from "**bold**" to "plain" shows the old text again once any history
  // part (a new device, `history-more`, a backup) carries the first version; a removed message
  // keeps its old formatted text and card in storage and in the history it hands on.
  // Fixed by: after merging, take `markdown` and `mentions` only from the copy that supplies the body,
  // and for a removal drop `markdown`, `mentions` and `payment` (transcript.ts, mergeMessage).
  test('an edit to plain text is not undone by an older copy that had formatting', () => {
    const formatted = { ...base, body: 'bold', markdown: '**bold**', mentions: ['m'] }
    const merged = mergeMessage({ ...base, body: 'plain', edited: iso(10) }, formatted)
    expect(merged).toMatchObject({ body: 'plain', edited: iso(10) })
    expect(merged.markdown).toBeUndefined()
    expect(merged.mentions).toBeUndefined()
  })

  test('a removed message keeps none of the old content, whichever copy is stored', () => {
    const rich = { ...base, kind: 'payment', body: 'Paid', markdown: '**secret**', mentions: ['m'], payment: { sats: 5, to: 'x' } }
    for (const merged of [mergeMessage(gone, rich), mergeMessage(rich, gone)] as any[]) {
      expect(merged).toMatchObject({ deleted: true, body: '' })
      expect(merged.markdown).toBeUndefined()
      expect(merged.mentions).toBeUndefined()
      expect(merged.payment).toBeUndefined()
    }
  })
})

// ── Edits and removals that arrive before the message ────────────────────────

describe('a change that reaches a device before the message does', () => {
  test('an older copy arriving after an edit or removal doesn\'t undo it (history out of order)', async () => {
    const { alice, bob, chat } = await dm()
    const persons = [alice.w, bob.w]
    const a = await bob.m.send(chat, 'first draft')
    const b = await bob.m.send(chat, 'to be removed')
    await settle(alice.m, bob.m)
    await bob.m.edit(chat, a!, 'second draft')
    await bob.m.remove(chat, b!)
    await settle(alice.m, bob.m)
    expect(alice.m.messagesOf(chat).map(m => m.body)).toEqual(['second draft', ''])
    // A history part from a device that hadn't seen the changes: the original texts.
    const old = await stored(alice, chat)
    const at = (id: string) => old.find(m => m.id === id)!.at
    await alice.m.importHistory([part(chat, persons, [{ id: a!, person: bob.w, at: at(a!), body: 'first draft' }, { id: b!, person: bob.w, at: at(b!), body: 'to be removed' }])])
    expect(alice.m.messagesOf(chat).map(m => [m.body, !!m.deleted])).toEqual([['second draft', false], ['', true]])
  }, 120_000)

  // Was a bug, fixed: a removal (or an edit) that reaches a device before the message it's about is
  // dropped for good. `applyChange` runs `transcript.update`, which does nothing when the message
  // isn't stored, and nothing remembers it. History comes newest first and in parts, so a removal
  // of an older message can arrive while that message is still on its way: it then lands in full.
  // Fixed by: keep a bounded list of changes that found no message (per chat, in the store), and apply
  // them when a message with that id is stored (`putMessage` and `importPart`).
  test('a removal that arrives before the message it removes still removes it when the message arrives', async () => {
    const { alice, bob, chat } = await dm()
    const group = await (bob.m as any).client.getGroup(chat)
    await group.sendContent({ v: 1, type: 'bsv.delete', body: '', extra: { message: 'old-message' } })
    await settle(alice.m, bob.m)
    await alice.m.importHistory([part(chat, [alice.w, bob.w], [{ id: 'old-message', person: bob.w, at: iso(5), body: 'something Bob took back' }])])
    expect(alice.m.messagesOf(chat).find(m => m.id === 'old-message')).toMatchObject({ deleted: true, body: '' })
  }, 120_000)

  test('an edit that arrives before its message is not lost either', async () => {
    const { alice, bob, chat } = await dm()
    const group = await (bob.m as any).client.getGroup(chat)
    await group.sendContent({ v: 1, type: 'bsv.edit', body: '', extra: { message: 'old-message', text: 'corrected' } })
    await settle(alice.m, bob.m)
    await alice.m.importHistory([part(chat, [alice.w, bob.w], [{ id: 'old-message', person: bob.w, at: iso(5), body: 'typo' }])])
    expect(alice.m.messagesOf(chat).find(m => m.id === 'old-message')?.body).toBe('corrected')
  }, 120_000)
})

// ── Threads ──────────────────────────────────────────────────────────────────

describe('threads', () => {
  test('replies that arrive before their parent are kept out of the chat, counted, and found once the parent arrives', async () => {
    const { alice, bob, chat } = await dm()
    const persons = [alice.w, bob.w]
    await alice.m.importHistory([part(chat, persons, [{ id: 'r1', person: bob.w, at: iso(10), thread: 'parent', body: 'first reply' }, { id: 'r2', person: bob.w, at: iso(11), thread: 'parent', body: 'second reply' }])])
    expect(alice.m.messagesOf(chat).map(m => m.id)).toEqual([])
    expect(alice.m.threadInfo(chat, 'parent')).toMatchObject({ count: 2, unread: 2, persons: [bob.w] })
    const early = await alice.m.thread(chat, 'parent')
    expect(early.parent).toBeUndefined()
    expect(early.replies.map(m => m.id)).toEqual(['r1', 'r2'])
    // The same part again changes nothing.
    await alice.m.importHistory([part(chat, persons, [{ id: 'r1', person: bob.w, at: iso(10), thread: 'parent', body: 'first reply' }])])
    expect(alice.m.threadInfo(chat, 'parent').count).toBe(2)

    await alice.m.importHistory([part(chat, persons, [{ id: 'parent', person: bob.w, at: iso(9), body: 'the question' }])])
    const whole = await alice.m.thread(chat, 'parent')
    expect(whole.parent?.body).toBe('the question')
    expect(whole.replies.map(m => m.id)).toEqual(['r1', 'r2'])
    expect(alice.m.messagesOf(chat).map(m => m.id)).toEqual(['parent'])
    expect(alice.m.threadInfo(chat, 'parent')).toMatchObject({ count: 2, unread: 2 })
  }, 120_000)

  // Was a bug, fixed: the thread of a message you wrote isn't followed on a device whose history brought
  // the replies first. Whether to follow is decided once, when the first reply is indexed
  // (`indexThreads` looks the parent up only then); a parent that is stored later is never
  // looked at again. History is sent newest first, so a second device commonly gets Bob's reply to
  // Alice's older message before the message itself: it never shows in Threads there, or notifies.
  // Fixed by: when a message is stored, if a thread is indexed under its id, own and not unfollowed, follow it.
  test('replies stored before the message you wrote still make its thread followed once it arrives', async () => {
    const { alice, bob, chat } = await dm()
    const persons = [alice.w, bob.w]
    await alice.m.importHistory([part(chat, persons, [{ id: 'r1', person: bob.w, at: iso(10), thread: 'mine', body: 'a reply' }])])
    await alice.m.importHistory([part(chat, persons, [{ id: 'mine', person: alice.w, at: iso(9), body: 'my question' }])])
    expect(alice.m.threadInfo(chat, 'mine').followed).toBe(true)
    expect((await snap(alice.m)).threads.map(t => t.parent)).toEqual(['mine'])
  }, 120_000)

  test('a deleted parent keeps its thread: the replies stay, the parent reads as removed, following and counts stay', async () => {
    const { alice, bob, chat } = await dm()
    const parent = await alice.m.send(chat, 'Is anyone on call?')
    await settle(alice.m, bob.m)
    await bob.m.send(chat, 'Me', { thread: parent })
    await bob.m.send(chat, 'And me', { thread: parent })
    await settle(alice.m, bob.m)
    await alice.m.remove(chat, parent!)
    await settle(alice.m, bob.m)
    for (const d of [alice, bob]) {
      const t = await d.m.thread(chat, parent!)
      expect(t.parent).toMatchObject({ deleted: true, body: '' })
      expect(t.replies.map(m => m.body)).toEqual(['Me', 'And me'])
    }
    expect(alice.m.threadInfo(chat, parent!)).toMatchObject({ count: 2, followed: true })
    expect(bob.m.getSnapshot().chats[0].last?.deleted).toBe(true)
    // A late reply to the removed message is still delivered into its thread.
    await bob.m.send(chat, 'Too late?', { thread: parent })
    await settle(alice.m, bob.m)
    expect((await alice.m.thread(chat, parent!)).replies.map(m => m.body)).toEqual(['Me', 'And me', 'Too late?'])
    expect(alice.m.messagesOf(chat).map(m => m.id)).toEqual([parent])
  }, 120_000)

  test('unread across markThreadRead, unfollowing, following again, muting and a reply also sent to the chat', async () => {
    const { alice, bob, chat } = await dm()
    const parent = await alice.m.send(chat, 'Plan for Friday?')
    await settle(alice.m, bob.m)
    const reply = async (body: string, opts: { alsoChat?: boolean } = {}) => { await bob.m.send(chat, body, { thread: parent, ...opts }); await settle(alice.m, bob.m) }
    const thread = () => alice.m.threadInfo(chat, parent!)

    for (const n of [1, 2, 3]) await reply(`r${n}`)
    expect(thread()).toMatchObject({ count: 3, unread: 3, followed: true })
    expect(await snap(alice.m)).toMatchObject({ threadUnread: 3 })
    expect((await snap(alice.m)).threads.map(t => [t.parent, t.unread])).toEqual([[parent, 3]])
    // Thread replies don't count as chat unread.
    expect((await snap(alice.m)).chats.find(c => c.id === chat)!.unread).toBe(0)

    await alice.m.markThreadRead(chat, parent!)
    expect(thread().unread).toBe(0)
    expect((await snap(alice.m)).threadUnread).toBe(0)
    await alice.m.markThreadRead(chat, 'no-such-thread')
    expect(alice.m.threadInfo(chat, 'no-such-thread')).toMatchObject({ count: 0, unread: 0, followed: false })
    await reply('r4')
    expect(thread().unread).toBe(1)

    // Unfollowed: out of Threads and its badge, still counted on the message; writing doesn't follow again.
    await alice.m.followThread(chat, parent!, false)
    notes.length = 0
    await reply('r5')
    expect(thread()).toMatchObject({ count: 5, unread: 2, followed: false })
    expect(await snap(alice.m)).toMatchObject({ threads: [], threadUnread: 0 })
    expect(notes.filter(n => n.w === alice.w && n.thread)).toEqual([])
    await alice.m.send(chat, 'my own reply', { thread: parent })
    await settle(alice.m, bob.m)
    expect(thread()).toMatchObject({ count: 6, followed: false, unread: 0 })
    expect((await snap(alice.m)).threads).toEqual([])
    await reply('r6')
    expect(thread().unread).toBe(1)

    // Followed again: listed with what's unread since; a new reply notifies.
    await alice.m.followThread(chat, parent!, true)
    expect((await snap(alice.m)).threads.map(t => [t.parent, t.unread])).toEqual([[parent, 1]])
    await reply('r7')
    expect(notes.filter(n => n.w === alice.w && n.thread === parent).map(n => n.body)).toEqual(['r7'])
    expect(thread().unread).toBe(2)

    // Muted: still listed, not in the badge; a mention still notifies even unfollowed.
    await alice.m.setMuted(chat, true)
    expect(await snap(alice.m)).toMatchObject({ threadUnread: 0 })
    expect((await snap(alice.m)).threads.length).toBe(1)
    await alice.m.followThread(chat, parent!, false)
    notes.length = 0
    await reply('r8')
    await reply(`hey ${mentionToken(alice.w)}`)
    const mine = notes.filter(n => n.w === alice.w)
    expect(mine.length).toBe(1)
    expect(mine[0]).toMatchObject({ mention: true, thread: parent })
    await alice.m.setMuted(chat, false)

    // A reply also sent to the chat counts in both places; each is cleared on its own.
    await alice.m.followThread(chat, parent!, true)
    await alice.m.markThreadRead(chat, parent!)
    await alice.m.markRead(chat)
    await reply('for everyone', { alsoChat: true })
    const s = await snap(alice.m)
    expect(s.chats.find(c => c.id === chat)!.unread).toBe(1)
    expect(thread().unread).toBe(1)
    await alice.m.markThreadRead(chat, parent!)
    expect((await snap(alice.m)).chats.find(c => c.id === chat)!.unread).toBe(1)
    expect(thread().unread).toBe(0)
    await alice.m.markRead(chat)
    expect((await snap(alice.m)).chats.find(c => c.id === chat)!.unread).toBe(0)
  }, 300_000)
})

// ── Retention with threads and pins ──────────────────────────────────────────

/** Old messages (a thread under Alice's first message, a pin), then ten days on, newer ones; Alice keeps 5 days. */
async function retention () {
  const { alice, bob, chat } = await dm()
  const parent = await alice.m.send(chat, 'old question')
  await settle(alice.m, bob.m)
  await bob.m.send(chat, 'old answer', { thread: parent })
  await bob.m.send(chat, 'old chatter 1')
  await bob.m.send(chat, 'old chatter 2')
  await settle(alice.m, bob.m)
  await alice.m.pin(chat, parent!, true)
  await settle(alice.m, bob.m)
  expect((await snap(alice.m)).chats.find(c => c.id === chat)!.unread).toBe(2)
  skew = 10 * DAY
  await bob.m.send(chat, 'new chatter')
  await bob.m.send(chat, 'new answer', { thread: parent })
  await settle(alice.m, bob.m)
  await alice.m.setRetention(5)
  return { alice, bob, chat, parent: parent! }
}

describe('retention with threads and pins', () => {
  test('what is older than the limit goes from this device; the pin and the thread index stay, and the thread shows what is left', async () => {
    const { alice, chat, parent } = await retention()
    expect(alice.m.getSnapshot().retentionDays).toBe(5)
    expect((await stored(alice, chat)).map(m => m.body)).toEqual(['new chatter', 'new answer'])
    expect(alice.m.messagesOf(chat).map(m => m.body)).toEqual(['new chatter'])
    // The pin is chat state, shared with the others: it stays, with no message to show on this device.
    expect(alice.m.chat(chat)!.pins!.map(p => p.id)).toEqual([parent])
    expect((await alice.m.pinned(chat)).map(p => [p.pin.id, p.message])).toEqual([[parent, undefined]])
    // The thread: its message is gone from here, its newest reply is left.
    const t = await alice.m.thread(chat, parent)
    expect(t.parent).toBeUndefined()
    expect(t.replies.map(m => m.body)).toEqual(['new answer'])
    expect(alice.m.threadInfo(chat, parent).followed).toBe(true)
    await alice.m.markThreadRead(chat, parent)
    expect(alice.m.threadInfo(chat, parent).unread).toBe(0)
    // No limit: nothing more goes, and what went doesn't return.
    await alice.m.setRetention(null)
    expect((await stored(alice, chat)).length).toBe(2)
    expect(alice.m.getSnapshot().retentionDays).toBeNull()
  }, 300_000)

  // Was a bug, fixed: after pruning, the chat's unread count still counts the messages that were pruned.
  // `pruneChat` rewrites the summary with the old `unread` (it only clears `countedAt`, "recounted
  // next time"), so the chat and the app badge keep counting messages that are gone until the chat is
  // opened or something new arrives. Fixed by: recount in `pruneChat` when a read marker is known.
  test('the chat\'s unread count drops the messages that were pruned', async () => {
    const { alice, chat } = await retention()
    // Left: "new chatter" (the thread reply isn't chat unread).
    expect((await snap(alice.m)).chats.find(c => c.id === chat)!.unread).toBe(1)
  }, 300_000)

  // Was a bug, fixed: after pruning, the chat list's "last message" can be a thread reply. `pruneChat` takes
  // the last stored message as it is, while every other write picks the newest one shown in the chat
  // (`inChat`), so the preview shows text that isn't in the conversation. Fixed by: pick it the same way.
  test('the last message shown for the chat after pruning is the newest one in the chat, not a thread reply', async () => {
    const { alice, chat } = await retention()
    expect((await snap(alice.m)).chats.find(c => c.id === chat)!.last?.body).toBe('new chatter')
  }, 300_000)

  test('nothing is pruned when everything is newer than the limit, and the cutoff keeps messages from exactly then', async () => {
    const { alice, bob, chat } = await dm()
    await bob.m.send(chat, 'recent')
    await settle(alice.m, bob.m)
    await alice.m.setRetention(1)
    expect(alice.m.messagesOf(chat).map(m => m.body)).toEqual(['recent'])
    await alice.m.setRetention(-3)
    expect(alice.m.getSnapshot().retentionDays).toBeNull()
    expect((await stored(alice, chat)).length).toBe(1)
  }, 120_000)
})
