/**
 * A minimal Bonjour (multicast DNS, RFC 6762 / DNS-SD, RFC 6763) announcer for wallet copy, on
 * Node's own `dgram`: no library, the same on macOS, Windows and Linux.
 *
 * It answers only for one service instance, `<instance>._bsvcopy._tcp.local`, pointing at
 * `<host>.local:<port>` and this computer's private IPv4 addresses, for as long as a copy screen
 * is open. It announces on start and says goodbye (TTL 0) on stop, so phones see it come and go
 * at once. It never answers for anything else and never caches what it hears.
 *
 * The socket shares port 5353 with the system's own responder (mDNSResponder, Windows' DNS
 * client, Avahi), as every mDNS library does: `reuseAddr`, one membership per interface.
 */
import dgram from 'node:dgram'
import os from 'node:os'
import { randomBytes } from 'node:crypto'

const GROUP = '224.0.0.251'
const PORT = 5353
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 } as const
const CLASS_IN = 1
const CACHE_FLUSH = 0x8000
const TTL_HOST = 120
const TTL_SERVICE = 4500
const SERVICES_META = '_services._dns-sd._udp.local'

/** Private IPv4 addresses of this computer's interfaces (the ones a phone in the room can reach). */
export function localIPv4s (): Array<{ address: string, iface: string }> {
  const out: Array<{ address: string, iface: string }> = []
  for (const [iface, entries] of Object.entries(os.networkInterfaces())) {
    for (const e of entries ?? []) {
      if (e.family !== 'IPv4' || e.internal) continue
      const [a, b] = e.address.split('.').map(Number)
      if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) out.push({ address: e.address, iface })
    }
  }
  return out
}

// ---------- DNS wire format ----------

export function encodeName (name: string): Buffer {
  const parts = name.replace(/\.$/, '').split('.')
  const bufs: Buffer[] = []
  for (const label of parts) {
    const bytes = Buffer.from(label, 'utf8')
    if (bytes.length === 0 || bytes.length > 63) throw new Error('bad DNS label')
    bufs.push(Buffer.of(bytes.length), bytes)
  }
  bufs.push(Buffer.of(0))
  return Buffer.concat(bufs)
}

/** Reads a (possibly compressed) name at `offset`; returns it and where the name ended. */
export function decodeName (msg: Buffer, offset: number): { name: string, end: number } {
  const labels: string[] = []
  let at = offset
  let end = -1
  for (let jumps = 0; jumps < 32; jumps++) {
    if (at >= msg.length) throw new Error('name past end')
    const len = msg[at]
    if (len === 0) { if (end < 0) end = at + 1; return { name: labels.join('.'), end } }
    if ((len & 0xc0) === 0xc0) {
      if (at + 1 >= msg.length) throw new Error('bad pointer')
      if (end < 0) end = at + 2
      at = ((len & 0x3f) << 8) | msg[at + 1]
      continue
    }
    if (len > 63 || at + 1 + len > msg.length) throw new Error('bad label')
    labels.push(msg.subarray(at + 1, at + 1 + len).toString('utf8'))
    at += 1 + len
  }
  throw new Error('too many pointers')
}

export interface Question { name: string, type: number, unicast: boolean }

export function parseQuestions (msg: Buffer): { id: number, isQuery: boolean, questions: Question[] } {
  if (msg.length < 12) throw new Error('short')
  const id = msg.readUInt16BE(0)
  const isQuery = (msg.readUInt16BE(2) & 0x8000) === 0
  const qd = msg.readUInt16BE(4)
  const questions: Question[] = []
  let at = 12
  for (let i = 0; i < Math.min(qd, 64); i++) {
    const { name, end } = decodeName(msg, at)
    if (end + 4 > msg.length) throw new Error('short question')
    questions.push({ name: name.toLowerCase(), type: msg.readUInt16BE(end), unicast: (msg.readUInt16BE(end + 2) & 0x8000) !== 0 })
    at = end + 4
  }
  return { id, isQuery, questions }
}

interface DnsRecord { name: string, type: number, ttl: number, flush: boolean, data: Buffer }

/** `legacy`: a reply to a plain DNS resolver (RFC 6762 §6.7): no cache-flush bit, TTL at most 10 s */
function encodeRecord (r: DnsRecord, legacy = false): Buffer {
  const head = Buffer.alloc(10)
  head.writeUInt16BE(r.type, 0)
  head.writeUInt16BE(CLASS_IN | (r.flush && !legacy ? CACHE_FLUSH : 0), 2)
  head.writeUInt32BE(legacy ? Math.min(r.ttl, 10) : r.ttl, 4)
  head.writeUInt16BE(r.data.length, 8)
  return Buffer.concat([encodeName(r.name), head, r.data])
}

/** With `questions` it's a legacy unicast reply: they're echoed and the records are made plain DNS. */
export function encodeResponse (id: number, answers: DnsRecord[], additionals: DnsRecord[], questions: Question[] = []): Buffer {
  const legacy = questions.length > 0
  const head = Buffer.alloc(12)
  head.writeUInt16BE(id, 0)
  head.writeUInt16BE(0x8400, 2) // response, authoritative
  head.writeUInt16BE(questions.length, 4)
  head.writeUInt16BE(answers.length, 6)
  head.writeUInt16BE(additionals.length, 10)
  const qs = questions.map(q => { const t = Buffer.alloc(4); t.writeUInt16BE(q.type, 0); t.writeUInt16BE(CLASS_IN, 2); return Buffer.concat([encodeName(q.name), t]) })
  return Buffer.concat([head, ...qs, ...answers.map(r => encodeRecord(r, legacy)), ...additionals.map(r => encodeRecord(r, legacy))])
}

// ---------- the announcer ----------

