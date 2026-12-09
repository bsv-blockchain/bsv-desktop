/**
 * A stand-in phone for Copy with a file (dev only): reads a file-mode code and a saved
 * `.bsvcopy`, opens the file, checks every profile against the phrase, and replays each
 * profile's records into an empty storage with the toolbox's own sync, as the phone does.
 *   FILE_CODE='bsv-browser://copy?…m=f…' FILE_PATH=… ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron \
 *     node_modules/vitest/vitest.mjs run --config vitest.config.electron.ts test/manual/openCopyFile.test.ts
 */
import { expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { KnexMigrations, StorageKnex, WalletStorageManager } from '@bsv/wallet-toolbox'
import { openCopyFile, replayReader } from '../../src/lib/services/walletCopy/copyFile'
import { parseInvite } from '../../src/lib/services/walletCopy/protocol'
import { webCryptoAead } from '../../src/lib/services/walletCopy/suite'
import { deriveMnemonicWallet } from '../../src/lib/utils/mnemonicRecovery'

const require = createRequire(import.meta.url)

it.skipIf(!process.env.FILE_CODE || !process.env.FILE_PATH)('stand-in phone opens a copy file', async () => {
  const parsed = parseInvite(process.env.FILE_CODE!)
  if (parsed.kind !== 'file') throw new Error('not a file code: ' + JSON.stringify(parsed))
  const { fileKey, mnemonic, profiles } = parsed.invite
  const contents = await openCopyFile(webCryptoAead, fileKey, new Uint8Array(fs.readFileSync(process.env.FILE_PATH!)))
  const chain = contents.offer.chain === 'test' ? 'test' : 'main'
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-file-'))
  const report: string[] = [`chain ${contents.offer.chain}, code profiles ${profiles.join(',')}`]
  for (const p of contents.offer.profiles) {
    expect(deriveMnemonicWallet(mnemonic, p.index).identityKey).toBe(p.identityKey)
    const knex = require('knex')({ client: 'better-sqlite3', connection: { filename: path.join(dir, `p${p.index}.db`) }, useNullAsDefault: true })
    try {
      await knex.migrate.latest({ migrationSource: new KnexMigrations(chain, 'phone', '02'.padEnd(66, String(p.index + 1)), 10000) })
      const storage = new StorageKnex({ knex, chain, feeModel: { model: 'sat/kb', value: 100 }, commissionSatoshis: 0 })
      await storage.makeAvailable()
      const manager = new WalletStorageManager(p.identityKey, storage)
      await manager.makeAvailable()
      const result = await manager.syncFromReader(p.identityKey, replayReader(p.settings, contents.chunks.get(p.index)!))
      const outputs = Number((await knex('outputs').count({ n: '*' }))[0].n)
      const txs = Number((await knex('transactions').count({ n: '*' }))[0].n)
      report.push(`profile ${p.index} "${p.name}": ${contents.chunks.get(p.index)!.length} chunks, ${result.inserts} inserts → ${txs} transactions, ${outputs} outputs`)
      expect(result.inserts).toBeGreaterThan(0)
    } finally { await knex.destroy() }
  }
  report.push('bundle profiles: ' + Object.keys((contents.bundle as any)?.profiles ?? {}).join(','))
  fs.writeFileSync('/tmp/dmg-build/file-open.log', report.join('\n') + '\n')
}, 120_000)
