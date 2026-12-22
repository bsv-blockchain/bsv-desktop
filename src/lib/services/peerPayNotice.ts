import type { IncomingPayment, PeerMessage, PeerPayClient } from '@bsv/message-box-client'
import { Transaction, Utils } from '@bsv/sdk'

// Bridge the pinned 2.8 client until both ends understand either PeerPay layout.
// Only normalize the *decrypted* body. The SDK still validates the envelope,
// canonical sender, amount, outpoint and key derivation before settlement.
export function paymentBody(body: PeerMessage['body'], sender: string) {
  const token = typeof body === 'string' ? JSON.parse(body) : body
  if (!token || typeof token !== 'object' || Array.isArray(token) ||
      (token.sender != null && token.sender !== sender)) throw new Error('Invalid payment notice.')
  const nested = Object.prototype.hasOwnProperty.call(token, 'customInstructions')
  const { derivationPrefix, derivationSuffix } = (nested ? token.customInstructions : token) ?? {}
  if (typeof derivationPrefix !== 'string' || !derivationPrefix || typeof derivationSuffix !== 'string' || !derivationSuffix ||
      (nested && ('derivationPrefix' in token || 'derivationSuffix' in token) &&
        (token.derivationPrefix !== derivationPrefix || token.derivationSuffix !== derivationSuffix))) {
    throw new Error('Conflicting or incomplete payment details.')
  }
  let transaction = token.transaction
  if (typeof transaction === 'string') {
    if (!transaction.length || transaction.length > 5592408 || transaction.length % 4) throw new Error('Invalid payment data.')
    const bytes = Utils.toArray(transaction, 'base64')
    if (bytes.length > 4194304 || Utils.toBase64(bytes) !== transaction) throw new Error('Invalid payment data.')
    transaction = bytes
  }
  return { ...token, transaction, customInstructions: { derivationPrefix, derivationSuffix } }
}

function normalize(message: PeerMessage): PeerMessage {
  try {
    return { ...message, body: paymentBody(message.body, message.sender) }
  } catch {
    // A malformed row must never fall through to a nested-only parser.
    return { ...message, body: '' }
  }
}

// The indexed lookup is part of SDK acceptance. Compare the fresh message
// before the SDK can internalize a substituted payment with a recycled ID.
export function samePayment(a: IncomingPayment, b: IncomingPayment) {
  const left = a.token, right = b.token
  return a.messageId === b.messageId && a.sender === b.sender && left.amount === right.amount &&
    (left.outputIndex ?? 0) === (right.outputIndex ?? 0) &&
    left.customInstructions.derivationPrefix === right.customInstructions.derivationPrefix &&
    left.customInstructions.derivationSuffix === right.customInstructions.derivationSuffix &&
    Transaction.fromAtomicBEEF(left.transaction).id('hex') === Transaction.fromAtomicBEEF(right.transaction).id('hex')
}

export function bindPaymentInbox(client: PeerPayClient, host: string, inbox = 'payment_inbox') {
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
    const matches = await find(id, source ?? host)
    const previous = reviewed.get(id)
    if (previous && (matches.length !== 1 || !samePayment(previous, matches[0]))) {
      throw new Error('Payment details changed. Refresh Receive.')
    }
    return matches
  }
  const lite = client.listMessagesLite.bind(client)
  client.listMessagesLite = async args => {
    const rows = await lite(args.messageBox === inbox ? { ...args, host: args.host ?? host } : args)
    return args.messageBox === inbox ? rows.map(normalize) : rows
  }
  // A legacy acknowledgement without an explicit host otherwise fans out
  // to unrelated inboxes where the same historic message ID can recur.
  const ack = client.acknowledgeMessage.bind(client)
  client.acknowledgeMessage = args => ack({ ...args, host: args.host ?? host })
  return client
}
