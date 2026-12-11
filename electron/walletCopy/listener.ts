/**
 * Wallet copy's listener (docs/copy-to-phone.md §4.2, §5.1): a TCP port on the local network,
 * announced with Bonjour, open only while a copy screen shows a code. Node's own `net` and
 * `dgram`: no library, the same on macOS, Windows and Linux.
 *
 * The main process is a pipe. It never sees plaintext: it frames bytes (4-byte length, then the
 * body) and hands frames to the page, which runs the Noise handshake and tells it whether the
 * connection passed (`accepted`) or failed (`reject`). It enforces only what a pipe can:
 * - private and link-local peers only;
 * - accepting for 120 s at most, one copy at a time, and stopping after 5 failed attempts;
 * - 10 s for a new connection to send its first valid frame;
 * - frames of 1 to 65,535 bytes.
 */
import net from 'node:net'
import os from 'node:os'
import { app, dialog, powerSaveBlocker, shell, type BrowserWindow, type IpcMain, type IpcMainInvokeEvent } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { announce, type Announcer } from './mdns.js'

export const SERVICE_TYPE = '_bsvcopy._tcp'
const ACCEPT_WINDOW_MS = 120_000
const HANDSHAKE_MS = 10_000
const MAX_FAILURES = 5
const MAX_FRAME = 65535

/** An address as bytes (4 for IPv4, 16 for IPv6), or null. Handles ::ffff:a.b.c.d and zone ids. */
export function addressBytes (address: string): Uint8Array | null {
  const a = address.trim().toLowerCase().split('%')[0].replace(/^::ffff:(?=\d+\.)/, '')
  if (net.isIPv4(a)) return Uint8Array.from(a.split('.').map(Number))
  if (!net.isIPv6(a)) return null
  const halves = a.split('::')
  if (halves.length > 2) return null
  const parse = (part: string): number[] | null => {
    if (!part) return []
    const groups = part.split(':').map(g => /^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)
    return groups.some(Number.isNaN) ? null : groups
  }
  const left = parse(halves[0]), right = halves.length === 2 ? parse(halves[1]) : []
  if (!left || !right) return null
  const groups = halves.length === 2 ? [...left, ...new Array(8 - left.length - right.length).fill(0), ...right] : left
  if (groups.length !== 8) return null
  return Uint8Array.from(groups.flatMap(g => [g >> 8, g & 255]))
}

const samePrefix = (x: Uint8Array, y: Uint8Array, bits: number): boolean => {
  if (x.length !== y.length) return false
  for (let i = 0; i < bits; i++) {
    const mask = 0x80 >> (i % 8)
    if ((x[i >> 3] & mask) !== (y[i >> 3] & mask)) return false
  }
  return true
}

/**
 * "In the room": the peer is on the same link as one of this computer's network interfaces (its
 * address falls inside one of our subnets, IPv4 or IPv6), or it's a link-local address (AWDL
 * peers are). Not "any private address": a home network's devices often have global IPv6
 * addresses, and a private address across a router isn't in the room.
 */
export function isLocalPeer (address: string | undefined, interfaces = os.networkInterfaces()): boolean {
  if (!address) return false
  const peer = addressBytes(address)
  if (!peer) return false
  if (peer.length === 4 && peer[0] === 169 && peer[1] === 254) return true
  if (peer.length === 16 && peer[0] === 0xfe && (peer[1] & 0xc0) === 0x80) return true
  for (const entries of Object.values(interfaces)) {
    for (const e of entries ?? []) {
      if (e.internal || !e.cidr) continue
      const mine = addressBytes(e.address)
      const bits = Number(e.cidr.split('/')[1])
      // a /32 or /128 is a point-to-point link (a VPN tunnel), not a shared one
      if (mine && Number.isInteger(bits) && bits > 0 && bits < mine.length * 8 && samePrefix(peer, mine, bits)) return true
    }
  }
  return false
}

