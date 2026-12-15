/**
 * The lobby's field checks and what a device does with malformed or hostile lobby items
 * (src/lib/services/messaging/lobby.ts, messenger.ts `onLobby`).
 *
 * Part one feeds `sanitizeItem` malformed `space`, `who`, `name`, `persons`, `chat` and knock fields.
 * Part two posts genuinely signed items from a stranger's certified device into a real Messenger's
 * lobby, so a malformed field has to be refused by the whole path, and nothing may be reported as an
 * error. Bugs found along the way are kept as regression tests, each with a comment saying what was wrong.
 */
import { webcrypto } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { Messenger, newChatId } from '../src/lib/services/messaging/messenger'
import { MemoryKv } from '../src/lib/services/messaging/kv'
import { LOBBY_BOX, loadOrCreateDevice, type DeviceDescriptor } from '../src/lib/services/messaging/device'
import { cleanName, sanitizeItem } from '../src/lib/services/messaging/lobby'
import { newNonce, sha256Hex, signParts } from '../src/lib/services/messaging/seal'

const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const A = '02' + 'a'.repeat(64)
const B = '03' + 'b'.repeat(64)
const CHAT = '11111111-2222-4333-8444-555555555555'
const WS = '22222222-3333-4444-8555-666666666666'

describe('sanitizeItem: what is taken from the wire', () => {
  test('anything that is not an item of a known kind is refused', () => {
    for (const junk of [null, undefined, 7, 'request', true, [], [{ kind: 'hello' }], {}, { kind: 7 }, { kind: 'constructor' }, { kind: '__proto__' }, { kind: 'toString' }, { kind: 'REQUEST' }]) {
      expect(sanitizeItem(junk)).toBeNull()
    }
    expect(sanitizeItem({ kind: 'hello', extra: 'x', chat: CHAT })).toEqual({ kind: 'hello' })
  })

  test('chat ids: only hex and dashes, 8 to 64 characters', () => {
    const ok = (chat: unknown) => sanitizeItem({ kind: 'left', chat })
    expect(ok(CHAT)).toEqual({ kind: 'left', chat: CHAT })
    for (const bad of [undefined, null, 7, ['a'], { a: 1 }, '', 'abc', 'abcdef1', 'g'.repeat(20), `${CHAT} `, ' ' + CHAT, `${CHAT}\n`, '../../../etc', 'a'.repeat(65), `${CHAT}/x`, `${CHAT}\u0000`]) expect(ok(bad)).toBeNull()
    for (const kind of ['accepted', 'declined', 'left']) expect(sanitizeItem({ kind })).toBeNull()
  })

  test('removed: only a device key', () => {
    expect(sanitizeItem({ kind: 'removed', device: A })).toEqual({ kind: 'removed', device: A })
    for (const bad of [undefined, 7, '', A + '0', A.slice(1), '04' + 'a'.repeat(64), 'z'.repeat(66), [A], { d: A }]) expect(sanitizeItem({ kind: 'removed', device: bad })).toBeNull()
  })

  test('persons of a request: only keys, at most 64, at least one', () => {
    const req = (persons: unknown) => sanitizeItem({ kind: 'request', chat: CHAT, persons })
    expect(req([A, 'nope', 7, null, B])).toMatchObject({ persons: [A, B] })
    for (const bad of [undefined, null, 'a', A, {}, [], ['x'], [7], [A.slice(2)], [A + 'f']]) expect(req(bad)).toBeNull()
    const many = Array.from({ length: 100 }, (_, i) => '02' + i.toString(16).padStart(64, '0'))
    expect((req(many) as any).persons.length).toBe(64)
    expect(sanitizeItem({ kind: 'request', persons: [A] })).toBeNull()
  })

  test('space of a request: a workspace, or a channel with a workspace id; anything else is no space, a channel without one refuses the request', () => {
    const req = (space: unknown) => sanitizeItem({ kind: 'request', chat: CHAT, persons: [A], space }) as any
    expect(req({ kind: 'workspace' }).space).toEqual({ kind: 'workspace' })
    expect(req({ kind: 'workspace', ws: WS, private: true }).space).toEqual({ kind: 'workspace' })
    expect(req({ kind: 'channel', ws: WS }).space).toEqual({ kind: 'channel', ws: WS })
    expect(req({ kind: 'channel', ws: WS, private: 1 }).space).toEqual({ kind: 'channel', ws: WS, private: true })
    expect(req({ kind: 'channel', ws: WS, private: 0 }).space).toEqual({ kind: 'channel', ws: WS })
    for (const bad of [undefined, null, 'workspace', 7, true, [], ['workspace'], {}, { kind: 'dm' }, { kind: 'Workspace' }, { kind: ['workspace'] }, { kind: 'constructor' }]) expect(req(bad)).toMatchObject({ kind: 'request', persons: [A] })
    for (const bad of [undefined, null, 7, '', 'x', '1111111A-2222-4333-8444-555555555555', '11111111-2222-3333-8444-555555555555', '11111111-2222-4333-c444-555555555555', `${WS}x`, [WS], { ws: WS }]) expect(req({ kind: 'channel', ws: bad })).toBeNull()
    for (const bad of [undefined, null, 7, 'x']) expect(req(bad)?.space).toBeUndefined()
    expect(req({ kind: 'channel', ws: WS, extra: 'x', admins: [A] }).space).toEqual({ kind: 'channel', ws: WS })
  })

  test('who and name: no control or direction-changing characters, who at most 40, name at most 80, blank means none', () => {
    const who = (w: unknown) => (sanitizeItem({ kind: 'knock', chat: CHAT, t: 'ab'.repeat(16), who: w }) as any)?.who
    expect(who('Alice')).toBe('Alice')
    expect(who('Al‮ice\u0000\u001b⁦')).toBe('Alice')
    expect(who('x'.repeat(100))).toBe('x'.repeat(40))
    expect(who('  padded \n')).toBe('padded')
    for (const blank of [undefined, null, 7, '', '   ', '\u0000‮', {}, ['x'], true]) expect(who(blank)).toBeUndefined()
    const req = (name: unknown, w: unknown) => sanitizeItem({ kind: 'request', chat: CHAT, persons: [A], name, who: w }) as any
    expect(req('Team‮ chat\u0000', 'Al⁧')).toMatchObject({ name: 'Team chat', who: 'Al' })
    expect(req('n'.repeat(200), undefined).name.length).toBe(80)
    expect(req('  ', '  ')).not.toHaveProperty('name')
    expect(req(7, 7)).not.toHaveProperty('who')
    expect(cleanName('\u0007bell\u007f')).toBe('bell')
  })

  test('knock: a 32 to 64 character lowercase hex secret and a chat id; extra fields are dropped', () => {
    const knock = (x: Record<string, unknown>) => sanitizeItem({ kind: 'knock', chat: CHAT, t: 'ab'.repeat(16), ...x })
    expect(knock({})).toEqual({ kind: 'knock', chat: CHAT, t: 'ab'.repeat(16) })
    expect(knock({ t: 'a'.repeat(64) })).toMatchObject({ t: 'a'.repeat(64) })
    for (const t of [undefined, null, 7, '', 'a'.repeat(31), 'a'.repeat(65), 'AB'.repeat(16), 'zz'.repeat(16), ' ' + 'a'.repeat(32), 'a'.repeat(32) + '\n', ['ab'.repeat(16)], { t: 'ab'.repeat(16) }]) expect(knock({ t })).toBeNull()
    for (const chat of [undefined, '', 'short', 7, null]) expect(knock({ chat })).toBeNull()
    expect(Object.keys(knock({ who: 'Eve', admin: true, space: { kind: 'workspace' }, persons: [A] })!).sort()).toEqual(['chat', 'kind', 't', 'who'])
  })

  test('a request keeps only its own fields, whatever else it carries', () => {
    const item = sanitizeItem({ kind: 'request', chat: CHAT, persons: [A], name: 'x', admins: [A], t: 'ab'.repeat(16), __proto__: { polluted: true }, constructor: { x: 1 } }) as any
    expect(Object.keys(item).sort()).toEqual(['chat', 'kind', 'name', 'persons'])
    expect(({} as any).polluted).toBeUndefined()
    expect(JSON.parse('{"kind":"request","chat":"' + CHAT + '","persons":["' + A + '"],"__proto__":{"polluted":true}}')).toBeTruthy()
    expect(sanitizeItem(JSON.parse('{"kind":"request","chat":"' + CHAT + '","persons":["' + A + '"],"__proto__":{"polluted":true}}'))).toEqual({ kind: 'request', chat: CHAT, persons: [A] })
    expect(({} as any).polluted).toBeUndefined()
  })
})

