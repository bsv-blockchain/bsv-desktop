/**
 * A stand-in phone for testing Copy to phone on one computer (dev only): reads a copy code,
 * finds the desktop through Bonjour (macOS dns-sd), connects, and runs the receiver. Prints what
 * it gets; it never writes a wallet. Runs only with a code:
 *   COPY_CODE='bsv-browser://copy?…' npx vitest run --config vitest.config.electron.ts test/manual/copyPhoneSim.test.ts
 */
import { it } from 'vitest'
import net from 'node:net'
import { appendFileSync } from 'node:fs'
const mark = (m: string) => appendFileSync('/tmp/dmg-build/sim-marks.log', `${new Date().toISOString().slice(11,23)} ${m}\n`)
import { execFileSync, spawn } from 'node:child_process'
import { secp256k1Suite, webCryptoAead } from '../../src/lib/services/walletCopy/suite'
import { connectAsInitiator, FrameReader, frame, isLocalAddress, parseInvite, SERVICE_TYPE, type FramePipe } from '../../src/lib/services/walletCopy/protocol'
import { runReceiver } from '../../src/lib/services/walletCopy/session'

it.skipIf(!process.env.COPY_CODE)('stand-in phone', async () => {
const suite = secp256k1Suite(webCryptoAead)
const parsed = parseInvite(process.env.COPY_CODE ?? '')
if (parsed.kind !== 'live') { console.log('bad code', parsed); throw new Error('stop') }
const invite = parsed.invite

/** run dns-sd for a few seconds and return what it printed */
function dnssd (args: string[], ms = 3000): Promise<string> {
  return new Promise(resolve => {
    const child = spawn('python3', ['-I', '/tmp/dmg-build/ptyrun.py', String(ms / 1000), 'dns-sd', ...args])
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.on('exit', () => resolve(out))
  })
}

mark('start')
const resolved = await dnssd(['-L', invite.instance, SERVICE_TYPE, 'local.'])
const m = /can be reached at (\S+?)\.?:(\d+)/.exec(resolved)
if (!m) { console.log('not found on the network'); throw new Error('stop') }
const [host, port] = [m[1], Number(m[2])]
mark('resolved '+host+':'+port)
const addrs = await dnssd(['-G', 'v4', host])
mark('addrs')
// On one Mac, this machine's own address can't be reached from itself here (see the listener's
// BSV_WALLET_COPY_ALLOW_LOOPBACK note); the desktop was still found through Bonjour above.
const candidates = process.env.COPY_SIM_LOOPBACK === '1' ? ['127.0.0.1'] : [...new Set([...addrs.matchAll(/(\d+\.\d+\.\d+\.\d+)/g)].map(x => x[1]))].filter(isLocalAddress)
console.log('found', host, port, 'candidates', candidates.join(' '))
let socket: net.Socket | null = null
for (const address of candidates) {
  const s = net.connect(port, address)
  const ok = await new Promise<boolean>(resolve => { const t = setTimeout(() => { s.destroy(); resolve(false) }, 3000); s.once('connect', () => { clearTimeout(t); resolve(true) }); s.once('error', () => { clearTimeout(t); resolve(false) }) })
  console.log('connect', address, ok)
  if (ok) { socket = s; break }
}
if (!socket) throw new Error('could not connect')
const reader = new FrameReader(); const queue: Uint8Array[] = []; const waiters: Array<(f: Uint8Array) => void> = []
socket.on('close', () => { mark('socket closed'); for (const w of waiters.splice(0)) (w as any)(Promise.reject(new Error('closed'))) })
socket.on('data', c => { for (const f of reader.push(new Uint8Array(c))) { const w = waiters.shift(); if (w) w(f); else queue.push(f) } })
const pipe: FramePipe = { send: async f => { socket.write(frame(f)) }, next: async () => queue.shift() ?? await new Promise(r => waiters.push(r)), close: () => socket.destroy() }

mark('connected')
const channel = await connectAsInitiator(suite, pipe, invite, { name: 'Test iPhone', platform: 'ios' })
mark('handshake done '+channel.code)
const result = await runReceiver(channel, {
  showCode: code => mark('CODE '+code),
  confirmWallet: async offer => { mark('OFFER '+[offer.identityKey.slice(0, 12), offer.chain, offer.profiles.map(p => `${p.index}:${p.name}`).join(',')].join(' ')); return true },
  createWallet: async mnemonic => { mark('PHRASE words: '+mnemonic.split(' ').length) },
  syncProfile: async (profile, rd) => {
    const settings = await rd.makeAvailable()
    const chunk = await rd.getSyncChunk({ identityKey: profile.identityKey, fromStorageIdentityKey: settings.storageIdentityKey, toStorageIdentityKey: 'phone-sim', maxRoughSize: 1_000_000, maxItems: 1000, offsets: [] })
    mark('CHUNK keys: '+Object.keys(chunk ?? {}).join(','))
    return { inserts: 0, updates: 0 }
  },
  applyLocal: async bundle => mark('LOCAL '+JSON.stringify(bundle).slice(0, 120)),
})
mark('DONE '+JSON.stringify(result))
socket.destroy()

}, 120_000)
