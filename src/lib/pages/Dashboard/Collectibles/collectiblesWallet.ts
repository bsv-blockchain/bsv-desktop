/**
 * What the Collectibles page asks the wallet: find every collectible, move one (Send), destroy one
 * (Burn), and take in the ones other wallets sent. Kept free of React so it can be tested with a
 * stand-in wallet.
 *
 * Moving a collectible is one transaction: its output goes in as an input the page signs
 * itself (the wallet doesn't know how; the basket entry's customInstructions say which key), the
 * wallet adds inputs for the fee and takes the change.
 *
 * Sending to a wallet identity locks it to a key derived for them (TRANSFER_PROTOCOL, a random
 * key id, BRC-42) and delivers that key id in their message box ("collectibles_inbox"), so their
 * wallet can find and spend it. Sending to a BSV address locks it to that address (any 1Sat
 * Ordinals wallet sees it there).
 */
import { parseTwetch, relockTwetch, validContract } from './twetch'
import { locateTwetch, rememberTwetch, verifyTwetch } from './twetchLookup'
import { PublicKey, Random, Transaction, Utils, type WalletInterface } from '@bsv/sdk'
import { COLLECTIBLES_INBOX, RECEIVED_BASKET, basketsToScan, dedupe, parseDelivery, toCollectible, twetchCandidate, type Collectible, type CollectibleDelivery, type ListedOutput } from './collectiblesModel'
import { type UnlockParams, P2PKH_UNLOCK_LENGTH, TRANSFER_PROTOCOL, burnScript, keyHashOf, parseOrdinal, relockOrdinal, signOrdinalInput } from './ordinals'

export const SEND_LABEL = 'collectible send'
export const BURN_LABEL = 'collectible burn'
export const RECEIVE_LABEL = 'collectible received'
/** listOutputs' page size */
const PAGE = 1000

type Wallet = Pick<WalletInterface, 'listOutputs' | 'createAction' | 'signAction' | 'abortAction' | 'createSignature' | 'getPublicKey' | 'internalizeAction'>
/** The storage manager's basket lookup (local storage has it; remote storage may not). */
export type BasketFinder = { findOutputBaskets: (args: { partial: Record<string, unknown> }) => Promise<Array<{ name?: string; isDeleted?: boolean }>> } | undefined | null

export interface LoadResult {
  items: Collectible[]
  /** baskets that couldn't be read */
  failed: string[]
}