// ── Through a real Messenger ─────────────────────────────────────────────────

interface Stored { messageId: string; sender: string; created_at: string; body: string }
class FakeServer {
  boxes = new Map<string, Stored[]>()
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

async function device (server: FakeServer, root: PrivateKey, label: string, contacts: string[] = []) {
  const w = root.toPublicKey().toString()
  const m = await Messenger.open({ wallet: new ProtoWallet(root) as any, messageBox: server.clientFor(w), kv: new MemoryKv(), random, deviceLabel: label, isContact: p => contacts.includes(p), onError: e => errors.push(e) })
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
async function until (check: () => boolean | Promise<boolean>, ms: Messenger[], rounds = 200) {
  for (let i = 0; i < rounds; i++) {
    if (await check()) return true
    for (const m of ms) await m.refresh()
    await sleep(40)
  }
  return check()
}

/** A certified device whose key the test holds, so what it posts is genuinely signed. */
interface Ghost { w: string; key: PrivateKey; desc: DeviceDescriptor }
async function ghost (): Promise<Ghost> {
  const root = PrivateKey.fromRandom()
  const { key, descriptor } = await loadOrCreateDevice(new MemoryKv(), new ProtoWallet(root) as any, 'Ghost')
  return { w: root.toPublicKey().toString(), key, desc: descriptor }
}
/** Posts `item` (any shape) into `to`'s lobby, signed by `g` exactly as `Lobby.post` would. */
async function post (server: FakeServer, g: Ghost, to: string, item: unknown) {
  const i = JSON.stringify(item)
  const ts = Date.now()
  const n = newNonce()
  const body = { v: 1, dev: g.desc, i, to, ts, n, sig: signParts(g.key, ['bsv-browser/messages/lobby/v1', to, sha256Hex(i), String(ts), n]) }
  await server.clientFor(g.w).sendMessage({ recipient: to, messageBox: LOBBY_BOX, body: JSON.stringify(body) })
}
const requestsOf = async (m: Messenger) => { await sleep(120); return m.getSnapshot().requests.map(r => r.id) }

describe('malformed lobby items sent by a stranger to a real device', () => {
  test('malformed requests and knocks leave nothing behind and report no error', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const ws = await alice.m.createWorkspace('Open Source')
    const link = await alice.m.createInviteLink(ws, { approve: true })
    const eve = await ghost()
    errors.length = 0
    const chat = () => newChatId(random)
    const bad: unknown[] = [
      { kind: 'request', chat: chat(), persons: [eve.w], space: { kind: 'channel' } },
      { kind: 'request', chat: chat(), persons: [eve.w], space: { kind: 'channel', ws: 'x' } },
      { kind: 'request', chat: chat(), persons: 'everyone' },
      { kind: 'request', chat: chat(), persons: [] },
      { kind: 'request', persons: [alice.w, eve.w] },
      { kind: 'knock', chat: ws, t: 'AB'.repeat(16) },
      { kind: 'knock', chat: ws, t: link.token.slice(1) },
      { kind: 'knock', chat: ws, t: 7 },
      { kind: 'knock', t: link.token },
      { kind: 'knock', chat: 'short', t: link.token },
      { kind: 'left', chat: ws },
      { kind: 'accepted', chat: ws },
      { kind: 'declined', chat: ws },
    ]
    for (const item of bad) await post(server, eve, alice.w, item)
    // A request that is well formed but not about Alice: she isn't in its list of persons.
    await post(server, eve, alice.w, { kind: 'request', chat: chat(), persons: [eve.w, B] })
    await settle(alice.m)
    expect(await requestsOf(alice.m)).toEqual([])
    expect(alice.m.chat(ws)).toMatchObject({ state: 'active', persons: [alice.w] })
    expect(alice.m.chat(ws)!.knocks ?? []).toEqual([])
    expect(alice.m.getSnapshot().chats.length).toBe(2)
    expect(errors).toEqual([])
    // Control: the same stranger's well-formed request is taken, and her well-formed knock waits.
    const asked = chat()
    await post(server, eve, alice.w, { kind: 'request', chat: asked, persons: [alice.w, eve.w], name: 'Hi' })
    await post(server, eve, alice.w, { kind: 'knock', chat: ws, t: link.token })
    await settle(alice.m)
    expect(await requestsOf(alice.m)).toEqual([asked])
    expect(alice.m.chat(ws)!.knocks!.map(k => k.person)).toEqual([eve.w])
  }, 120_000)

  test('a request into a workspace or channel from outside it waits like any stranger\'s; it never joins on its own', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const ws = await alice.m.createWorkspace('Babbage')
    const eve = await ghost()
    const w2 = newChatId(random)
    const c1 = newChatId(random)
    const c2 = newChatId(random)
    await post(server, eve, alice.w, { kind: 'request', chat: w2, persons: [alice.w, eve.w], name: 'Free money', space: { kind: 'workspace' } })
    // Into a channel of Alice's own workspace, but Eve isn't in it; and a private one.
    await post(server, eve, alice.w, { kind: 'request', chat: c1, persons: [alice.w, eve.w], name: 'general', space: { kind: 'channel', ws } })
    await post(server, eve, alice.w, { kind: 'request', chat: c2, persons: [alice.w, eve.w], name: 'leads', space: { kind: 'channel', ws, private: true } })
    await settle(alice.m)
    expect((await requestsOf(alice.m)).sort()).toEqual([w2, c1, c2].sort())
    for (const id of [w2, c1, c2]) expect(alice.m.chat(id)).toMatchObject({ state: 'request', createdBy: eve.w })
    expect(alice.m.chat(w2)!.space).toEqual({ kind: 'workspace' })
    // Eve isn't in Babbage: her "channels of Babbage" are plain chat requests, never filed under it.
    expect(alice.m.chat(c1)!.space).toBeUndefined()
    expect(alice.m.chat(c2)!.space).toBeUndefined()
  }, 120_000)

  test('a stranger can\'t change, answer or end a workspace Alice is in, by naming its id', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const ws = await alice.m.createWorkspace('Babbage')
    const general = alice.m.chat(ws)!.x!.defaults![0]
    const eve = await ghost()
    const before = { ws: alice.m.chat(ws)!, general: alice.m.chat(general)! }
    for (const chat of [ws, general]) {
      await post(server, eve, alice.w, { kind: 'request', chat, persons: [alice.w, eve.w], name: 'Pwned', space: { kind: 'workspace' } })
      await post(server, eve, alice.w, { kind: 'left', chat })
      await post(server, eve, alice.w, { kind: 'accepted', chat })
      await post(server, eve, alice.w, { kind: 'declined', chat })
    }
    await post(server, eve, alice.w, { kind: 'removed', device: alice.m.getSnapshot().me!.d })
    await settle(alice.m)
    for (const [chat, was] of [[ws, before.ws], [general, before.general]] as const) {
      expect(alice.m.chat(chat)).toMatchObject({ state: 'active', persons: was.persons, name: was.name, createdBy: alice.w })
    }
    expect(await requestsOf(alice.m)).toEqual([])
    expect(alice.m.getSnapshot().status).toBe('ready')
  }, 120_000)

