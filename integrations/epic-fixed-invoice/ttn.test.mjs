import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertTtnWallet,
  requireLive,
  requireTtnOutput,
  ttnCheckpoint,
  ttnScope
} from './chain.mjs'

import { header as getHeader } from './ttn-evidence.mjs'

// TTN block 44000, fetched independently of the overlay.
function le(value) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(value)
  return b
}
const header = Buffer.concat([
  le(536870912),
  Buffer.from('00000000671dfd660d887ae81a8bf85971bc511eda0b5e3a40c184680e01e722', 'hex').reverse(),
  Buffer.from('37e21a32b9664950143ef9bbf42f0592e52ddcfe10323ca2c7507c4d01c50010', 'hex').reverse(),
  le(1796494210),
  le(486604799),
  le(84727686)
]).toString('hex')
const wallet = {
  getNetwork: async () => ({ network: 'testnet' }),
  getHeaderForHeight: async ({ height }) => {
    assert.equal(height, 44000)
    return { header }
  }
}

test('TTN requires the exact checkpoint as well as the wallet network', async () => {
  await assertTtnWallet(wallet)
  await assert.rejects(
    assertTtnWallet({
      ...wallet,
      getNetwork: async () => ({ network: 'mainnet' })
    }),
    /TTN test account/
  )
  await assert.rejects(
    assertTtnWallet({
      ...wallet,
      getHeaderForHeight: async () => ({ header: '00'.repeat(80) })
    }),
    /TTN branch/
  )
})

test('a missing spend verdict must never authorize a payment', async () => {
  const tx = {
    id: () => '00'.repeat(32),
    outputs: [{ satoshis: 1, lockingScript: { toHex: () => '51' } }]
  }
  await assert.rejects(
    requireLive(
      {
        getUtxoStatus: async () => ({ status: 'error' })
      },
      tx,
      0
    ),
    /unavailable/
  )
})

test('TTN development verifies the exact script, amount, output and scope', async () => {
  const txid = 'a'.repeat(64)
  const tx = { id: () => txid, outputs: [{ satoshis: 1, lockingScript: { toHex: () => '51' } }] }
  const validate = (overrides) =>
    requireTtnOutput(
      async (path) => {
        assert.equal(path, '/outpoint/' + txid + '/0')
        return {
          result: {
            scope: ttnScope,
            outpoint: txid + '.0',
            script: '51',
            satoshis: 1,
            unspent: true,
            ...overrides
          }
        }
      },
      tx,
      0,
      'Invoice marker'
    )
  await validate({})
  for (const fields of [
    { unspent: false },
    { unspent: undefined },
    { outpoint: txid + '.1' },
    { satoshis: 2 },
    { script: '52' },
    { scope: 'main' }
  ]) {
    await assert.rejects(validate(fields))
  }
})

test('historical TTN headers require the exact checkpoint and never override inactivity', async (t) => {
  const block = {
    height: 44000,
    hash: ttnCheckpoint,
    version: 536870912,
    previousHash: Buffer.from(header.slice(8, 72), 'hex').reverse().toString('hex'),
    merkleRoot: Buffer.from(header.slice(72, 136), 'hex').reverse().toString('hex'),
    time: 1796494210,
    bits: 486604799,
    nonce: 84727686
  }
  let value = block
  t.mock.method(globalThis, 'fetch', async () => Response.json({ value }))
  assert.deepEqual(await getHeader(44000), block)
  value = { ...block, isActive: true }
  assert.deepEqual(await getHeader(44000), value)
  for (const isActive of [false, null, 1, 'true']) {
    value = { ...block, isActive }
    await assert.rejects(getHeader(44000), /No active TTN header/)
  }
  value = { ...block, height: 44001 }
  await assert.rejects(getHeader(44001), /No active TTN header/)
  value = { ...block, hash: '00'.repeat(32) }
  await assert.rejects(getHeader(44000), /Wrong TTN checkpoint/)
  value = { ...block, nonce: block.nonce + 1 }
  await assert.rejects(getHeader(44000), /Header hash mismatch/)
})