export interface Advertisement {
  /** the one-time instance label from the QR */
  instance: string
  /** e.g. '_bsvcopy._tcp' */
  serviceType: string
  port: number
}

export interface Announcer { stop(): Promise<void> }

/** The records for one advertisement, given this computer's addresses (pure, for tests). */
export function recordsFor (ad: Advertisement, host: string, addresses: string[], ttlScale = 1) {
  const service = `${ad.serviceType}.local`
  const instance = `${ad.instance}.${service}`
  const srvData = Buffer.alloc(6)
  srvData.writeUInt16BE(0, 0); srvData.writeUInt16BE(0, 2); srvData.writeUInt16BE(ad.port, 4)
  const txt = Buffer.from('v=1', 'utf8')
  const ptr: DnsRecord = { name: service, type: TYPE.PTR, ttl: TTL_SERVICE * ttlScale, flush: false, data: encodeName(instance) }
  const srv: DnsRecord = { name: instance, type: TYPE.SRV, ttl: TTL_HOST * ttlScale, flush: true, data: Buffer.concat([srvData, encodeName(host)]) }
  const txtRecord: DnsRecord = { name: instance, type: TYPE.TXT, ttl: TTL_SERVICE * ttlScale, flush: true, data: Buffer.concat([Buffer.of(txt.length), txt]) }
  const a: DnsRecord[] = addresses.map(address => ({ name: host, type: TYPE.A, ttl: TTL_HOST * ttlScale, flush: true, data: Buffer.from(address.split('.').map(Number)) }))
  const meta: DnsRecord = { name: SERVICES_META, type: TYPE.PTR, ttl: TTL_SERVICE * ttlScale, flush: false, data: encodeName(service) }
  return { service: service.toLowerCase(), instance: instance.toLowerCase(), host: host.toLowerCase(), ptr, srv, txt: txtRecord, a, meta }
}

/** What to send back for these questions, or null when they aren't about us. */
export function answerFor (questions: Question[], recs: ReturnType<typeof recordsFor>): { answers: DnsRecord[], additionals: DnsRecord[] } | null {
  const answers: DnsRecord[] = []
  const additionals: DnsRecord[] = []
  const add = (list: DnsRecord[], r: DnsRecord) => { if (!list.includes(r)) list.push(r) }
  for (const q of questions) {
    const any = q.type === TYPE.ANY
    if (q.name === recs.service && (any || q.type === TYPE.PTR)) {
      add(answers, recs.ptr); add(additionals, recs.srv); add(additionals, recs.txt); recs.a.forEach(r => add(additionals, r))
    } else if (q.name === SERVICES_META && (any || q.type === TYPE.PTR)) {
      add(answers, recs.meta)
    } else if (q.name === recs.instance) {
      if (any || q.type === TYPE.SRV) { add(answers, recs.srv); recs.a.forEach(r => add(additionals, r)) }
      if (any || q.type === TYPE.TXT) add(answers, recs.txt)
    } else if (q.name === recs.host && (any || q.type === TYPE.A)) {
      recs.a.forEach(r => add(answers, r))
    }
  }
  return answers.length ? { answers, additionals: additionals.filter(r => !answers.includes(r)) } : null
}

/** Start announcing; resolves once the sockets are up. */
export async function announce (ad: Advertisement, log: (message: string) => void = () => {}): Promise<Announcer> {
  const host = `bsvcopy-${randomBytes(4).toString('hex')}.local`
  const ifaces = localIPv4s()
  if (!ifaces.length) throw new Error('no-network')
  const recs = recordsFor(ad, host, ifaces.map(i => i.address))
  const sockets: dgram.Socket[] = []

  for (const { address } of ifaces) {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(PORT, () => {
        socket.off('error', reject)
        try {
          socket.addMembership(GROUP, address)
          socket.setMulticastInterface(address)
          socket.setMulticastTTL(255)
          socket.setMulticastLoopback(true)
        } catch (error) { log(`mdns: ${address}: ${(error as Error).message}`) }
        resolve()
      })
    }).catch(error => { log(`mdns: bind ${address}: ${(error as Error).message}`); socket.close() })
    socket.on('error', error => log(`mdns: ${(error as Error).message}`))
    socket.on('message', (msg, rinfo) => {
      try {
        const parsed = parseQuestions(msg)
        if (!parsed.isQuery) return
        const reply = answerFor(parsed.questions, recs)
        if (!reply) return
        // Legacy unicast (a resolver not on 5353) gets a direct reply with its id and questions.
        if (rinfo.port !== PORT) {
          socket.send(encodeResponse(parsed.id, reply.answers, reply.additionals, parsed.questions), rinfo.port, rinfo.address)
          return
        }
        const packet = encodeResponse(0, reply.answers, reply.additionals)
        if (parsed.questions.some(q => q.unicast)) socket.send(packet, rinfo.port, rinfo.address)
        socket.send(packet, PORT, GROUP)
      } catch { /* not a message we can read: ignore it */ }
    })
    sockets.push(socket)
  }

  const announcement = encodeResponse(0, [recs.ptr, recs.srv, recs.txt, ...recs.a], [])
  const send = (packet: Buffer) => { for (const s of sockets) { try { s.send(packet, PORT, GROUP) } catch { /* closed */ } } }
  send(announcement)
  // RFC 6762 §8.3: announce twice, a second apart
  const again = setTimeout(() => send(announcement), 1000)

  return {
    async stop () {
      clearTimeout(again)
      const goodbye = recordsFor(ad, host, ifaces.map(i => i.address), 0)
      send(encodeResponse(0, [goodbye.ptr, goodbye.srv, goodbye.txt, ...goodbye.a], []))
      await new Promise(resolve => setTimeout(resolve, 50))
      for (const s of sockets) { try { s.close() } catch { /* already */ } }
    },
  }
}