  test('a knock\'s `who` is taken as the knocker\'s own chosen name, cleaned, and names nobody else', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const ws = await alice.m.createWorkspace('Babbage')
    const link = await alice.m.createInviteLink(ws, { approve: true })
    const eve = await ghost()
    await post(server, eve, alice.w, { kind: 'knock', chat: ws, t: link.token, who: `Eve‮\u0000${'x'.repeat(80)}`, name: 'Alice', person: alice.w })
    await settle(alice.m)
    expect(alice.m.chat(ws)!.knocks!.map(k => k.person)).toEqual([eve.w])
    expect(alice.m.chosenNameOf(eve.w)).toBe(('Eve' + 'x'.repeat(80)).slice(0, 40))
    expect(alice.m.chosenNameOf(alice.w)).toBeUndefined()
    // Not allowed in: only the maker's answer lets her in.
    expect(alice.m.chat(ws)!.persons).toEqual([alice.w])
  }, 120_000)

  // Was a bug (low), fixed: `sanitizeItem` accepted any run of 8 to 64 hex digits and dashes as a chat id (a
  // request's `chat`), while a chat id is a UUID (as `space.ws` is checked, and as every other part
  // of Messages checks it: `CHAT_ID` in shelf.ts). A stranger's request with the id "--------" or
  // "abcdef12" therefore sits in Requests (up to 3 per person), under an id nothing can ever join
  // (the invitation exchange refuses a chat name that isn't a chat id). Fixed by: check `chat` with the
  // same pattern as `CHAT_ID` for a request and a knock (lobby.ts, `sanitizeItem`).
  test('a request whose chat id is not a chat id is refused', async () => {
    const server = new FakeServer()
    const alice = await device(server, PrivateKey.fromRandom(), 'Mac')
    const eve = await ghost()
    for (const chat of ['--------', 'abcdef12', 'ABCDEF12-ABCD']) await post(server, eve, alice.w, { kind: 'request', chat, persons: [alice.w, eve.w] })
    await settle(alice.m)
    expect(await requestsOf(alice.m)).toEqual([])
  }, 120_000)
})

/** Two real people for the control: knocks and requests are answered by the maker's devices. */
async function pair (): Promise<{ alice: Dev; server: FakeServer }> {
  const server = new FakeServer()
  return { server, alice: await device(server, PrivateKey.fromRandom(), 'Mac') }
}
describe('the control for all of the above', () => {
  test('a real person\'s request and knock go through the same path', async () => {
    const { server, alice } = await pair()
    const bob = await device(server, PrivateKey.fromRandom(), 'Pixel')
    const ws = await alice.m.createWorkspace('Babbage')
    const link = await alice.m.createInviteLink(ws)
    await bob.m.joinWithLink(link)
    expect(await until(() => bob.m.chat(ws)?.state === 'active', [alice.m, bob.m])).toBe(true)
    const chat = await bob.m.startChat([alice.w])
    expect(await until(() => alice.m.chat(chat)?.state === 'request', [alice.m, bob.m])).toBe(true)
  }, 180_000)
})
