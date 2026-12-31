// Bounded verification for new TTN wallet outputs. A miss is never a positive UTXO verdict.
import { activeArchive } from './archive.mjs'
import { Buffer } from 'node:buffer'
import { Hash, LockingScript, Transaction, UnlockingScript, Utils } from '@bsv/sdk'
import { ttn, ttnCheckpoint, ttnScope } from './chain.mjs'
export const woc = 'https://api.woc-ttn.bsvblockchain.tech/v1/bsv/test'
export const arcade = 'https://arcade-v2-ttn-us-1.bsvblockchain.tech'
const tracks = 'https://staging-chaintracks.babbage.systems/v2'
export function check(ok, reason) {
  if (!ok) throw Error(reason)
}
export const id = (x) => {
  check(typeof x === 'string' && /^[a-f0-9]{64}$/.test(x), 'Bad TTN hash')
  return x
}
export const sourceID = (input) => input.sourceTXID ?? input.sourceTransaction?.id('hex')
export async function get(url, init = {}) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
    headers: { Accept: 'application/json' },
    ...init
  })
  if (!r.ok)
    throw Object.assign(new Error(new URL(url).hostname + ' HTTP ' + r.status), {
      status: r.status
    })
  const chunks = []
  let size = 0
  for await (const chunk of r.body) {
    size += chunk.length
    check(size < 12e6, 'TTN response too large')
    chunks.push(chunk)
  }
  const data = Buffer.concat(chunks).toString('utf8')
  return url.endsWith('/hex') ? data.trim() : JSON.parse(data)
}
const le = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n >>> 0)
  return b
}
const rev = (hash) => Buffer.from(id(hash), 'hex').reverse()
export function encodeHeader(h) {
  const bytes = Buffer.concat([
    le(h.version),
    rev(h.previousHash),
    rev(h.merkleRoot),
    le(h.time),
    le(h.bits),
    le(h.nonce)
  ])
  check(Utils.toHex(Hash.hash256([...bytes]).reverse()) === h.hash, 'Header hash mismatch')
  return bytes.toString('hex')
}
export async function header(height) {
  check(Number.isSafeInteger(height) && height >= 0, 'Invalid height')
  const h = (await get(tracks + '/header/height/' + height)).value
  if (height > 44000 && h && !Object.hasOwn(h, 'isActive')) {
    encodeHeader(h)
    return activeArchive(h, height, tracks, async (next, signal) =>
      (await get(tracks + '/header/height/' + next, { signal })).value)
  }
  check(
    h?.height === height &&
      (h.isActive === true || (height <= 44000 && !Object.hasOwn(h, 'isActive'))),
    'No active TTN header'
  )
  if (height === 44000) check(h.hash === ttnCheckpoint, 'Wrong TTN checkpoint')
  encodeHeader(h)
  return h
}
export async function tip() {
  for (let i = 0; i < 6; i++) {
    try {
      return await commonTip()
    } catch (error) {
      if (!error.message.startsWith('TTN chain tips disagree') || i === 5) throw error
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
  }
}
async function commonTip() {
  const [a, b] = await Promise.all([get(tracks + '/tip'), get(woc + '/chain/info')])
  const h = a.value
  encodeHeader(h)
  check(
    h.isActive === true &&
      b.chain === 'teratestnet' &&
      b.blocks === h.height &&
      b.bestblockhash === h.hash,
    'TTN chain tips disagree. Retry after synchronization.'
  )
  check(Math.abs(Date.now() / 1000 - h.time) < 7200, 'Stale TTN tip')
  return h
}
export async function verifyBranch() {
  const [genesis, checkpoint] = await Promise.all([header(0), header(44000)])
  check(genesis.hash === ttn && checkpoint.hash === ttnCheckpoint, 'Wrong TTN branch')
  return tip()
}
export function merkleRoot(ids) {
  check(ids.length > 0 && new Set(ids).size === ids.length, 'Missing or duplicate transactions')
  let row = ids.map(rev)
  while (row.length > 1) {
    const next = []
    for (let i = 0; i < row.length; i += 2) {
      next.push(Buffer.from(Hash.hash256([...row[i], ...(row[i + 1] ?? row[i])])))
    }
    row = next
  }
  return row[0].reverse().toString('hex')
}
export function assertObserved(data, txid) {
  check(
    data?.txid === txid &&
      (data.competingTxs == null ||
        (Array.isArray(data.competingTxs) && !data.competingTxs.length)) &&
      [
        'ACCEPTED_BY_NETWORK',
        'SEEN_ON_NETWORK',
        'SEEN_MULTIPLE_NODES',
        'MINED',
        'IMMUTABLE'
      ].includes(data.txStatus),
    'No unambiguous TTN network observation: ' + String(data?.txStatus).slice(0, 35)
  )
}
export async function status(txid) {
  const data = await get(arcade + '/tx/' + id(txid))
  assertObserved(data, txid)
  return data
}
export function checkedTx(txid, hex) {
  const tx = Transaction.fromHex(hex)
  check(tx.id('hex') === id(txid) && tx.toHex() === hex, 'Invalid transaction bytes')
  return tx
}
// TTN can expose a mempool entry before /hex is populated. Re-serialize
// every field and check the signed transaction ID before using decoded data.
async function readTransaction(txid) {
  try {
    return checkedTx(txid, await get(woc + '/tx/' + txid + '/hex'))
  } catch (error) {
    if (error.status !== 404) throw error
  }
  const data = await get(woc + '/tx/hash/' + txid)
  check(data.txid === txid, 'Wrong TTN transaction')
  const inputs = data.vin.map((input) => ({
    sourceTXID: id(input.txid),
    sourceOutputIndex: input.vout,
    unlockingScript: UnlockingScript.fromHex(input.scriptSig.hex),
    sequence: input.sequence
  }))
  const outputs = data.vout.map((output, index) => {
    const satoshis = Math.round(output.value * 1e8)
    check(
      output.n === index &&
        !output.scriptPubKey.isTruncated &&
        Number.isSafeInteger(satoshis) &&
        satoshis >= 0 &&
        satoshis / 1e8 === output.value,
      'Incomplete TTN output'
    )
    return { satoshis, lockingScript: LockingScript.fromHex(output.scriptPubKey.hex) }
  })
  const tx = new Transaction(data.version, inputs, outputs, data.locktime)
  return checkedTx(txid, tx.toHex())
}
export function spenders(txs) {
  const result = new Map()
  for (const tx of txs) {
    for (const input of tx.inputs) {
      const point = id(sourceID(input)) + '.' + input.sourceOutputIndex
      check(!result.has(point), 'Conflicting TTN input')
      result.set(point, tx.id('hex'))
    }
  }
  return result
}

async function pool() {
  const [ids, info] = await Promise.all([get(woc + '/mempool/raw'), get(woc + '/mempool/info')])
  check(
    Array.isArray(ids) &&
      ids.length === info.size &&
      ids.length <= 128 &&
      new Set(ids).size === ids.length,
    'Incomplete or oversized TTN mempool'
  )
  return ids.map(id).sort()
}

export class TtnWindow {
  constructor(start) {
    this.start = start
    this.raw = new Map()
    this.blocks = new Map()
  }
  async read(txid) {
    if (!this.raw.has(id(txid))) this.raw.set(txid, await readTransaction(txid))
    return this.raw.get(txid)
  }
  async snapshot() {
    const h = await tip()
    check(
      h.height >= this.start.height && h.height - this.start.height <= 24,
      'TTN session window exceeded'
    )
    const before = await pool()
    let hash = h.hash
    const ids = []
    for (let i = h.height; i > this.start.height; i--) {
      if (!this.blocks.has(hash)) {
        const [block, canonical] = await Promise.all([get(woc + '/block/height/' + i), header(i)])
        check(
          block.hash === hash &&
            canonical.hash === hash &&
            block.height === i &&
            Array.isArray(block.tx) &&
            block.tx.length === block.txcount &&
            block.txcount <= 128 &&
            merkleRoot(block.tx) === canonical.merkleRoot &&
            block.previousblockhash === canonical.previousHash,
          'Incomplete TTN block'
        )
        this.blocks.set(hash, block)
      }
      const block = this.blocks.get(hash)
      ids.push(...block.tx.slice(1))
      hash = block.previousblockhash
    }
    check(hash === this.start.hash, 'TTN session checkpoint changed')
    const all = ids.concat(before)
    check(all.length <= 256 && new Set(all).size === all.length, 'Incomplete TTN history')
    const transactions = []
    for (let n = 0; n < all.length; n += 4) {
      transactions.push(...(await Promise.all(all.slice(n, n + 4).map((txid) => this.read(txid)))))
    }
    const [after, last] = await Promise.all([pool(), tip()])
    check(last.hash === h.hash && before.join() === after.join(), 'TTN view changed. Retry.')
    return {
      height: h.height,
      mined: new Set(ids),
      pool: new Set(before),
      spent: spenders(transactions)
    }
  }
  async output(txid, index) {
    check(Number.isSafeInteger(index) && index >= 0, 'Expected exact output')
    const view = await this.snapshot()
    const tx = this.raw.get(id(txid))
    check(
      tx && (view.mined.has(txid) || view.pool.has(txid)),
      'TTN has not indexed this transaction yet.'
    )
    const out = tx.outputs[index]
    check(out, 'No such output')
    if (view.spent.has(txid + '.' + index)) return null
    return { script: out.lockingScript.toHex(), satoshis: out.satoshis }
  }
}

// Only used by the development server. Scan the linked interval containing
// the subject and every subsequent block, plus the current mempool.
export async function recentView(txid) {
  const current = await verifyBranch()
  const data = await get(woc + '/tx/hash/' + id(txid))
  check(data.txid === txid, 'Unexpected TTN transaction')
  let start = current
  if (data.blockhash) {
    check(
      Number.isSafeInteger(data.blockheight) &&
        data.blockheight > 0 &&
        data.blockheight <= current.height &&
        current.height - data.blockheight < 24,
      'Outside the TTN verification window. Use a fresh test profile.'
    )
    start = await header(data.blockheight - 1)
  }
  return new TtnWindow(start)
}

// Explicit opt-in. The renderer cannot select a provider URL, chain or port.
export function ttnOutpoints(port) {
  let busy = false
  return {
    name: 'epic-ttn-output',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const match = /^\/epic-overlay\/outpoint\/([a-f0-9]{64})\/(0|[1-9]\d{0,7})$/.exec(
          req.url ?? ''
        )
        if (!match) return next()
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json')
        const respond = (status, data) => {
          res.statusCode = status
          res.end(JSON.stringify(data))
        }
        const h = req.headers
        if (
          req.method !== 'GET' ||
          h['x-epic-wallet'] !== 'private-ttn' ||
          !['localhost:' + port, '127.0.0.1:' + port].includes(h.host) ||
          (h.origin && h.origin !== 'http://' + h.host) ||
          (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin')
        )
          return respond(403, { error: 'Private local TTN development only.' })
        if (busy) return respond(503, { error: 'TTN verification is busy. Try again shortly.' })
        busy = true
        try {
          const [, txid, vout] = match
          const view = await recentView(txid)
          const detail = await view.output(txid, Number(vout))
          check(detail, 'This TTN output is already spent.')
          respond(200, { scope: ttnScope, outpoint: txid + '.' + vout, unspent: true, ...detail })
        } catch (error) {
          respond(503, {
            error:
              error.message.startsWith('Outside the TTN') ||
              error.message.startsWith('This TTN output')
                ? error.message
                : 'Cannot verify the current TTN output. Retry this invoice.'
          })
        } finally {
          busy = false
        }
      })
    }
  }
}
