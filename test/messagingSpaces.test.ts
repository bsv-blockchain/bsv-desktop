/**
 * Workspaces, channels and threads (src/lib/services/messaging/spaces.ts, messenger.ts), with
 * real MLS between real wallets over an in-memory MessageBox.
 *
 * Covers: a workspace with #general; inviting someone in; an open channel found in the
 * directory and joined; a private channel; threads (replies kept out of the chat, "also send to
 * chat", following, unread); reactions added and taken away; mentions; invite links (straight in,
 * and with approval); admins only for changes and removals; formatting; the state rules.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { applyDirEntry, applyState, channelName, cleanDirEntry, cleanLink, cleanState } from '../src/lib/services/messaging/spaces'
import { mentionToken, parse, plain } from '../src/lib/services/messaging/format'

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

/** Lets everyone poll until nothing changes (each refresh is one poll of inbox and lobby). */
async function settle (...ms: Messenger[]) {
  for (let i = 0; i < 12; i++) {
    for (const m of ms) await m.refresh()
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}


/** Alice starts a workspace; Bob (a contact of Alice) is invited and joins. */
async function workspaceWithTwo () {
  const server = new FakeServer()
  const aliceKey = PrivateKey.fromRandom()
  const alice = await device(server, aliceKey, 'Mac')
  const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString()])
  const ws = await alice.m.createWorkspace('Babbage')
  await alice.m.addPeople(ws, [bob.w])
  await settle(alice.m, bob.m)
  return { server, alice, bob, ws }
}

describe('workspaces and channels', () => {
  test('a workspace starts with #general; an invited contact joins and sees the directory', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    expect(alice.m.chat(ws)?.x).toMatchObject({ kind: 'workspace', name: 'Babbage', admins: [alice.w] })
    expect(bob.m.chat(ws)?.state).toBe('active')
    expect(bob.m.chat(ws)?.x?.name).toBe('Babbage')
    expect(bob.m.chat(ws)?.persons.sort()).toEqual([alice.w, bob.w].sort())
    // #general is a default channel: the new member is in it (or on the way) by themselves.
    expect(bob.m.channelDirectory(ws).map(e => [e.name, e.joined])).toEqual([['general', true]])
    expect(alice.m.channelDirectory(ws).map(e => [e.name, e.joined])).toEqual([['general', true]])
  }, 120_000)

  test('an open channel is joined from the directory; messages both ways; admins only can rename', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    const dev = await alice.m.createChannel(ws, 'Dev Talk', { topic: 'Builds and bugs' })
    await settle(alice.m, bob.m)
    const listed = bob.m.channelDirectory(ws).find(e => e.id === dev)
    expect(listed).toMatchObject({ name: 'dev-talk', topic: 'Builds and bugs', joined: false })

    await bob.m.joinChannel(dev)
    for (let i = 0; i < 3; i++) await settle(alice.m, bob.m)
    expect(bob.m.chat(dev)?.state).toBe('active')
    expect(bob.m.chat(dev)?.x).toMatchObject({ kind: 'channel', ws, name: 'dev-talk' })

    await bob.m.send(dev, 'hello channel')
    await settle(alice.m, bob.m)
    expect(alice.m.messagesOf(dev).map(m => m.body)).toEqual(['hello channel'])

    await expect(bob.m.updateSpace(dev, { name: 'mine' })).rejects.toThrow(/admins/)
    await alice.m.updateSpace(dev, { name: 'engineering', topic: 'All things code' })
    await settle(alice.m, bob.m)
    expect(bob.m.chat(dev)?.x).toMatchObject({ name: 'engineering', topic: 'All things code', rev: 2 })
    expect(bob.m.channelDirectory(ws).find(e => e.id === dev)?.name).toBe('engineering')
  }, 180_000)

  test('a private channel is not listed; invited workspace members go straight in', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    const secret = await alice.m.createChannel(ws, 'leads', { private: true })
    await settle(alice.m, bob.m)
    expect(bob.m.channelDirectory(ws).some(e => e.id === secret)).toBe(false)
    await alice.m.addPeople(secret, [bob.w])
    await settle(alice.m, bob.m)
    expect(bob.m.getSnapshot().requests).toEqual([])
    expect(bob.m.chat(secret)?.state).toBe('active')
    expect(bob.m.chat(secret)?.x).toMatchObject({ kind: 'channel', private: true, name: 'leads' })
  }, 120_000)

  test('an admin removes someone; a non-admin can\'t', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    const general = alice.m.channelDirectory(ws)[0].id
    await bob.m.joinChannel(general)
    for (let i = 0; i < 3; i++) await settle(alice.m, bob.m)
    await expect(bob.m.removePerson(general, alice.w)).rejects.toThrow(/admins/)
    await alice.m.removePerson(general, bob.w)
    await settle(alice.m, bob.m)
    expect(alice.m.chat(general)?.persons).toEqual([alice.w])
    expect(bob.m.chat(general)?.state).toBe('left')
    expect(bob.m.chat(general)?.removed).toBe(true)
  }, 180_000)
})