/**
 * Testing on one computer: a connection from this machine to its own network address arrives
 * from 127.0.0.1, which is refused. A dev build started with BSV_WALLET_COPY_ALLOW_LOOPBACK=1
 * lets it through; a packaged build never does.
 */
function loopbackForTests (address: string | undefined): boolean {
  return process.env.BSV_WALLET_COPY_ALLOW_LOOPBACK === '1' && !app.isPackaged && /^(::ffff:)?127\.0\.0\.1$/.test(address ?? '')
}

/** Length-prefixed frames out of a byte stream. */
export class FrameSplitter {
  private buffer = Buffer.alloc(0)
  push (chunk: Buffer): Buffer[] {
    this.buffer = Buffer.concat([this.buffer, chunk])
    const out: Buffer[] = []
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32BE(0)
      if (length === 0 || length > MAX_FRAME) throw new Error('frame length out of range')
      if (this.buffer.length < 4 + length) break
      out.push(this.buffer.subarray(4, 4 + length))
      this.buffer = this.buffer.subarray(4 + length)
    }
    return out
  }
}

export const frameOf = (body: Buffer): Buffer => {
  if (body.length === 0 || body.length > MAX_FRAME) throw new Error('frame length out of range')
  const head = Buffer.alloc(4)
  head.writeUInt32BE(body.length, 0)
  return Buffer.concat([head, body])
}

/** One incoming connection, whichever listener it came through. */
interface Conn {
  write(body: Buffer): Promise<boolean>
  destroy(): void
}

interface Session {
  connections: Map<number, Conn>
  accepted: number | null
  failures: number
  window: NodeJS.Timeout
  /** nobody new can find or reach us; open connections carry on */
  stopListening(): Promise<void>
  /** everything ends */
  shutdown(): Promise<void>
}

/** Where the macOS helper is: inside the app when packaged, build/bin in a dev checkout. */
export function helperPath (): string | null {
  if (process.platform !== 'darwin') return null
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'bin', 'bsv-copy-helper')]
    : [path.join(app.getAppPath(), 'build', 'bin', 'bsv-copy-helper')]
  return candidates.find(p => fs.existsSync(p)) ?? null
}

