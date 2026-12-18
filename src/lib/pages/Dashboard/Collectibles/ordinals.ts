/**
 * 1Sat Ordinals in locking scripts, without the network: pure, so it can be tested.
 *
 * A 1Sat Ordinal output (as @bsv/wallet-helper's WalletOrdP2PKH builds them, and the advent
 * calendar minter uses) is, in order:
 *
 *   OP_0 OP_IF "ord" OP_1 <content type> OP_0 <content> OP_ENDIF      the inscription envelope
 *   OP_DUP OP_HASH160 <20-byte key hash> OP_EQUALVERIFY OP_CHECKSIG   who can spend it (P2PKH)
 *   OP_RETURN "1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5" "SET" k v k v …    MAP metadata (optional)
 *
 * The envelope may also carry other fields (tag/value pairs) before the OP_0 body tag; tag 1 is
 * the content type. An advent card's content is the text "b://<txid>": its picture lives in output
 * 0 of that transaction, a B:// upload (OP_FALSE OP_RETURN <B prefix> <file> <media type> …).
 *
 * Moving a collectible keeps its script and swaps only the 20-byte key hash (relockOrdinal), so
 * it stays the same inscription with the same metadata. Burning removes the inscription and pays the genesis address.
 */
import { parseTwetch } from './twetch'
import { P2PKH, Hash, LockingScript, OP, PublicKey, Script, Signature, Transaction, TransactionSignature, UnlockingScript, Utils, type WalletInterface, type WalletProtocol } from '@bsv/sdk'

/** MAP's Bitcom prefix */
export const MAP_PREFIX = '1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5'
/** B://'s Bitcom prefix */
export const B_PREFIX = '19HxigV4QyBv3tHpQVcUEQyq1pzZVdoAut'
/** A P2PKH unlocking script: a DER signature with its sighash byte, then a compressed key. */
export const P2PKH_UNLOCK_LENGTH = 108
/** How a collectible sent to a wallet identity is locked: a BRC-42 key derived for them. */
export const TRANSFER_PROTOCOL: WalletProtocol = [2, '1sat ordinal transfer']

const ORD = Utils.toArray('ord', 'utf8')
const PIPE = 0x7c

type Chunk = Script['chunks'][number]

/** The bytes a chunk pushes: its data, or the small number an OP_1…OP_16 / OP_0 stands for. */
function pushed(chunk: Chunk | undefined): number[] | null {
  if (!chunk) return null
  if (chunk.data) return chunk.data
  if (chunk.op === OP.OP_0) return []
  if (chunk.op >= OP.OP_1 && chunk.op <= OP.OP_16) return [chunk.op - OP.OP_1 + 1]
  if (chunk.op === OP.OP_1NEGATE) return [0x81]
  return null
}

const same = (a: number[] | null | undefined, b: number[]) => !!a && a.length === b.length && a.every((byte, i) => byte === b[i])
const utf8 = (bytes: number[]) => { try { return Utils.toUTF8(bytes) } catch { return '' } }

export interface Envelope {
  /** chunk index of the OP_0 that opens it, and of its OP_ENDIF */
  start: number
  end: number
  contentType: string
  content: number[]
}

/** The first "ord" envelope in the chunks, or null. */
export function findEnvelope(chunks: Chunk[]): Envelope | null {
  for (let start = 0; start + 2 < chunks.length; start++) {
    if (chunks[start].op !== OP.OP_0 || chunks[start + 1].op !== OP.OP_IF || !same(chunks[start + 2].data, ORD)) continue
    let contentType = ''
    let content: number[] = []
    let i = start + 3
    let ok = false
    while (i < chunks.length) {
      if (chunks[i].op === OP.OP_ENDIF) { ok = true; break }
      const tag = pushed(chunks[i])
      if (tag === null) break
      if (tag.length === 0) {
        // The body: every push up to OP_ENDIF, joined.
        i++
        while (i < chunks.length && chunks[i].op !== OP.OP_ENDIF) { const data = pushed(chunks[i]); if (data === null) break; content = content.concat(data); i++ }
        ok = chunks[i]?.op === OP.OP_ENDIF
        break
      }
      const value = pushed(chunks[i + 1])
      if (value === null) break
      if (tag.length === 1 && tag[0] === 1 && !contentType) contentType = utf8(value)
      i += 2
    }
    if (ok) return { start, end: i, contentType, content }
  }
  return null
}

/** The index of the 20-byte key hash of the first P2PKH sequence at or after `from`, or -1. */
export function findP2PKH(chunks: Chunk[], from = 0): number {
  for (let i = Math.max(0, from); i + 4 < chunks.length; i++) {
    if (chunks[i].op === OP.OP_DUP && chunks[i + 1].op === OP.OP_HASH160 && chunks[i + 2].data?.length === 20 && chunks[i + 3].op === OP.OP_EQUALVERIFY && chunks[i + 4].op === OP.OP_CHECKSIG) return i + 2
  }
  return -1
}