describe('invite links', () => {
  test('a link lets a stranger in; with approval, only once the maker says yes', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const carol = await device(server, PrivateKey.fromRandom(), 'Pixel')
    const dave = await device(server, PrivateKey.fromRandom(), 'iPhone')
    const ws = await alice.m.createWorkspace('Open Source')

    const open = await alice.m.createInviteLink(ws)
    await carol.m.joinWithLink(open)
    for (let i = 0; i < 2; i++) await settle(alice.m, carol.m)
    expect(carol.m.chat(ws)?.state).toBe('active')
    expect(carol.m.chat(ws)?.x?.name).toBe('Open Source')

    const gated = await alice.m.createInviteLink(ws, { approve: true })
    await dave.m.joinWithLink(gated)
    await settle(alice.m, dave.m)
    expect(dave.m.chat(ws)?.state).toBe('joining')
    expect(dave.m.chat(ws)?.knockApproval).toBe(true)
    expect(alice.m.chat(ws)?.knocks?.map(k => k.person)).toEqual([dave.w])
    await alice.m.answerKnock(ws, dave.w, true)
    for (let i = 0; i < 2; i++) await settle(alice.m, dave.m, carol.m)
    expect(dave.m.chat(ws)?.state).toBe('active')

    // A made-up secret gets nobody in.
    const eve = await device(server, PrivateKey.fromRandom(), 'Mac')
    await eve.m.joinWithLink({ ...open, token: 'ab'.repeat(16) })
    await settle(alice.m, eve.m)
    expect(eve.m.chat(ws)?.state).toBe('joining')

    // A revoked link stops working.
    await alice.m.revokeInviteLink(ws, alice.m.chat(ws)!.links![0].h)
    const frank = await device(server, PrivateKey.fromRandom(), 'Mac')
    await frank.m.joinWithLink(open)
    await settle(alice.m, frank.m)
    expect(frank.m.chat(ws)?.state).toBe('joining')
  }, 240_000)
})