export function registerWalletCopyIpc (options: { ipcMain: Pick<IpcMain, 'handle'>, getMainWindow: () => BrowserWindow | null, log?: (message: string) => void, /** the macOS helper; null for none (tests), default: find it */ helperBin?: string | null }): () => void {
  const { ipcMain, getMainWindow } = options
  const log = options.log ?? (() => {})
  let session: Session | null = null
  let nextId = 1

  const emit = (channel: string, payload: unknown) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
  const trusted = (event: IpcMainInvokeEvent) => {
    const win = getMainWindow()
    // The main window's top frame only, as the other sensitive channels (bridgeControl.ts).
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('Untrusted wallet copy caller')
  }

  /** stop taking new connections (window over, a copy accepted, or too many failures) */
  const stopAccepting = async () => {
    if (!session) return
    clearTimeout(session.window)
    await session.stopListening().catch(() => {})
  }

  /**
   * The computer stays awake while a copy is set up or running (a big wallet takes minutes, and
   * sleep would cut the connection). Released when the session ends. (Absent in plain-Node tests.)
   */
  let awake: number | null = null
  const stayAwake = (on: boolean) => {
    try {
      if (on && awake === null) awake = powerSaveBlocker?.start('prevent-app-suspension') ?? null
      if (!on && awake !== null) { powerSaveBlocker?.stop(awake); awake = null }
    } catch { /* not in Electron */ }
  }

  const stop = async () => {
    if (!session) return
    const s = session
    session = null
    clearTimeout(s.window)
    await s.shutdown().catch(() => {})
    stayAwake(false)
  }

  /** A connection arrived: give it an id, a deadline to prove itself, and tell the page. */
  const admit = (s: Session, conn: Conn): number | null => {
    if (session !== s || s.accepted !== null) { conn.destroy(); return null }
    const id = nextId++
    s.connections.set(id, conn)
    const deadline = setTimeout(() => { if (s.accepted !== id) conn.destroy() }, HANDSHAKE_MS)
    deadlines.set(id, deadline)
    emit('walletCopy:connection', { conn: id })
    return id
  }
  const deadlines = new Map<number, NodeJS.Timeout>()
  const gone = (s: Session, id: number) => {
    clearTimeout(deadlines.get(id)); deadlines.delete(id)
    if (s.connections.delete(id)) emit('walletCopy:closed', { conn: id })
  }

  /** macOS: the Network.framework helper (local network and AWDL). */
  const startHelper = async (s: Session, instance: string, bin: string): Promise<{ ok: true, port: number } | null> => {
    // The helper's loopback allowance is for development only: an installed app never passes it on.
    const env = { ...process.env }
    if (app.isPackaged) delete env.BSV_WALLET_COPY_ALLOW_LOOPBACK
    const child = spawn(bin, [instance], { stdio: ['pipe', 'pipe', 'pipe'], env })
    const ours = new Map<number, number>() // helper id → our id
    const send = (cmd: object) => { try { child.stdin.write(JSON.stringify(cmd) + '\n') } catch { /* gone */ } }
    let buffer = ''
    const ready = new Promise<number | null>(resolve => {
      const timer = setTimeout(() => resolve(null), 4000)
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1)
          let msg: { t?: string, id?: number, d?: string, port?: number, message?: string }
          try { msg = JSON.parse(line) } catch { continue }
          if (msg.t === 'ready') { clearTimeout(timer); resolve(msg.port ?? 0) }
          else if (msg.t === 'error') { log(`walletCopy helper: ${msg.message}`); clearTimeout(timer); resolve(null) }
          else if (msg.t === 'conn' && typeof msg.id === 'number') {
            const helperId = msg.id
            const id = admit(s, {
              write: async body => { send({ t: 'send', id: helperId, d: body.toString('base64') }); return true },
              destroy: () => send({ t: 'close', id: helperId }),
            })
            if (id !== null) ours.set(helperId, id)
          } else if (msg.t === 'frame' && typeof msg.id === 'number' && typeof msg.d === 'string') {
            const id = ours.get(msg.id)
            const body = Buffer.from(msg.d, 'base64')
            if (id !== undefined && body.length > 0 && body.length <= MAX_FRAME) emit('walletCopy:frame', { conn: id, data: new Uint8Array(body) })
          } else if (msg.t === 'closed' && typeof msg.id === 'number') {
            const id = ours.get(msg.id)
            ours.delete(msg.id)
            if (id !== undefined) gone(s, id)
          }
        }
      })
      child.once('error', error => { log(`walletCopy helper: ${error.message}`); clearTimeout(timer); resolve(null) })
      child.once('exit', () => { clearTimeout(timer); resolve(null); for (const id of [...ours.values()]) gone(s, id); ours.clear() })
    })
    child.stderr.on('data', (chunk: Buffer) => log(`walletCopy helper: ${chunk.toString().trim()}`))
    s.stopListening = async () => send({ t: 'stop-listening' })
    s.shutdown = async () => { send({ t: 'stop' }); setTimeout(() => child.kill(), 500) }
    const port = await ready
    if (port === null) { child.kill(); return null }
    return { ok: true, port }
  }

  /** Windows, Linux (and a Mac without the helper): Node's net + Bonjour (mdns.ts, or dns-sd). */
  const startNode = async (s: Session, instance: string) => {
    const server = net.createServer({ pauseOnConnect: false })
    let announcer: Announcer | null = null
    s.stopListening = async () => {
      if (server.listening) server.close()
      const a = announcer; announcer = null
      await a?.stop().catch(() => {})
    }
    s.shutdown = async () => {
      await s.stopListening()
      for (const conn of s.connections.values()) conn.destroy()
    }
    server.on('connection', socket => {
      if (!(isLocalPeer(socket.remoteAddress) || loopbackForTests(socket.remoteAddress))) {
        log(`walletCopy: refused a connection from ${socket.remoteAddress} (not local)`)
        socket.destroy()
        return
      }
      socket.setNoDelay(true)
      const id = admit(s, {
        write: async body => await new Promise<boolean>(resolve => socket.write(frameOf(body), error => resolve(!error))),
        destroy: () => socket.destroy(),
      })
      if (id === null) return
      const splitter = new FrameSplitter()
      socket.on('data', chunk => {
        try {
          for (const body of splitter.push(chunk)) emit('walletCopy:frame', { conn: id, data: new Uint8Array(body) })
        } catch { socket.destroy() } // not our framing (a port scanner, a browser): dropped
      })
      socket.on('close', () => gone(s, id))
      socket.on('error', error => log(`walletCopy: ${error.message}`))
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '0.0.0.0', () => { server.off('error', reject); resolve() })
    })
    const port = (server.address() as net.AddressInfo).port
    try {
      announcer = await advertise(instance, port, log)
    } catch (error) {
      return { ok: false as const, error: (error as Error).message === 'no-network' ? 'no-network' as const : 'announce' as const }
    }
    return { ok: true as const, port }
  }

  ipcMain.handle('walletCopy:start', async (event, args: unknown) => {
    trusted(event)
    const instance = (args as { instance?: unknown })?.instance
    if (typeof instance !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(instance)) throw new Error('walletCopy:start needs the instance name')
    await stop()
    const s: Session = {
      connections: new Map(), accepted: null, failures: 0,
      window: setTimeout(() => { void stopAccepting(); emit('walletCopy:window-closed', {}) }, ACCEPT_WINDOW_MS),
      stopListening: async () => {}, shutdown: async () => {},
    }
    session = s
    stayAwake(true)
    const bin = options.helperBin !== undefined ? options.helperBin : helperPath()
    if (bin) {
      const started = await startHelper(s, instance, bin)
      if (started) return started
      log('walletCopy: the helper did not start; using the Node listener')
    }
    const started = await startNode(s, instance)
    if (!started.ok) await stop()
    return started
  })

  ipcMain.handle('walletCopy:send', async (event, args: unknown) => {
    trusted(event)
    const { conn, data } = (args ?? {}) as { conn?: unknown, data?: unknown }
    const c = typeof conn === 'number' ? session?.connections.get(conn) : undefined
    if (!c || !(data instanceof Uint8Array) || data.length === 0 || data.length > MAX_FRAME) return false
    return await c.write(Buffer.from(data))
  })

  ipcMain.handle('walletCopy:accepted', async (event, conn: unknown) => {
    trusted(event)
    if (!session || typeof conn !== 'number' || !session.connections.has(conn)) return false
    session.accepted = conn
    clearTimeout(deadlines.get(conn)); deadlines.delete(conn)
    // one copy at a time: everything else goes, and nobody new can find us
    for (const [id, c] of session.connections) if (id !== conn) c.destroy()
    await stopAccepting()
    return true
  })

  ipcMain.handle('walletCopy:reject', async (event, conn: unknown) => {
    trusted(event)
    if (!session || typeof conn !== 'number') return
    session.connections.get(conn)?.destroy()
    if (++session.failures >= MAX_FAILURES) { await stopAccepting(); emit('walletCopy:window-closed', { reason: 'failures' }) }
  })

  ipcMain.handle('walletCopy:stop', async (event) => { trusted(event); await stop() })

  ipcMain.handle('walletCopy:protect', (event, _on: unknown) => {
    trusted(event)
    // Whether screenshots and screen sharing can show black while a code is up (macOS, Windows;
    // Linux has no API). The page holds the protection itself, through its one shared count
    // (src/lib/utils/contentProtection.ts), so one screen closing never ends another's.
    return process.platform === 'darwin' || process.platform === 'win32'
  })

  ipcMain.handle('walletCopy:device-name', (event) => {
    trusted(event)
    return deviceName()
  })

  // Copy with a file (docs §5.3): the page seals it; here it's saved where the person chooses,
  // readable by them only. Its key is never here: it's in the QR the page shows afterwards.
  let savedPath = ''
  ipcMain.handle('walletCopy:save-file', async (event, args: unknown) => {
    trusted(event)
    const { name, data } = (args ?? {}) as { name?: unknown, data?: unknown }
    if (!(data instanceof Uint8Array) || data.length === 0) return { ok: false, error: 'invalid' }
    const win = getMainWindow()
    const fileName = (typeof name === 'string' && /^[\w .()-]{1,64}\.bsvcopy$/.test(name) ? name : 'BSV wallet copy.bsvcopy')
    const options = { defaultPath: path.join(app.getPath('downloads'), fileName), filters: [{ name: 'Wallet copy', extensions: ['bsvcopy'] }] }
    // Development builds only: save without the dialog (automated tests can't click it)
    const testDir = !app.isPackaged ? process.env.BSV_WALLET_COPY_SAVE_DIR : undefined
    const chosen = testDir ? { canceled: false, filePath: path.join(testDir, fileName) } : win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (chosen.canceled || !chosen.filePath) return { ok: false, error: 'canceled' }
    try {
      fs.writeFileSync(chosen.filePath, data, { mode: 0o600 })
      savedPath = chosen.filePath
      return { ok: true, fileName: path.basename(chosen.filePath) }
    } catch (error) {
      log(`[walletCopy] save failed: ${(error as Error).message}`)
      return { ok: false, error: 'write' }
    }
  })
  // Show the saved file in Finder / Explorer (to AirDrop it, or drag it to a drive)
  ipcMain.handle('walletCopy:reveal-file', (event) => {
    trusted(event)
    if (savedPath && fs.existsSync(savedPath)) shell.showItemInFolder(savedPath)
    return !!savedPath
  })
  // After the copy: delete the file we saved (it holds the wallet's records, sealed)
  ipcMain.handle('walletCopy:delete-file', (event) => {
    trusted(event)
    if (!savedPath) return false
    try { fs.rmSync(savedPath, { force: true }); savedPath = ''; return true } catch { return false }
  })

  return () => { void stop() }
}

