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
import { app, type BrowserWindow, type IpcMain, type IpcMainInvokeEvent } from 'electron'
import { spawn } from 'node:child_process'
import { announce, type Announcer } from './mdns.js'

export const SERVICE_TYPE = '_bsvcopy._tcp'
const ACCEPT_WINDOW_MS = 120_000
const HANDSHAKE_MS = 10_000
const MAX_FAILURES = 5
const MAX_FRAME = 65535

export function isLocalPeer (address: string | undefined): boolean {
  if (!address) return false
  const a = address.toLowerCase().replace(/^::ffff:/, '').split('%')[0]
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a)
  if (v4) {
    const [p, q] = [Number(v4[1]), Number(v4[2])]
    return p === 10 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 169 && q === 254)
  }
  return /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a)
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

interface Session {
  server: net.Server
  announcer: Announcer | null
  connections: Map<number, net.Socket>
  accepted: number | null
  failures: number
  window: NodeJS.Timeout
}

export function registerWalletCopyIpc (options: { ipcMain: Pick<IpcMain, 'handle'>, getMainWindow: () => BrowserWindow | null, log?: (message: string) => void }): () => void {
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
    if (!win || event.sender !== win.webContents) throw new Error('Untrusted wallet copy caller')
  }

  /** stop taking new connections (window over, a copy accepted, or too many failures) */
  const stopAccepting = async () => {
    if (!session) return
    clearTimeout(session.window)
    if (session.server.listening) session.server.close()
    const announcer = session.announcer
    session.announcer = null
    await announcer?.stop().catch(() => {})
  }

  const stop = async () => {
    if (!session) return
    const s = session
    await stopAccepting()
    for (const socket of s.connections.values()) socket.destroy()
    session = null
  }

  ipcMain.handle('walletCopy:start', async (event, args: unknown) => {
    trusted(event)
    const instance = (args as { instance?: unknown })?.instance
    if (typeof instance !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(instance)) throw new Error('walletCopy:start needs the instance name')
    await stop()
    const server = net.createServer({ pauseOnConnect: false })
    const connections = new Map<number, net.Socket>()
    const s: Session = { server, announcer: null, connections, accepted: null, failures: 0, window: setTimeout(() => { void stopAccepting(); emit('walletCopy:window-closed', {}) }, ACCEPT_WINDOW_MS) }
    session = s

    server.on('connection', socket => {
      if (session !== s || s.accepted !== null || !(isLocalPeer(socket.remoteAddress) || loopbackForTests(socket.remoteAddress))) {
        log(`walletCopy: refused a connection from ${socket.remoteAddress} (${session !== s ? 'stale' : s.accepted !== null ? 'busy' : 'not local'})`)
        socket.destroy()
        return
      }
      const id = nextId++
      connections.set(id, socket)
      socket.setNoDelay(true)
      const splitter = new FrameSplitter()
      const handshake = setTimeout(() => { if (s.accepted !== id) socket.destroy() }, HANDSHAKE_MS)
      emit('walletCopy:connection', { conn: id })
      socket.on('data', chunk => {
        try {
          for (const body of splitter.push(chunk)) emit('walletCopy:frame', { conn: id, data: new Uint8Array(body) })
        } catch { socket.destroy() } // not our framing (a port scanner, a browser): dropped
      })
      socket.on('close', () => {
        clearTimeout(handshake)
        connections.delete(id)
        emit('walletCopy:closed', { conn: id })
      })
      socket.on('error', error => log(`walletCopy: ${error.message}`))
    })

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '0.0.0.0', () => { server.off('error', reject); resolve() })
    })
    const port = (server.address() as net.AddressInfo).port
    try {
      s.announcer = await advertise(instance, port, log)
    } catch (error) {
      await stop()
      return { ok: false as const, error: (error as Error).message === 'no-network' ? 'no-network' : 'announce' }
    }
    return { ok: true as const, port }
  })

  ipcMain.handle('walletCopy:send', async (event, args: unknown) => {
    trusted(event)
    const { conn, data } = (args ?? {}) as { conn?: unknown, data?: unknown }
    const socket = typeof conn === 'number' ? session?.connections.get(conn) : undefined
    if (!socket || !(data instanceof Uint8Array)) return false
    return await new Promise<boolean>(resolve => socket.write(frameOf(Buffer.from(data)), error => resolve(!error)))
  })

  ipcMain.handle('walletCopy:accepted', async (event, conn: unknown) => {
    trusted(event)
    if (!session || typeof conn !== 'number' || !session.connections.has(conn)) return false
    session.accepted = conn
    // one copy at a time: everything else goes, and nobody new can find us
    for (const [id, socket] of session.connections) if (id !== conn) socket.destroy()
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

  ipcMain.handle('walletCopy:protect', (event, on: unknown) => {
    trusted(event)
    const win = getMainWindow()
    // Screenshots and screen sharing show black while a code is up (macOS, Windows; Linux has no API).
    win?.setContentProtection(on === true)
    return process.platform === 'darwin' || process.platform === 'win32'
  })

  ipcMain.handle('walletCopy:device-name', (event) => {
    trusted(event)
    return deviceName()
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
