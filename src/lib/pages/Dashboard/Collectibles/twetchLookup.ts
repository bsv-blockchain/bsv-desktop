import { Transaction } from '@bsv/sdk'
import getBeefForTxid from '../../../utils/getBeefForTxid'
import { wocFetch } from '../../../utils/RateLimitedFetch'
import { wocApiBase } from '../../../utils/woc'
import { parseTwetch, validContract } from './twetch'

type TokenId = { contract: string; number: number }

async function anchor({ contract, number }: TokenId) {
  if (!validContract(contract) || !Number.isSafeInteger(number) || number < 0) throw new Error('Invalid Twetch token.')
  const response = await fetch(`https://api.twetch.com/v1/tokens/${contract}/${number}/provenance`, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error('Twetch could not verify this token.')
  const data = await response.json()
  const match = /^([a-f0-9]{64}):(\d{1,9})$/.exec(data.currentOutpoint)
  if (!match || data.events?.[0]?.kind !== 'mint' || !validContract(data.events[0].txid)) throw new Error('No Twetch mint record.')
  return { txid: match[1], vout: Number(match[2]) }
}

async function readTx(txid: string) {
  const transaction = (await getBeefForTxid(txid, 'main')).toBinaryAtomic(txid)
  const tx = Transaction.fromAtomicBEEF(transaction)
  if (tx.id('hex') !== txid) throw new Error('Unexpected transaction.')
  return { tx, transaction }
}

// Twetch is the trusted index for the mint and current outpoint. Its index may lag
// external sends. Follow only spends that keep a single byte-identical token,
// apart from the owner key. Never follow a burn or choose between duplicates.
export async function locateTwetch(id: TokenId) {
  let { txid, vout } = await anchor(id)
  let current = await readTx(txid)
  for (let hop = 0; hop < 32; hop++) {
    const output = current.tx.outputs[vout]
    const script = output?.lockingScript.toHex()
    const token = script && parseTwetch(script, id.contract)
    if (!token || token.number !== id.number || !output.satoshis) throw new Error('The output does not match this token.')
    const response = await wocFetch.fetch(`${wocApiBase('main')}/tx/${txid}/${vout}/spent`, { signal: AbortSignal.timeout(30000) })
    if (response.status === 404) return { ...current, token, txid, vout }
    if (!response.ok) throw new Error('Could not check the latest transfer.')
    const next = await response.json()
    if (!validContract(next.txid)) throw new Error('Invalid transfer.')
    current = await readTx(next.txid)
    if (!current.tx.inputs.some(i => i.sourceTXID === txid && i.sourceOutputIndex === vout)) throw new Error('Missing transfer input.')
    const matches = current.tx.outputs.flatMap((o, i) => {
      const candidate = parseTwetch(o.lockingScript.toHex(), id.contract)
      return candidate?.number === id.number ? [i] : []
    })
    if (matches.length !== 1) throw new Error('Token burned or ambiguous transfer.')
    vout = matches[0]
    const moved = current.tx.outputs[vout]
    if (moved.satoshis !== output.satoshis || moved.lockingScript.toHex().slice(92) !== script.slice(92)) throw new Error('Token changed during transfer.')
    txid = next.txid
  }
  throw new Error('Twetch index is too far behind.')
}

// Only cache successful checks. An outpoint commits to its script and value.
// Do not trust metadata or an app-supplied basket tag as proof of provenance.
const verified = new Set<string>()
export function rememberTwetch(contract: string, outpoint: string) {
  const key = `twetch-verified-v1:${contract}:${outpoint}`
  verified.add(key)
  try { localStorage.setItem(key, '1') } catch { /* session only */ }
}

export async function verifyTwetch(id: TokenId, outpoint: string) {
  const key = `twetch-verified-v1:${id.contract}:${outpoint}`
  if (verified.has(key)) return true
  try { if (localStorage.getItem(key) === '1') return true } catch { /* recheck */ }
  const found = await locateTwetch(id)
  if (`${found.txid}.${found.vout}` !== outpoint) return false
  rememberTwetch(id.contract, outpoint)
  return true
}
