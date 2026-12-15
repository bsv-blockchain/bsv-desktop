/**
 * The nonces of notes a device has handled (deviceTransport.ts), kept by the note's day: a note is
 * never played twice, also after a restart; the first format (one list of everything) is moved
 * into days and still refuses what it held; a poll rewrites only the day that changed; and a day
 * goes once it is past the age limit.
 */
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { describe, expect, test } from 'vitest'
import { MemoryKv, getJson, setJson } from '../src/lib/services/messaging/kv'
import { DeviceDirectory, loadOrCreateDevice, type DeviceDescriptor } from '../src/lib/services/messaging/device'
import { DeviceTransport, sealWrapper, type Wrapper } from '../src/lib/services/messaging/deviceTransport'

const DAY = 86_400_000

async function deviceOf (label: string) {
  const root = PrivateKey.fromRandom()
  const { key, descriptor } = await loadOrCreateDevice(new MemoryKv(), new ProtoWallet(root) as any, label)
  return { w: root.toPublicKey().toString(), key, desc: descriptor as DeviceDescriptor }
}

/** A MessageBox holding whatever the test puts in this device's inbox. */
function inbox () {
  let seq = 0
  const list: Array<{ messageId: string; sender: string; createdAt: string; body: string }> = []
  return {
    put: (sender: string, wrapper: Wrapper) => { list.push({ messageId: `m${++seq}`, sender, createdAt: new Date(wrapper.ts).toISOString(), body: JSON.stringify(wrapper) }) },
    mb: {
      sendMessage: async () => ({}),
      listMessages: async () => [...list],
      acknowledgeMessage: async ({ messageIds }: { messageIds: string[] }) => { for (const id of messageIds) list.splice(list.findIndex(m => m.messageId === id), 1); return {} },
    },
  }
}

async function setup (kv: MemoryKv, now: () => number) {
  const me = await deviceOf('Mac')
  const sender = await deviceOf('Phone')
  const server = inbox()
  const got: unknown[] = []
  const open = async () => {
    const directory = new DeviceDirectory(kv)
    await directory.load()
    return new DeviceTransport(server.mb as any, me.desc, me.key, directory, async (_from, data) => { got.push(data) }, kv, () => false, 60_000, now)
  }
  const note = (data: unknown, ts = now()) => sealWrapper(sender.key, sender.desc, me.desc.d, 'app', JSON.stringify(data), ts)
  return { me, sender, server, got, open, note }
}

const dayKeys = async (kv: MemoryKv) => (await kv.keys('seen-notes/')).sort()

describe('seen notes, kept by day', () => {
  test('a note is handled once, also after a restart; only its day is written', async () => {
    const kv = new MemoryKv()
    const now = Date.UTC(2026, 5, 10, 12)
    const s = await setup(kv, () => now)
    const first = s.note({ kind: 'one' })
    s.server.put(s.sender.w, first)
    await (await s.open()).poke()
    expect(s.got).toEqual([{ kind: 'one' }])
    expect(await dayKeys(kv)).toEqual([`seen-notes/${Math.floor(now / DAY)}`])
    expect(await getJson(kv, 'seen-notes')).toBeUndefined()

    // The server hands the same note back after a restart: refused.
    s.server.put(s.sender.w, first)
    await (await s.open()).poke()
    expect(s.got).toHaveLength(1)
  })

  test('the first format is moved into days and still refuses what it held', async () => {
    const kv = new MemoryKv()
    const now = Date.UTC(2026, 5, 10, 12)
    const s = await setup(kv, () => now)
    const old = s.note({ kind: 'old' }, now - 2 * DAY)
    await setJson(kv, 'seen-notes', [[old.n, old.ts], ['f'.repeat(32), now - DAY]])
    s.server.put(s.sender.w, old)
    s.server.put(s.sender.w, s.note({ kind: 'new' }))
    await (await s.open()).poke()
    expect(s.got).toEqual([{ kind: 'new' }])
    expect(await getJson(kv, 'seen-notes')).toBeUndefined()
    const days = [now - 2 * DAY, now - DAY, now].map(ts => `seen-notes/${Math.floor(ts / DAY)}`)
    expect(await dayKeys(kv)).toEqual(days)
  })

  test('a day goes once it is past the age limit', async () => {
    const kv = new MemoryKv()
    let now = Date.UTC(2026, 5, 10, 12)
    const s = await setup(kv, () => now)
    const transport = await s.open()
    s.server.put(s.sender.w, s.note({ kind: 'early' }))
    await transport.poke()
    const early = `seen-notes/${Math.floor(now / DAY)}`
    now += 32 * DAY
    s.server.put(s.sender.w, s.note({ kind: 'later' }))
    await transport.poke()
    expect(s.got).toEqual([{ kind: 'early' }, { kind: 'later' }])
    expect(await dayKeys(kv)).toEqual([`seen-notes/${Math.floor(now / DAY)}`])
    expect(await dayKeys(kv)).not.toContain(early)
  })
})