describe('threads, reactions and mentions', () => {
  test('thread replies stay out of the chat; also-send shows in both; following and unread', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel', [aliceKey.toPublicKey().toString()])
    const chat = await alice.m.startChat([bob.w], 'Project')
    await settle(alice.m, bob.m)

    await alice.m.send(chat, 'Quick reminder for the project')
    await settle(alice.m, bob.m)
    const parent = bob.m.messagesOf(chat)[0]

    await bob.m.send(chat, 'Got it, thanks!', { thread: parent.id })
    await bob.m.send(chat, 'Also for everyone', { thread: parent.id, alsoChat: true })
    await settle(alice.m, bob.m)

    // The chat shows the parent and the also-sent reply; the thread has both replies.
    expect(alice.m.messagesOf(chat).map(m => m.body)).toEqual(['Quick reminder for the project', 'Also for everyone'])
    const t = await alice.m.thread(chat, parent.id)
    expect(t.parent?.body).toBe('Quick reminder for the project')
    expect(t.replies.map(m => m.body)).toEqual(['Got it, thanks!', 'Also for everyone'])

    // Alice wrote the message: she follows it; 2 unread replies; only the also-sent one counts in the chat.
    const info = alice.m.threadInfo(chat, parent.id)
    expect(info).toMatchObject({ count: 2, unread: 2, followed: true, persons: [bob.w] })
    expect(alice.m.getSnapshot().threads.map(x => [x.parent, x.unread])).toEqual([[parent.id, 2]])
    expect(alice.m.getSnapshot().chats.find(c => c.id === chat)?.unread).toBe(1)
    await alice.m.markThreadRead(chat, parent.id)
    expect(alice.m.threadInfo(chat, parent.id).unread).toBe(0)

    // Bob replied, so he follows too; unfollowing keeps it off.
    expect(bob.m.threadInfo(chat, parent.id).followed).toBe(true)
    await bob.m.followThread(chat, parent.id, false)
    await alice.m.send(chat, 'more', { thread: parent.id })
    await settle(alice.m, bob.m)
    expect(bob.m.threadInfo(chat, parent.id)).toMatchObject({ followed: false, count: 3 })
    expect(bob.m.getSnapshot().threads).toEqual([])
  }, 120_000)

  test('reactions toggle; mentions notify even when muted; formatting is sent with plain text', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const notes: any[] = []
    const alice = await device(server, aliceKey, 'Mac')
    const bobKey = PrivateKey.fromRandom()
    const bobWallet = new ProtoWallet(bobKey)
    const bobW = bobKey.toPublicKey().toString()
    const bobM = await Messenger.open({ wallet: bobWallet as any, messageBox: server.clientFor(bobW), kv: new MemoryKv(), random, deviceLabel: 'Pixel', isContact: p => p === aliceKey.toPublicKey().toString(), onNotify: n => notes.push(n), nameOf: p => (p === bobW ? 'Bob' : undefined) })
    opened.push(bobM)
    const chat = await alice.m.startChat([bobW], 'Team')
    await settle(alice.m, bobM)
    await bobM.setMuted(chat, true)

    await alice.m.send(chat, 'plain, muted')
    await alice.m.send(chat, `**Heads up** ${mentionToken(bobW)}, see _this_`)
    await settle(alice.m, bobM)
    const [first, second] = bobM.messagesOf(chat)
    expect(first.markdown).toBeUndefined()
    expect(second.markdown).toBe(`**Heads up** ${mentionToken(bobW)}, see _this_`)
    expect(second.mentions).toEqual([bobW.toLowerCase()])
    expect(notes.filter(n => n.chat === chat && n.body).map(n => [n.body, n.mention])).toEqual([[second.body, true]])

    await bobM.react(chat, second.id, '👍')
    await settle(alice.m, bobM)
    expect(alice.m.messagesOf(chat)[1].reactions).toEqual({ '👍': [bobW] })
    await bobM.react(chat, second.id, '👍')
    await settle(alice.m, bobM)
    expect(alice.m.messagesOf(chat)[1].reactions).toEqual({})
  }, 120_000)
})

describe('rules (no network)', () => {
  const A = '02' + 'a'.repeat(64)
  const B = '03' + 'b'.repeat(64)
  const ws = '11111111-1111-4111-8111-111111111111'
  const at = '2026-12-15T00:00:00.000Z'
  test('state: only admins replace it, only newer, never another kind or workspace', () => {
    const s1 = cleanState({ kind: 'channel', ws, name: 'General', admins: [A], rev: 1, by: A, at })!
    expect(s1.name).toBe('general')
    expect(applyState(undefined, s1, B)).toEqual(s1)
    expect(applyState(s1, { ...s1, rev: 2, by: B, name: 'x' }, B)).toBeUndefined()
    expect(applyState(s1, { ...s1, rev: 1, name: 'x' }, A)).toBeUndefined()
    expect(applyState(s1, { ...s1, rev: 2, name: 'x' }, A)?.name).toBe('x')
    expect(applyState(s1, { ...s1, rev: 2, kind: 'workspace' }, A)).toBeUndefined()
    expect(applyState(s1, { ...s1, rev: 2, ws: '22222222-2222-4222-8222-222222222222' }, A)).toBeUndefined()
    expect(cleanState({ kind: 'channel', name: 'x', admins: [], rev: 1, by: A, at })).toBeUndefined()
  })
  test('directory: listed by its creator; changed by them or a workspace admin, newer only', () => {
    const id = '33333333-3333-4333-8333-333333333333'
    const e = { id, name: 'dev', by: B, rev: 1, at }
    expect(applyDirEntry({}, e, A, [A])).toBeUndefined()
    const d1 = applyDirEntry({}, e, B, [A])!
    expect(applyDirEntry(d1, { ...e, rev: 2, name: 'x', by: A }, A, [A])?.[id]).toMatchObject({ name: 'x', by: B })
    expect(applyDirEntry(d1, { ...e, rev: 2, name: 'x' }, '02' + 'c'.repeat(64), [A])).toBeUndefined()
    expect(applyDirEntry(d1, { ...e, rev: 1, name: 'y' }, B, [A])).toBeUndefined()
  })
  test('channel names and formatting', () => {
    expect(channelName('#Product Updates!')).toBe('product-updates')
    expect(channelName('  Ünïcode  näme ')).toBe('ünïcode-näme')
    expect(plain('**bold** and <@' + A + '>', () => 'Ann')).toBe('bold and @Ann')
    expect(parse('<script>x</script>')[0]).toEqual({ t: 'p', c: [{ t: 'text', v: '<script>x</script>' }] })
    expect(parse('[x](javascript:alert(1))')[0]).toEqual({ t: 'p', c: [{ t: 'text', v: '[x](javascript:alert(1))' }] })
  })
})

