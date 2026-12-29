import { decodePeerPayBody, type IncomingPayment, type PeerMessage, type PeerPayClient } from '@bsv/message-box-client'
import { Transaction } from '@bsv/sdk'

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
  return decodePeerPayBody(token)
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