/**
 * Bonjour for this one service, the OS's way:
 * - macOS: the system's own responder owns port 5353 (and doesn't loop its queries back to other
 *   processes), so register through it with Apple's `/usr/bin/dns-sd`, part of every macOS. It
 *   stays registered while the process runs.
 * - Windows, Linux: our own announcer over Node's `dgram` (mdns.ts).
 */
export async function advertise (instance: string, port: number, log: (message: string) => void): Promise<Announcer> {
  if (process.platform !== 'darwin') return await announce({ instance, serviceType: SERVICE_TYPE, port }, log)
  const child = spawn('/usr/bin/dns-sd', ['-R', instance, SERVICE_TYPE, 'local', String(port), 'v=1'], { stdio: ['ignore', 'pipe', 'pipe'] })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => resolve(), 1500) // registered or not, it keeps trying in the background
    child.stdout.on('data', (chunk: Buffer) => { if (/Name now registered|Got a reply/i.test(chunk.toString())) { clearTimeout(timer); resolve() } })
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => { clearTimeout(timer); if (code) reject(new Error(`dns-sd exited ${code}`)) })
  })
  return { stop: async () => { child.kill() } }
}

/** What the phone shows: "Looking for MacBook Pro…" (the computer's name, never the user's). */
export function deviceName (): string {
  const host = os.hostname().replace(/\.local$/i, '').replace(/[-_]+/g, ' ').trim()
  const fallback = process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows PC' : 'Linux computer'
  return (host || fallback).slice(0, 32)
}