describe('invite link text', () => {
  test('round trip, and junk refused', async () => {
    const { inviteLinkUrl, parseInviteLink } = await import('../src/lib/services/messaging/spaces')
    const l = { ws: '11111111-1111-4111-8111-111111111111', by: '02' + 'a'.repeat(64), token: 'ab'.repeat(16), name: 'Café & Co' }
    expect(parseInviteLink(`  ${inviteLinkUrl(l)} `)).toEqual(l)
    expect(parseInviteLink('bsv-browser://join?w=x&i=y&t=z')).toBeUndefined()
    expect(parseInviteLink('https://example.com')).toBeUndefined()
    // A deep link's parameter arrives decoded: the name keeps its spaces (and a stray %).
    const decoded = `bsv-browser://join?w=${l.ws}&i=${l.by}&t=${l.token}&n=Agent Lab 100%`
    expect(parseInviteLink(decoded)?.name).toBe('Agent Lab 100%')
  })
})

describe('links carry approval; channel links', () => {
  test('approval flag and channel link round trip', async () => {
    const { inviteLinkUrl, parseInviteLink, channelLinkUrl, parseChannelLink } = await import('../src/lib/services/messaging/spaces')
    const l = { ws: '11111111-1111-4111-8111-111111111111', by: '02' + 'a'.repeat(64), token: 'ab'.repeat(16), approve: true }
    expect(parseInviteLink(inviteLinkUrl(l))).toEqual(l)
    const c = { ws: '11111111-1111-4111-8111-111111111111', chat: '22222222-2222-4222-8222-222222222222' }
    expect(parseChannelLink(` ${channelLinkUrl(c.ws, c.chat)} `)).toEqual(c)
    expect(parseChannelLink('bsv-browser://channel?w=1&c=2')).toBeUndefined()
  })
})

describe('more for workspaces and channels', () => {
  test('a new member joins #general by themselves; pins, edits and removals reach everyone', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    for (let i = 0; i < 3; i++) await settle(alice.m, bob.m)
    const general = alice.m.chat(ws)!.x!.defaults![0]
    expect(bob.m.chat(general)?.state).toBe('active')

    await alice.m.send(general, 'Agenda for Friday')
    await settle(alice.m, bob.m)
    const msg = bob.m.messagesOf(general)[0]
    await bob.m.pin(general, msg.id, true)
    await settle(alice.m, bob.m)
    expect(alice.m.chat(general)?.pins?.map(p => [p.id, p.by])).toEqual([[msg.id, bob.w]])
    expect((await alice.m.pinned(general))[0].message?.body).toBe('Agenda for Friday')

    // Only the sender edits; the edit reaches the other side.
    await expect(bob.m.edit(general, msg.id, 'hijacked')).rejects.toThrow(/own messages/)
    await alice.m.edit(general, msg.id, 'Agenda for **Monday**')
    await settle(alice.m, bob.m)
    const edited = bob.m.messagesOf(general)[0]
    expect([edited.body, edited.markdown, !!edited.edited]).toEqual(['Agenda for Monday', 'Agenda for **Monday**', true])

    // Bob (not an admin) can't remove Alice's message; Alice removes it, and its pin goes.
    await expect(bob.m.remove(general, msg.id)).rejects.toThrow(/sender or an admin/)
    await alice.m.remove(general, msg.id)
    await settle(alice.m, bob.m)
    expect(bob.m.messagesOf(general)[0]).toMatchObject({ deleted: true, body: '' })
    expect(bob.m.chat(general)?.pins ?? []).toEqual([])
  }, 240_000)

  test('an admin removes someone else\'s message in a channel; workspace picture and about; member status', async () => {
    const { alice, bob, ws } = await workspaceWithTwo()
    for (let i = 0; i < 3; i++) await settle(alice.m, bob.m)
    const general = alice.m.chat(ws)!.x!.defaults![0]
    await bob.m.send(general, 'spam')
    await settle(alice.m, bob.m)
    await alice.m.remove(general, alice.m.messagesOf(general)[0].id)
    await settle(alice.m, bob.m)
    expect(bob.m.messagesOf(general)[0].deleted).toBe(true)

    // A real 1×1 PNG: the picture's size is read from its header.
    const icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    await alice.m.updateSpace(ws, { icon, about: 'Where the agents live' })
    await settle(alice.m, bob.m)
    expect(bob.m.chat(ws)?.x).toMatchObject({ icon, about: 'Where the agents live' })
    await expect(alice.m.updateSpace(ws, { icon: 'data:text/html;base64,AAAA' })).rejects.toThrow(/smaller picture/)
    // A few bytes that claim 16 000 px square (a decoding bomb) are refused.
    const bomb = Buffer.from('89504e470d0a1a0a0000000d4948445200003e8000003e800100000000', 'hex').toString('base64')
    await expect(alice.m.updateSpace(ws, { icon: 'data:image/png;base64,' + bomb })).rejects.toThrow(/smaller picture/)
    await expect(bob.m.updateSpace(ws, { about: 'mine' })).rejects.toThrow(/admins/)

    const carol = await device(new FakeServer(), PrivateKey.fromRandom(), 'Mac')
    await alice.m.addPeople(ws, [carol.w])
    const details = await alice.m.memberDetails(ws)
    expect(details.find(d => d.person === bob.w)).toMatchObject({ joined: true, admin: false })
    expect(details.find(d => d.person === carol.w)).toMatchObject({ joined: false })
    expect(details.find(d => d.person === alice.w)).toMatchObject({ joined: true, admin: true })
  }, 240_000)
})

