/**
 * A stand-in phone that SENDS (Copy from phone, dev only): a throwaway testnet wallet (phrase
 * below) with two profiles, records in a temporary SQLite storage, a note, a blocked app and a
 * bookmark. It reads the desktop's `push` code, finds it through Bonjour, connects and sends.
 * Needs Electron's Node (better-sqlite3):
 *   COPY_CODE='bsv-browser://copy?…d=push…' ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron \
 *     node_modules/vitest/vitest.mjs run --config vitest.config.electron.ts test/manual/copyPhoneSendSim.test.ts
 * Marks go to /tmp/dmg-build/send-marks.log.
 */
import { it } from 'vitest'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { KnexMigrations, StorageKnex } from '@bsv/wallet-toolbox'
import { secp256k1Suite, webCryptoAead } from '../../src/lib/services/walletCopy/suite'
import { connectAsInitiator, FrameReader, frame, parseInvite, SERVICE_TYPE, type FramePipe } from '../../src/lib/services/walletCopy/protocol'
import { runSender } from '../../src/lib/services/walletCopy/session'
import { deriveMnemonicWallet } from '../../src/lib/utils/mnemonicRecovery'
import { seedBaskets, seedOutputs, seedTransactions } from '../helpers/seed-data'

const require = createRequire(import.meta.url)
const mark = (m: string) => fs.appendFileSync('/tmp/dmg-build/send-marks.log', `${new Date().toISOString().slice(11, 23)} ${m}\n`)
/** a throwaway test phrase: never holds money */
const PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'

function dnssd (args: string[], ms = 3000): Promise<string> {
  return new Promise(resolve => {
    const child = spawn('python3', ['-I', '/tmp/dmg-build/ptyrun.py', String(ms / 1000), 'dns-sd', ...args])
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.on('exit', () => resolve(out))
  })
}

async function phoneStorage (identityKey: string, dir: string, n: number) {
  const knex = require('knex')({ client: 'better-sqlite3', connection: { filename: path.join(dir, `phone-${n}.db`) }, useNullAsDefault: true })
  await knex.migrate.latest({ migrationSource: new KnexMigrations('test', `phone ${n}`, '03'.padEnd(66, String(n + 5)), 10000) })
  const storage = new StorageKnex({ knex, chain: 'test', feeModel: { model: 'sat/kb', value: 100 }, commissionSatoshis: 0 })
  const settings = await storage.makeAvailable()
  const { user } = await storage.findOrInsertUser(identityKey)
  const baskets = await seedBaskets(storage, user.userId, ['default', 'tokens'])
  const txs = await seedTransactions(storage, user.userId, 9 + n * 4)
  await seedOutputs(storage, user.userId, 12 + n * 4, baskets, txs)
  return { storage, settings, knex }
}

it.skipIf(!process.env.COPY_CODE)('stand-in phone that sends', async () => {
  const suite = secp256k1Suite(webCryptoAead)
  const parsed = parseInvite(process.env.COPY_CODE ?? '')
  if (parsed.kind !== 'live' || parsed.invite.direction !== 'push') { mark('bad code'); throw new Error('stop') }
  const invite = parsed.invite
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-send-'))
  const profiles = [0, 1].map(index => ({ index, name: index === 0 ? 'Everyday' : 'Savings', identityKey: deriveMnemonicWallet(PHRASE, index).identityKey }))
  const stores = await Promise.all(profiles.map(p => phoneStorage(p.identityKey, dir, p.index)))
  mark('seeded ' + profiles.map(p => p.identityKey.slice(0, 10)).join(' '))

  const resolved = await dnssd(['-L', invite.instance, SERVICE_TYPE, 'local.'])
  const m = /can be reached at (\S+?)\.?:(\d+)/.exec(resolved)
  if (!m) { mark('not found'); throw new Error('stop') }
  const socket = net.connect(Number(m[2]), '127.0.0.1')
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
  const reader = new FrameReader(); const queue: Uint8Array[] = []; const waiters: Array<(f: Uint8Array) => void> = []
  socket.on('data', c => { for (const f of reader.push(new Uint8Array(c))) { const w = waiters.shift(); if (w) w(f); else queue.push(f) } })
  const pipe: FramePipe = { send: async f => { socket.write(frame(f)) }, next: async () => queue.shift() ?? await new Promise(r => waiters.push(r)), close: () => socket.destroy() }
  mark('connected')

  const channel = await connectAsInitiator(suite, pipe, invite, { name: 'Test iPhone', platform: 'ios' })
  mark('CODE ' + channel.code)
  try {
    const result = await runSender(channel, {
      approve: async () => true, // a real phone asks its person first
      offer: async () => ({ identityKey: profiles[0].identityKey, chain: 'test', includes: ['records', 'settings', 'notes', 'apps'], profiles: profiles.map((p, i) => ({ ...p, color: i ? 'teal' : 'amber', settings: stores[i].settings })) }),
      mnemonic: async () => PHRASE,
      syncChunk: async (p, args) => await stores[p.index].storage.getSyncChunk(args as any),
      localBundle: async () => ({
        format: 'bsv-browser-local', v: 1,
        profiles: { 0: { txNotes: { ['tx00000000'.padEnd(64, 'a')]: 'Coffee with Sam' }, blockedApps: [{ origin: 'https://spam.example', blockedAt: Date.now() }], profileColor: 'amber' }, 1: { profileColor: 'teal' } },
        bookmarks: [{ url: 'https://peck.shop/', title: 'Peck Shop' }],
      }),
      onStage: (stage, detail) => mark(`stage ${stage} ${JSON.stringify(detail ?? {})}`),
    })
    mark('DONE ' + JSON.stringify(result))
  } catch (error) {
    mark('ERROR ' + (error as Error).message)
    throw error
  } finally {
    socket.destroy()
    for (const s of stores) await s.knex.destroy()
  }
}, 180_000)
