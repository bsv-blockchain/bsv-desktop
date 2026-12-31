/**
 * Wallet copy over a real TCP connection on this computer's local network address, through the
 * real listener (electron/walletCopy/listener.ts) with a stand-in ipcMain and window. The phone
 * side is plain Node: it connects, runs the handshake and the receiver.
 *
 * Skipped when this machine has no private IPv4 address. The listener also advertises with
 * Bonjour (dns-sd on macOS, our own announcer elsewhere); that isn't asserted here.
 */
import { describe, expect, it, vi } from 'vitest'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { frameOf, FrameSplitter, isLocalPeer, registerWalletCopyIpc } from '../electron/walletCopy/listener'
import { localIPv4s } from '../electron/walletCopy/mdns'
import { secp256k1Suite, webCryptoAead } from '../src/lib/services/walletCopy/suite'
import { acceptAsResponder, connectAsInitiator, makeInvite, type FramePipe } from '../src/lib/services/walletCopy/protocol'
import { runReceiver, runSender } from '../src/lib/services/walletCopy/session'

// Vitest runs in Node. Only Electron's host APIs are absent. Both the listener
// and the compiled macOS helper still transfer synthetic wallet data over TCP.
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() },
  dialog: {},
  shell: {},
  powerSaveBlocker: undefined,
}))

const suite = secp256k1Suite(webCryptoAead)
const lan = localIPv4s().find(a => !a.address.startsWith('169.254'))?.address

function harness (helperBin: string | null = null) {
  const handlers = new Map<string, (event: any, ...args: any[]) => any>()
  const listeners = new Map<string, Array<(payload: any) => void>>()
  const webContents = { isDestroyed: () => false, mainFrame: {}, send: (channel: string, payload: any) => (listeners.get(channel) ?? []).forEach(l => l(payload)) }
  const win = { isDestroyed: () => false, webContents, setContentProtection: () => {} }
  const log = vi.fn()
  const dispose = registerWalletCopyIpc({ ipcMain: { handle: (c: string, h: any) => { handlers.set(c, h) } } as any, getMainWindow: () => win as any, helperBin, log })
  const call = (channel: string, ...args: any[]) => handlers.get(channel)!({ sender: webContents, senderFrame: webContents.mainFrame }, ...args)
  /** the same window, from a frame inside it (an iframe) */
  const callFromFrame = (channel: string, ...args: any[]) => handlers.get(channel)!({ sender: webContents, senderFrame: {} }, ...args)
  const on = (channel: string, l: (p: any) => void) => listeners.set(channel, [...(listeners.get(channel) ?? []), l])
  return { call, callFromFrame, on, dispose, log }
}

function socketPipe (socket: net.Socket): FramePipe {
  const splitter = new FrameSplitter(); const queue: Uint8Array[] = []; const waiters: Array<(f: Uint8Array) => void> = []
  socket.on('data', c => { for (const f of splitter.push(c)) { const w = waiters.shift(); if (w) w(new Uint8Array(f)); else queue.push(new Uint8Array(f)) } })
  return { send: async f => { socket.write(frameOf(Buffer.from(f))) }, next: async () => queue.shift() ?? await new Promise(r => waiters.push(r)), close: () => socket.destroy() }
}