describe('chosen names', () => {
  test('a person\'s chosen name reaches their chats and requests; only from themselves', async () => {
    const server = new FakeServer()
    const aliceKey = PrivateKey.fromRandom()
    const alice = await device(server, aliceKey, 'Mac')
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel')
    await alice.m.setDisplayName('Alice Smith')
    const chat = await alice.m.startChat([bob.w])
    await settle(alice.m, bob.m)
    // From the request already (before Bob accepts).
    expect(bob.m.chosenNameOf(alice.w)).toBe('Alice Smith')
    await bob.m.accept(chat)
    await settle(alice.m, bob.m)
    await alice.m.setDisplayName('Alice S.')
    await settle(alice.m, bob.m)
    expect(bob.m.chosenNameOf(alice.w)).toBe('Alice S.')
    expect(alice.m.displayName).toBe('Alice S.')
    // Nobody else can set Alice's name: names are only taken from the sender's own devices.
    expect(alice.m.chosenNameOf(alice.w)).toBeUndefined()
  }, 120_000)
})

describe('newer versions', () => {
  const admin = '02' + 'a'.repeat(64)
  const at = '2026-12-15T00:00:00.000Z'
  test('fields a newer app put in `more` survive an older admin\'s change', () => {
    const v2 = cleanState({ kind: 'workspace', name: 'Lab', admins: [admin], rev: 3, by: admin, at, more: { colour: 'teal', rules: ['be kind'] } })
    expect(v2?.more).toEqual({ colour: 'teal', rules: ['be kind'] })
    // An older app renames: it spreads the state it has, so `more` goes along unchanged.
    const renamed = applyState(v2, { ...v2!, name: 'Lab 2', rev: 4 }, admin)
    expect(renamed?.more).toEqual({ colour: 'teal', rules: ['be kind'] })
  })
  test('`more` is plain JSON within a size limit; anything else is dropped, the rest kept', () => {
    expect(cleanState({ kind: 'workspace', name: 'Lab', admins: [admin], rev: 1, by: admin, at, more: 'x' })?.more).toBeUndefined()
    expect(cleanState({ kind: 'workspace', name: 'Lab', admins: [admin], rev: 1, by: admin, at, more: [1] })?.more).toBeUndefined()
    const big = cleanState({ kind: 'workspace', name: 'Lab', admins: [admin], rev: 1, by: admin, at, more: { pad: 'x'.repeat(9000) } })
    expect(big?.name).toBe('Lab')
    expect(big?.more).toBeUndefined()
    const id = '11111111-2222-4333-8444-555555555555'
    expect(cleanDirEntry({ id, name: 'dev', by: admin, rev: 1, at, more: { emoji: '🛠' } })?.more).toEqual({ emoji: '🛠' })
    expect(cleanLink({ h: 'a'.repeat(64), by: admin, more: { uses: 5 } })?.more).toEqual({ uses: 5 })
  })
})