/** MAP SET key/values after the first OP_RETURN, up to a "|" (the next Bitcom protocol). Empty when there are none. */
export function parseMap(chunks: Chunk[]): Record<string, string> {
  const at = chunks.findIndex(chunk => chunk.op === OP.OP_RETURN)
  if (at < 0) return {}
  // After OP_RETURN, a script may carry its pushes as one blob (Script parses the rest as data).
  let rest = chunks.slice(at + 1)
  if (rest.length === 0 && chunks[at].data) rest = Script.fromBinary(chunks[at].data!).chunks
  const map: Record<string, string> = {}
  for (let i = 0; i < rest.length;) {
    const prefix = pushed(rest[i])
    if (prefix && utf8(prefix) === MAP_PREFIX && utf8(pushed(rest[i + 1]) ?? []) === 'SET') {
      let j = i + 2
      while (j + 1 < rest.length) {
        const key = pushed(rest[j]), value = pushed(rest[j + 1])
        if (!key || !value || (key.length === 1 && key[0] === PIPE)) break
        const name = utf8(key)
        if (name && !(name in map) && name !== '__proto__' && name !== 'constructor' && name !== 'prototype') map[name] = utf8(value)
        j += 2
      }
      return map
    }
    i++
  }
  return map
}

export interface ParsedOrdinal {
  contentType: string
  content: number[]
  map: Record<string, string>
  /** the key hash that can spend it (hex), when it is P2PKH-locked */
  pubKeyHash?: string
}

/** A 1Sat Ordinal locking script's inscription and metadata, or null when it isn't one. */
export function parseOrdinal(script: string | number[]): ParsedOrdinal | null {
  let chunks: Chunk[]
  try { chunks = (typeof script === 'string' ? Script.fromHex(script) : Script.fromBinary(script)).chunks } catch { return null }
  const envelope = findEnvelope(chunks)
  if (!envelope) return null
  // The lock usually follows the envelope; some tools put it first.
  let hashAt = findP2PKH(chunks, envelope.end + 1)
  if (hashAt < 0) { const before = findP2PKH(chunks.slice(0, envelope.start)); if (before >= 0) hashAt = before }
  return {
    contentType: envelope.contentType,
    content: envelope.content,
    map: parseMap(chunks.slice(envelope.end + 1)),
    pubKeyHash: hashAt >= 0 ? Utils.toHex(chunks[hashAt].data!) : undefined,
  }
}

/** The same collectible locked to `pubKeyHash` instead: only the P2PKH key hash changes. */
export function relockOrdinal(script: string, pubKeyHash: number[]): string {
  if (pubKeyHash.length !== 20) throw new Error('A key hash is 20 bytes.')
  const parsed = Script.fromHex(script)
  const envelope = findEnvelope(parsed.chunks)
  if (!envelope) throw new Error('This is not a 1Sat Ordinal.')
  let at = findP2PKH(parsed.chunks, envelope.end + 1)
  if (at < 0) at = findP2PKH(parsed.chunks.slice(0, envelope.start))
  if (at < 0) throw new Error('This collectible is not locked to a single key, so it cannot be moved here.')
  const chunks = parsed.chunks.map((chunk, i) => i === at ? { op: 20, data: [...pubKeyHash] } : chunk)
  return new LockingScript(chunks).toHex()
}

// Block zero cannot receive payments. Use the address of its coinbase public key.
export const GENESIS_ADDRESS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
export function burnScript(): string {
  return new P2PKH().lock(GENESIS_ADDRESS).toHex()
}

/** The txid a "b://<txid>" link names (B:// file transactions), or null. */
export function bLinkTxid(text: string): string | null {
  const match = /^\s*b:\/\/([0-9a-f]{64})\s*$/i.exec(text)
  return match ? match[1].toLowerCase() : null
}

export interface BFile {
  bytes: number[]
  mediaType: string
}

/** A B:// upload in an output script: OP_FALSE OP_RETURN (or plain OP_RETURN) <B prefix> <file> <media type> …, or null. */
export function parseBScript(script: string | number[]): BFile | null {
  let chunks: Chunk[]
  try { chunks = (typeof script === 'string' ? Script.fromHex(script) : Script.fromBinary(script)).chunks } catch { return null }
  let at = chunks.findIndex(chunk => chunk.op === OP.OP_RETURN)
  if (at < 0) return null
  let rest = chunks.slice(at + 1)
  if (rest.length === 0 && chunks[at].data) rest = Script.fromBinary(chunks[at].data!).chunks
  at = rest.findIndex(chunk => utf8(pushed(chunk) ?? []) === B_PREFIX)
  if (at < 0) return null
  const bytes = pushed(rest[at + 1])
  const mediaType = utf8(pushed(rest[at + 2]) ?? [])
  if (!bytes || !bytes.length) return null
  return { bytes, mediaType: mediaType || 'application/octet-stream' }
}