/** Spendable ordinals and verified Twetch tokens. */
export async function loadCollectibles(wallet: Pick<WalletInterface, 'listOutputs'>, originator: string, storage: BasketFinder, chain = 'main'): Promise<LoadResult> {
  let found: Array<{ name?: string; isDeleted?: boolean }> | null = null
  try { found = storage ? await storage.findOutputBaskets({ partial: {} }) : null } catch { found = null }
  const baskets = basketsToScan(found)
  const items: Collectible[] = []
  const failed: string[] = []
  // A few baskets at a time: enough to be quick, few enough not to crowd the wallet.
  let next = 0
  const worker = async () => {
    while (next < baskets.length) {
      const basket = baskets[next++]
      try { await loadBasket(wallet, originator, basket, chain, items, failed) } catch { failed.push(basket) }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  // A basket that only fails because it doesn't exist (the known-basket fallback) isn't a failure.
  return { items: dedupe(items), failed: found ? failed : [] }
}

async function loadBasket(wallet: Pick<WalletInterface, 'listOutputs'>, originator: string, basket: string, chain: string, items: Collectible[], failed: string[]) {
  for (let offset = 0; ; offset += PAGE) {
    const page = await wallet.listOutputs({ basket, include: 'locking scripts', includeCustomInstructions: true, includeTags: true, limit: PAGE, offset }, originator)
    for (const output of page.outputs as ListedOutput[]) {
      const item = toCollectible(output, basket)
      if (item) { items.push(item); continue }
      const token = chain === 'main' && twetchCandidate(output, basket)
      if (!token) continue
      try {
        if (await verifyTwetch({ contract: token.contract!, number: token.number! }, token.outpoint)) items.push(token)
      } catch { if (!failed.includes(basket)) failed.push(basket) }
    }
    if (page.outputs.length < PAGE || offset + PAGE >= page.totalOutputs) break
  }
}

/**
 * The transaction behind the item, as BEEF, when the wallet can hand it over cheaply (its basket
 * entry's tags narrow the list to it). Otherwise undefined: the wallet then uses its own copy.
 */
async function beefFor(wallet: Pick<WalletInterface, 'listOutputs'>, originator: string, item: Collectible): Promise<number[] | undefined> {
  if (!item.tags.length) return undefined
  try {
    const listed = await wallet.listOutputs({ basket: item.basket, tags: item.tags, tagQueryMode: 'all', include: 'entire transactions', limit: 25 }, originator)
    return listed.BEEF && listed.outputs.some(output => output.outpoint === item.outpoint) ? Array.from(listed.BEEF) : undefined
  } catch { return undefined }
}

export interface MoveResult { txid: string; tx?: number[] }

/** Spends the collectible into `output`: build, sign our input, send. Releases the wallet's coins if it fails before sending. */
export async function moveCollectible(o: {
  wallet: Wallet
  originator: string
  item: Collectible
  output: { lockingScript: string; satoshis: number; outputDescription: string }
  description: string
  labels: string[]
}): Promise<MoveResult> {
  const { wallet, originator, item } = o
  if (!item.unlock) throw new Error("This wallet doesn't know how to move this collectible.")
  const inputBEEF = await beefFor(wallet, originator, item)
  const created = await wallet.createAction({
    description: o.description,
    labels: o.labels,
    ...(inputBEEF ? { inputBEEF } : {}),
    inputs: [{ outpoint: item.outpoint, unlockingScriptLength: P2PKH_UNLOCK_LENGTH + (item.contract ? 33 : 0), inputDescription: 'Collectible' }],
    outputs: [o.output],
    options: { randomizeOutputs: false },
  }, originator)
  const signable = created.signableTransaction
  if (!signable) throw new Error('The wallet did not return a transaction to sign.')
  let spends: Record<number, { unlockingScript: string }>
  try {
    const tx = Transaction.fromAtomicBEEF(signable.tx)
    // The wallet may add its own inputs first: find ours.
    const index = tx.inputs.findIndex(input => (input.sourceTXID ?? input.sourceTransaction?.id('hex')) === item.txid && input.sourceOutputIndex === item.vout)
    if (index < 0) throw new Error('The collectible is missing from the transaction.')
    // Ordinal tracking assigns sats in input order. A funding input first would
    // send the inscribed sat to change instead of the reviewed destination.
    if (!item.contract && index !== 0) throw new Error('The ordinal must be the first input.')
    const first = tx.outputs[0]
    if (first?.satoshis !== o.output.satoshis || first.lockingScript.toHex() !== o.output.lockingScript) throw new Error('The collectible destination changed.')
    const unlockingScript = await signOrdinalInput({ contract: item.contract, wallet, originator, tx, inputIndex: index, lockingScript: item.lockingScript, sourceSatoshis: item.satoshis, params: item.unlock })
    spends = { [index]: { unlockingScript } }
  } catch (error) {
    try { await wallet.abortAction({ reference: signable.reference }, originator) } catch { /* the wallet frees it later */ }
    throw error
  }
  let signed: Awaited<ReturnType<Wallet['signAction']>>
  try {
    signed = await wallet.signAction({ reference: signable.reference, spends }, originator)
  } catch (error) {
    // Not sent: free the wallet's coins for the fee now, not when its monitor gets to it.
    try { await wallet.abortAction({ reference: signable.reference }, originator) } catch { /* already sent or freed */ }
    throw error
  }
  if (!signed.txid) throw new Error('The wallet did not send the transaction.')
  return { txid: signed.txid, tx: signed.tx ? Array.from(signed.tx) : undefined }
}

function relock(item: Collectible, hash: number[]) {
  return item.contract ? relockTwetch(item.lockingScript, item.contract, hash) : relockOrdinal(item.lockingScript, hash)
}

export async function sendToAddress(o: { wallet: Wallet; originator: string; item: Collectible; address: string }): Promise<MoveResult> {
  const { data } = Utils.fromBase58Check(o.address)
  return moveCollectible({
    wallet: o.wallet, originator: o.originator, item: o.item,
    output: { lockingScript: relock(o.item, data as number[]), satoshis: o.item.satoshis, outputDescription: 'Collectible sent' },
    description: `Sent ${o.item.name}`.slice(0, 200),
    labels: [SEND_LABEL],
  })
}

/**
 * What a send to a wallet identity needs to become a delivery, known before anything is sent. The
 * keyID is the only way the recipient can find and spend the collectible, so it is never lost.
 */
export interface DeliveryDraft { contract?: string; keyID: string; lockingScript: string; protocolID: [number, string]; name?: string }

/** The delivery for a sent transaction (AtomicBEEF), or null when the collectible isn't in it. */
export function deliveryFrom(transaction: number[], draft: DeliveryDraft): CollectibleDelivery | null {
  try {
    const tx = Transaction.fromAtomicBEEF(transaction)
    if (draft.contract && !parseTwetch(draft.lockingScript, draft.contract)) return null
    const outputIndex = tx.outputs.findIndex(output => (draft.contract ? (output.satoshis ?? 0) > 0 : output.satoshis === 1) && output.lockingScript.toHex() === draft.lockingScript)
    if (outputIndex < 0) return null
    return { contract: draft.contract, type: 'collectible', version: 1, transaction, outputIndex, protocolID: [draft.protocolID[0], draft.protocolID[1]], keyID: draft.keyID, name: draft.name }
  } catch { return null }
}

/**
 * Sends the collectible to a wallet identity: locked to a key derived for them, with what they need
 * to find it. Once the wallet has sent it this never throws: `delivery` is missing when the
 * transaction couldn't be read back, and `draft` then lets the outbox build it later.
 */
export async function sendToIdentity(o: { wallet: Wallet; originator: string; item: Collectible; recipient: string }): Promise<MoveResult & { delivery?: CollectibleDelivery; draft: DeliveryDraft }> {
  const keyID = Utils.toBase64(Random(16))
  const protocolID: [2, string] = o.item.contract ? [2, 'sigil transfer'] : [2, TRANSFER_PROTOCOL[1]]
  const { publicKey } = await o.wallet.getPublicKey({ protocolID, keyID, counterparty: o.recipient, forSelf: false }, o.originator)
  const lockingScript = relock(o.item, PublicKey.fromString(publicKey).toHash() as number[])
  const draft: DeliveryDraft = { contract: o.item.contract, keyID, lockingScript, protocolID, name: o.item.name }
  const moved = await moveCollectible({
    wallet: o.wallet, originator: o.originator, item: o.item,
    output: { lockingScript, satoshis: o.item.satoshis, outputDescription: 'Collectible sent' },
    description: `Sent ${o.item.name}`.slice(0, 200),
    labels: [SEND_LABEL],
  })
  const delivery = moved.tx ? deliveryFrom(moved.tx, draft) : null
  return { ...moved, draft, ...(delivery ? { delivery } : {}) }
}

/** Destroys the collectible: plain payment of its full value to the genesis address, the wallet pays the fee. */
export function burnCollectible(o: { wallet: Wallet; originator: string; item: Collectible }): Promise<MoveResult> {
  return moveCollectible({
    wallet: o.wallet, originator: o.originator, item: o.item,
    output: { lockingScript: burnScript(), satoshis: o.item.satoshis, outputDescription: 'Collectible burned' },
    description: `Burned ${o.item.name}`.slice(0, 200),
    labels: [BURN_LABEL],
  })
}

const receiveKey: UnlockParams = { protocolID: [2, 'twetch token receive'], keyID: '1', counterparty: 'self' }

export async function twetchAddress(wallet: Pick<Wallet, 'getPublicKey'>, originator: string) {
  const { publicKey } = await wallet.getPublicKey({ ...receiveKey, forSelf: true }, originator)
  return PublicKey.fromString(publicKey).toAddress()
}

export async function importTwetch(wallet: Pick<Wallet, 'getPublicKey' | 'internalizeAction'>, originator: string, id: { contract: string; number: number }) {
  const { transaction, token, txid, vout } = await locateTwetch(id)
  const { publicKey } = await wallet.getPublicKey({ ...receiveKey, forSelf: true }, originator)
  if (token.pubKeyHash !== keyHashOf(publicKey)) return false
  const result = await wallet.internalizeAction({
    tx: transaction, description: 'Received a collectible', labels: [RECEIVE_LABEL],
    outputs: [{ outputIndex: vout, protocol: 'basket insertion', insertionRemittance: {
      basket: RECEIVED_BASKET, customInstructions: JSON.stringify({ ...receiveKey, contract: id.contract }), tags: ['received', 'twetch ' + id.number],
    } }],
  }, originator)
  if (!result.accepted) throw new Error('Wallet declined this token.')
  rememberTwetch(id.contract, txid + '.' + vout)
  return true
}

/** The message box calls this needs (MessageBoxClient / PeerPayClient). */
export interface Inbox {
  sendMessage: (message: { recipient: string; messageBox: string; body: string }) => Promise<unknown>
  listMessages: (args: { messageBox: string }) => Promise<Array<{ messageId: string; sender: string; body: unknown }>>
  acknowledgeMessage: (args: { messageIds: string[] }) => Promise<unknown>
}

export function deliverCollectible(inbox: Pick<Inbox, 'sendMessage'>, recipient: string, delivery: CollectibleDelivery): Promise<unknown> {
  return inbox.sendMessage({ recipient, messageBox: COLLECTIBLES_INBOX, body: JSON.stringify(delivery) })
}

/** Failed intakes of a delivery the wallet otherwise accepts, by message id (kept by the caller). */
export interface IntakeAttempts {
  get: (messageId: string) => { count: number; first: number } | undefined
  set: (messageId: string, value: { count: number; first: number }) => void
  delete: (messageId: string) => void
}
/** A delivery the wallet keeps refusing is cleared after this many tries over at least this long. */
export const MAX_INTAKE_ATTEMPTS = 5
export const MIN_INTAKE_SPAN_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Takes in collectibles other wallets delivered: each is checked (an ordinal or verified Twetch token locked to
 * the key this wallet derives for the sender and key id) and kept in the "collectibles" basket
 * with how to sign it. A delivery that is provably not for this wallet is cleared. One that hit an
 * error on our side stays for next time: it holds the only copy of the key id. One the wallet
 * keeps refusing is cleared after MAX_INTAKE_ATTEMPTS tries over MIN_INTAKE_SPAN_MS (`attempts`).
 */
export async function receiveCollectibles(o: { wallet: Wallet; originator: string; inbox: Pick<Inbox, 'listMessages' | 'acknowledgeMessage'>; chain?: string; attempts?: IntakeAttempts; now?: () => number }): Promise<number> {
  const { wallet, originator, inbox, attempts } = o
  const now = o.now ?? Date.now
  const messages = await inbox.listMessages({ messageBox: COLLECTIBLES_INBOX })
  let received = 0
  const acknowledge = async (messageId: string) => {
    try { await inbox.acknowledgeMessage({ messageIds: [messageId] }); attempts?.delete(messageId) } catch { /* cleared next time */ }
  }
  for (const message of messages) {
    const delivery = parseDelivery(message.body)
    const sender = typeof message.sender === 'string' && /^(02|03)[0-9a-f]{64}$/i.test(message.sender) ? message.sender.toLowerCase() : ''
    // Leave mainnet deliveries in the inbox while on another network.
    if (delivery?.contract && o.chain && o.chain !== 'main') continue
    let token: ReturnType<typeof parseTwetch> = null
    let outpoint = ''
    let pubKeyHash: string | undefined
    if (delivery && sender) {
      try {
        const tx = Transaction.fromAtomicBEEF(delivery.transaction)
        const output = tx.outputs[delivery.outputIndex]
        if (delivery.contract && output?.satoshis) {
          token = parseTwetch(output.lockingScript.toHex(), delivery.contract)
          outpoint = tx.id('hex') + '.' + delivery.outputIndex
          pubKeyHash = token?.pubKeyHash
        } else if (!delivery.contract && output?.satoshis === 1) pubKeyHash = parseOrdinal(output.lockingScript.toHex())?.pubKeyHash
      } catch { pubKeyHash = undefined }
    }
    if (!delivery || !pubKeyHash) { await acknowledge(message.messageId); continue }
    // Whether it is ours: an error here is ours, not the message's, so it stays.
    let ours: boolean
    try {
      const { publicKey } = await wallet.getPublicKey({ protocolID: delivery.protocolID as [0 | 1 | 2, string], keyID: delivery.keyID, counterparty: sender, forSelf: true }, originator)
      ours = keyHashOf(publicKey) === pubKeyHash
    } catch { continue }
    if (!ours) { await acknowledge(message.messageId); continue }
    // An index outage or a transfer still propagating must not discard the key ID.
    if (token) {
      try { if (!await verifyTwetch(token, outpoint)) continue } catch { continue }
    }
    try {
      await wallet.internalizeAction({
        tx: delivery.transaction,
        outputs: [{ outputIndex: delivery.outputIndex, protocol: 'basket insertion', insertionRemittance: { basket: RECEIVED_BASKET, customInstructions: JSON.stringify({ contract: delivery.contract, protocolID: delivery.protocolID, keyID: delivery.keyID, counterparty: sender }), tags: ['received'] } }],
        description: 'Received a collectible',
        labels: [RECEIVE_LABEL],
      }, originator)
      received++
      await acknowledge(message.messageId)
    } catch {
      const at = now()
      const seen = attempts?.get(message.messageId)
      const next = { count: (seen?.count ?? 0) + 1, first: seen?.first ?? at }
      if (next.count >= MAX_INTAKE_ATTEMPTS && at - next.first >= MIN_INTAKE_SPAN_MS) await acknowledge(message.messageId)
      else attempts?.set(message.messageId, next)
    }
  }
  return received
}

/**
 * Deliveries that were sent on chain but not yet into the recipient's message box, kept until they
 * are. `draft` instead of `delivery`: the transaction couldn't be read back after sending, so the
 * outbox fetches it by txid and builds the delivery then.
 */
export interface PendingDelivery { recipient: string; txid: string; createdAt: number; delivery?: CollectibleDelivery; draft?: DeliveryDraft }

function parseDraft(value: unknown): DeliveryDraft | null {
  const v = value as Partial<DeliveryDraft> | null
  if (!v || typeof v.keyID !== 'string' || !v.keyID || typeof v.lockingScript !== 'string' || !/^[0-9a-f]+$/i.test(v.lockingScript)) return null
  if (!Array.isArray(v.protocolID) || v.protocolID.length !== 2 || typeof v.protocolID[0] !== 'number' || typeof v.protocolID[1] !== 'string') return null
  if (v.contract !== undefined && !validContract(v.contract)) return null
  return { contract: v.contract, keyID: v.keyID, lockingScript: v.lockingScript, protocolID: [v.protocolID[0], v.protocolID[1]], name: typeof v.name === 'string' ? v.name.slice(0, 200) : undefined }
}

export const outboxKey = (identity: string, chain: string) => `collectibles-outbox-v1:${identity}:${chain}`

export function readOutbox(storage: Pick<Storage, 'getItem'>, key: string): PendingDelivery[] {
  try {
    const rows = JSON.parse(storage.getItem(key) || '[]')
    return Array.isArray(rows) ? rows.filter(row => row && typeof row.recipient === 'string' && typeof row.txid === 'string' && (parseDelivery(row.delivery) || parseDraft(row.draft))) : []
  } catch { return [] }
}

export function writeOutbox(storage: Pick<Storage, 'setItem' | 'removeItem'>, key: string, rows: PendingDelivery[]): void {
  try { if (rows.length) storage.setItem(key, JSON.stringify(rows)); else storage.removeItem(key) } catch { /* full or unavailable: it stays in memory for this session */ }
}

/**
 * Tries every waiting delivery once; returns the ones still waiting. A draft first needs its
 * transaction: `fetchTransaction` (AtomicBEEF by txid, e.g. from WhatsOnChain) builds the delivery.
 */
export async function retryOutbox(inbox: Pick<Inbox, 'sendMessage'>, rows: PendingDelivery[], fetchTransaction?: (txid: string) => Promise<number[]>): Promise<PendingDelivery[]> {
  const left: PendingDelivery[] = []
  for (const row of rows) {
    let delivery = row.delivery ?? null
    const draft = row.draft ? parseDraft(row.draft) : null
    if (!delivery && draft && fetchTransaction) {
      try { delivery = deliveryFrom(await fetchTransaction(row.txid), draft) } catch { delivery = null }
    }
    if (!delivery) { left.push(row); continue }
    try { await deliverCollectible(inbox, row.recipient, delivery) } catch { left.push({ ...row, delivery, draft: undefined }) }
  }
  return left
}
