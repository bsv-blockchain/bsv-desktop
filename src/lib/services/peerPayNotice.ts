import { decodePeerPayBody, type IncomingPayment, type PeerMessage, type PeerPayClient } from '@bsv/message-box-client'
import { BEEF_V1, BEEF_V2, Beef, Transaction, type AtomicBEEF } from '@bsv/sdk'

// The public notice decoder validates the wire fields. SDK settlement
// requires Atomic BEEF. Upgrade only a complete, unambiguous plain envelope.
// A malformed declared Atomic envelope must never fall back to legacy rules.
export function paymentBytes(bytes: AtomicBEEF): AtomicBEEF {
  if (bytes.length < 4) return bytes
  const version = new DataView(Uint8Array.from(bytes.slice(0, 4)).buffer).getUint32(0, true)
  if (version !== BEEF_V1 && version !== BEEF_V2) return bytes
  const graph = Beef.fromBinaryStrict(bytes)
  const subject = graph.txs[graph.txs.length - 1]?.txid
  if (!subject || graph.atomicTxid != null || new Set(graph.txs.map(tx => tx.txid)).size !== graph.txs.length ||
    !graph.isAtomic(subject)) throw new Error('Could not identify the original payment.')
  const atomic = graph.findAtomicTransaction(subject)?.toAtomicBEEF(false)
  if (!atomic || Transaction.fromAtomicBEEF(atomic).id('hex') !== subject) throw new Error('Invalid payment transaction.')
  return atomic
}

// Bind the decrypted notice to its envelope before the shared decoder drops
// extra fields. Keep the desktop limit for base64 transfers before allocating.
export function paymentBody(body: PeerMessage['body'], sender: string) {
  const token = typeof body === 'string' ? JSON.parse(body) : body
  if (token?.sender != null && token.sender !== sender) throw new Error('Invalid payment sender.')
  const encoded = token?.transaction
  if (typeof encoded === 'string') {
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0
    if (encoded.length / 4 * 3 - padding > 4 * 1024 * 1024) throw new Error('Invalid payment data.')
  }
  const payment = decodePeerPayBody(token)
  payment.transaction = paymentBytes(payment.transaction)
  return payment
}

function normalize(message: PeerMessage): PeerMessage {
  try {
    // Keep the SDK's source association with the original message object.
    message.body = paymentBody(message.body, message.sender)
  } catch {
    // A malformed row must never fall through to a nested-only parser.
    message.body = ''
  }
  return message
}

// The indexed lookup is part of SDK acceptance. Compare the fresh message
// before the SDK can internalize a substituted payment with a recycled ID.
export function samePayment(a: IncomingPayment, b: IncomingPayment) {
  const left = a.token, right = b.token
  return a.messageId === b.messageId && a.sender === b.sender && left.amount === right.amount &&
    (left.outputIndex ?? 0) === (right.outputIndex ?? 0) &&
    (a.outputIndex ?? left.outputIndex ?? 0) === (left.outputIndex ?? 0) &&
    (b.outputIndex ?? right.outputIndex ?? 0) === (right.outputIndex ?? 0) &&
    left.customInstructions.derivationPrefix === right.customInstructions.derivationPrefix &&
    left.customInstructions.derivationSuffix === right.customInstructions.derivationSuffix &&
    Transaction.fromAtomicBEEF(paymentBytes(left.transaction)).id('hex') === Transaction.fromAtomicBEEF(paymentBytes(right.transaction)).id('hex')
}

// The SDK attempts cleanup inside acceptPayment, swallowing cleanup errors.
// Verify the wallet credit before cleanup and also when cleanup was skipped.
const creditChecks = new WeakMap<IncomingPayment, () => Promise<void>>()

export async function acceptVerifiedPayment(
  client: PeerPayClient, payment: IncomingPayment, verifyCredit: () => Promise<boolean>
): ReturnType<PeerPayClient['acceptPayment']> {
  if (creditChecks.has(payment)) throw new Error('Already receiving this payment.')
  let proof: Promise<boolean> | undefined
  const confirm = async () => {
    proof ??= verifyCredit()
    if (!await proof) throw new Error('Receiving was not confirmed. Check Activity before trying again.')
  }
  creditChecks.set(payment, confirm)
  try {
    const result = await client.acceptPayment(payment)
    await confirm()
    return result
  } finally {
    creditChecks.delete(payment)
  }
}

// The published client stores canonical source URLs, including when the
// configured relay was entered with trailing slashes.
const relay = (url: string) => new URL(url).href.replace(/\/+$/, '')

export function bindPaymentInbox(client: PeerPayClient, configuredHost: string, inbox = 'payment_inbox') {
  const host = relay(configuredHost)
  const list = client.listMessages.bind(client)
  client.listMessages = async args => {
    if (args.messageBox !== inbox) return list(args)
    const rows = await list({ ...args, host: args.host ?? host, acceptPayments: false })
    return rows.map(normalize)
  }
  const listen = client.listenForLiveMessages.bind(client)
  client.listenForLiveMessages = args => listen(args.messageBox === inbox
    ? { ...args, onMessage: message => args.onMessage(normalize(message)) }
    : args)
  const reviewed = new Map<string, IncomingPayment>()
  const accept = client.acceptPayment.bind(client)
  const find = client.findIncomingPaymentsByMessageId.bind(client)
  client.acceptPayment = async payment => {
    if (reviewed.has(payment.messageId)) throw new Error('Already receiving this payment.')
    reviewed.set(payment.messageId, payment)
    try {
      return await accept(payment)
    } finally {
      reviewed.delete(payment.messageId)
    }
  }
  client.findIncomingPaymentsByMessageId = async (id, source) => {
    if (source && relay(source) !== host) throw new Error('Payment inbox changed.')
    const matches = await find(id, host)
    const previous = reviewed.get(id)
    if (previous && (matches.length !== 1 || !samePayment(previous, matches[0]))) {
      throw new Error('Payment details changed. Refresh Receive.')
    }
    return matches
  }
  const lite = client.listMessagesLite.bind(client)
  client.listMessagesLite = async args => {
    const rows = await lite(args.messageBox === inbox ? { ...args, host: args.host ?? host } : args)
    if (args.messageBox !== inbox) return rows
    // Indexed responses must identify a single original before decoding
    // filters malformed rows out of a contradictory pair.
    if (args.messageId && (rows.length > 1 || rows.some(row => row.messageId !== args.messageId))) {
      throw new Error('Could not verify one original payment.')
    }
    return rows.map(normalize)
  }
  // A legacy acknowledgement without an explicit host otherwise fans out
  // to unrelated inboxes where the same historic message ID can recur.
  const ack = client.acknowledgeMessage.bind(client)
  client.acknowledgeMessage = async args => {
    for (const id of args.messageIds) {
      const original = reviewed.get(id)
      if (!original) continue
      if (args.host && relay(args.host) !== host) throw new Error('Payment inbox changed.')
      // A relay can replace the row under the same ID during wallet import.
      await client.findIncomingPaymentsByMessageId(id, host)
      await creditChecks.get(original)?.()
    }
    return ack({ ...args, host: args.host ?? host })
  }
  return client
}