/** The B:// file in a transaction's outputs (output 0 first), or null. */
export function bFileFromTransaction(rawTx: number[] | string): BFile | null {
  const tx = typeof rawTx === 'string' ? Transaction.fromHex(rawTx) : Transaction.fromBinary(rawTx)
  for (const output of tx.outputs) {
    const file = parseBScript(output.lockingScript.toBinary())
    if (file) return file
  }
  return null
}

/** What the wallet signs a collectible with, from its basket entry's instructions. */
export interface UnlockParams {
  protocolID: WalletProtocol
  keyID: string
  counterparty: string
}

/** Parses an output's customInstructions ({ protocolID, keyID, counterparty }); null when they don't say how to sign it. */
export function parseUnlockParams(customInstructions: string | undefined | null): UnlockParams | null {
  if (!customInstructions) return null
  let value: any
  try { value = JSON.parse(customInstructions) } catch { return null }
  if (!value || typeof value !== 'object') return null
  const { protocolID, keyID } = value
  const counterparty = value.counterparty ?? 'self'
  if (!Array.isArray(protocolID) || protocolID.length !== 2 || ![0, 1, 2].includes(protocolID[0]) || typeof protocolID[1] !== 'string' || !protocolID[1]) return null
  if (typeof keyID !== 'string' || !keyID) return null
  if (typeof counterparty !== 'string' || !(counterparty === 'self' || counterparty === 'anyone' || /^(02|03)[0-9a-f]{64}$/i.test(counterparty))) return null
  return { protocolID: [protocolID[0], protocolID[1]] as WalletProtocol, keyID, counterparty }
}

/** The P2PKH key hash (hex) of a public key given as hex. */
export const keyHashOf = (publicKey: string) => Utils.toHex(PublicKey.fromString(publicKey).toHash() as number[])

/**
 * The P2PKH unlocking script for input `inputIndex` of `tx`, signed by the wallet with `params`
 * (SIGHASH_ALL | FORKID over the BIP-143 preimage, as @bsv/wallet-helper's WalletP2PKH does).
 * Throws when the wallet's key for `params` is not the one the output is locked to.
 */
export async function signOrdinalInput(o: {
  wallet: Pick<WalletInterface, 'createSignature' | 'getPublicKey'>
  originator?: string
  tx: Transaction
  inputIndex: number
  lockingScript: string
  sourceSatoshis: number
  contract?: string
  params: UnlockParams
}): Promise<string> {
  const { wallet, originator, tx, inputIndex, params } = o
  const input = tx.inputs[inputIndex]
  if (!input) throw new Error(`The transaction has no input ${inputIndex}.`)
  const sourceTXID = input.sourceTXID ?? input.sourceTransaction?.id('hex')
  if (!sourceTXID) throw new Error('The input does not say which transaction it spends.')
  const keyArgs = { protocolID: params.protocolID, keyID: params.keyID, counterparty: params.counterparty }
  const { publicKey } = await wallet.getPublicKey({ ...keyArgs, forSelf: true }, originator)
  const expected = o.contract ? parseTwetch(o.lockingScript, o.contract)?.pubKeyHash : parseOrdinal(o.lockingScript)?.pubKeyHash
  if (!expected || expected !== keyHashOf(publicKey)) throw new Error("This wallet's key for this collectible doesn't match it, so it can't be moved from here.")
  const scope = TransactionSignature.SIGHASH_ALL | TransactionSignature.SIGHASH_FORKID
  const preimage = TransactionSignature.format({
    sourceTXID,
    sourceOutputIndex: input.sourceOutputIndex,
    sourceSatoshis: o.sourceSatoshis,
    transactionVersion: tx.version,
    otherInputs: tx.inputs.filter((_, i) => i !== inputIndex),
    inputIndex,
    outputs: tx.outputs,
    inputSequence: input.sequence ?? 0xffffffff,
    subscript: LockingScript.fromHex(o.lockingScript),
    lockTime: tx.lockTime,
    scope,
  })
  const { signature } = await wallet.createSignature({ ...keyArgs, hashToDirectlySign: Hash.hash256(preimage) }, originator)
  const raw = Signature.fromDER(signature)
  const sig = new TransactionSignature(raw.r, raw.s, scope).toChecksigFormat()
  const key = PublicKey.fromString(publicKey).encode(true) as number[]
  const chunks = [{ op: sig.length, data: sig }, { op: key.length, data: key }]
  if (o.contract) chunks.push({ op: 32, data: Utils.toArray(o.contract, 'hex') })
  return new UnlockingScript(chunks).toHex()
}