describe('wallet copy over the local network', () => {

  async function copiesOverTheNetwork (helperBin: string | null, host: string) {
    const h = harness(helperBin)
    const { invite, staticKeyPair } = makeInvite(suite, 'pull', 'Test Mac')
    const started = await h.call('walletCopy:start', { instance: invite.instance })
    expect(started.ok).toBe(true)

    // desktop side: what desktopSender does, minus the screens
    const pipes = new Map<number, { push: (f: Uint8Array) => void } & FramePipe>()
    const results: Promise<unknown>[] = []
    let rejected = 0
    h.on('walletCopy:connection', ({ conn }) => {
      const queue: Uint8Array[] = []; const waiters: Array<(f: Uint8Array) => void> = []
      const pipe = { push: (f: Uint8Array) => { const w = waiters.shift(); if (w) w(f); else queue.push(f) }, send: async (f: Uint8Array) => { await h.call('walletCopy:send', { conn, data: f }) }, next: async () => queue.shift() ?? await new Promise<Uint8Array>(r => waiters.push(r)), close: () => {} }
      pipes.set(conn, pipe)
      results.push((async () => {
        try {
          const channel = await acceptAsResponder(suite, pipe, invite, staticKeyPair, { name: 'Test Mac', platform: 'macos' })
          await h.call('walletCopy:accepted', conn)
          return await runSender(channel, {
            approve: async () => true,
            offer: async () => ({ identityKey: '02'.padEnd(66, '1'), chain: 'main', profiles: [{ index: 0, name: 'main', identityKey: '02'.padEnd(66, '1'), settings: { storageIdentityKey: 'd' } }], includes: [] }),
            mnemonic: async () => 'abandon '.repeat(11) + 'about',
            syncChunk: async (_p, args: any) => ({ page: args.page, rows: 'r'.repeat(150_000) }),
            localBundle: async () => ({ ok: true }),
          })
        } catch { rejected++; await h.call('walletCopy:reject', conn) }
      })())
    })
    h.on('walletCopy:frame', ({ conn, data }) => pipes.get(conn)?.push(data))

    // an intruder on the network without this QR
    const intruder = net.connect(started.port, host)
    const wrong = makeInvite(suite, 'pull', 'x').invite
    void connectAsInitiator(suite, socketPipe(intruder), { ...invite, psk: wrong.psk }, { name: 'x', platform: 'x' }).catch(() => {})
    await new Promise(r => setTimeout(r, 400))

    // the real phone
    const phone = net.connect(started.port, host)
    await new Promise(r => phone.once('connect', r))
    const channel = await connectAsInitiator(suite, socketPipe(phone), invite, { name: 'iPhone', platform: 'ios' })
    let phrase = ''
    const pages: any[] = []
    const received = await runReceiver(channel, {
      showCode: () => {}, confirmWallet: async () => true,
      createWallet: async m => { phrase = m },
      syncProfile: async (_p, reader) => { for (let page = 0; page < 2; page++) pages.push(await reader.getSyncChunk({ page })); return { inserts: 2, updates: 0 } },
      applyLocal: async () => {},
    })
    expect(phrase.split(' ')).toHaveLength(12)
    expect(pages.map(p => p.rows.length)).toEqual([150_000, 150_000])
    expect(received.profiles[0].inserts).toBe(2)
    expect(rejected).toBe(1)
    phone.destroy()
    await h.call('walletCopy:stop')
    h.dispose()
    if (helperBin) expect(h.log).not.toHaveBeenCalledWith(expect.stringContaining('using the Node listener'))
  }

  it.skipIf(!lan)('Node listener: a phone with the QR copies the wallet; one without it is dropped', async () => {
    await copiesOverTheNetwork(null, lan!)
  }, 30_000)

  // macOS: the Network.framework helper (scripts/build-copy-helper.sh). On one machine the phone
  // reaches it over loopback, which the helper allows only with BSV_WALLET_COPY_ALLOW_LOOPBACK.
  const helper = path.join(__dirname, '../build/bin/bsv-copy-helper')
  it.skipIf(process.platform !== 'darwin' || (!process.env.CI && !fs.existsSync(helper)))('macOS helper: the same copy through Network.framework', async () => {
    expect(fs.existsSync(helper)).toBe(true)
    process.env.BSV_WALLET_COPY_ALLOW_LOOPBACK = '1'
    try { await copiesOverTheNetwork(helper, '127.0.0.1') } finally { delete process.env.BSV_WALLET_COPY_ALLOW_LOOPBACK }
  }, 30_000)
})

import { addressBytes } from '../electron/walletCopy/listener'

describe('wallet copy: who counts as in the room', () => {
  const ifaces = {
    en0: [
      { address: '192.168.1.6', netmask: '255.255.255.0', family: 'IPv4', mac: '', internal: false, cidr: '192.168.1.6/24' },
      { address: '2a02:a46f:1:0:1c2b:3c4d:5e6f:7a8b', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '', internal: false, cidr: '2a02:a46f:1:0:1c2b:3c4d:5e6f:7a8b/64', scopeid: 0 },
    ],
    utun7: [{ address: '10.2.0.2', netmask: '255.255.255.255', family: 'IPv4', mac: '', internal: false, cidr: '10.2.0.2/32' }],
    lo0: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '', internal: true, cidr: '127.0.0.1/8' }],
  } as any
  it('the same Wi-Fi (IPv4 and global IPv6), link-local and AWDL; not across a router, a VPN or loopback', () => {
    for (const ok of ['192.168.1.42', '::ffff:192.168.1.42', '2a02:a46f:1:0:aaaa:bbbb:cccc:dddd', 'fe80::1%awdl0', '169.254.10.20']) expect([ok, isLocalPeer(ok, ifaces)]).toEqual([ok, true])
    for (const no of ['192.168.2.5', '10.2.0.9', '10.0.0.5', '2a02:a46f:2::1', '8.8.8.8', '127.0.0.1', '::1', 'nonsense']) expect([no, isLocalPeer(no, ifaces)]).toEqual([no, false])
  })
  it('reads addresses', () => {
    expect([...addressBytes('fe80::1')!].slice(0, 2)).toEqual([0xfe, 0x80])
    expect(addressBytes('::')!.length).toBe(16)
    expect(addressBytes('1:2:3')).toBeNull()
    expect(addressBytes('1::2::3')).toBeNull()
  })
})
