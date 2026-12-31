import { isTtnMessageBox } from '../../../networkConfig'
import { approvePayment, type FinalReview } from './paymentCost'
import { PeerPayClient } from '@bsv/message-box-client'
import { P2PKH, PublicKey, Random, Transaction, Utils, WalletInterface } from '@bsv/sdk'
import { PAYMENT_PROTOCOL } from './broadcast'
import ipaddr from 'ipaddr.js'
import { identityKey, validAmount, parsePaymentTarget, say, validateHost } from './paymentProtocol'
export interface OutgoingPayment {
  txid: string
  recipient: string
  amount: number
  host?: string
  /** Old saved receipts must retry with the same body and message ID. */
  noticeFormat?: 'dual'
  createdAt: number
  /** Legacy flag for handoff. A message service accepting a token does not imply wallet receipt. */
  delivered: boolean
  deliveredVia?: 'messagebox' | 'direct'
  /** Storage accepted sendWith. Retry inbox delivery independently of broadcast. */
  broadcastSubmitted?: boolean
  request?: { requestId: string; messageId: string }
  /** How it was first sent; rows saved before direct payments existed are message box rows. */
  via?: 'messagebox' | 'direct'
  token: { transaction: number[]; amount: number; outputIndex: number; customInstructions: { derivationPrefix: string; derivationSuffix: string } }
}
/** Persist the signed token before any broadcast or delivery, so retry never pays twice. */
export async function prepareMessageBoxPayment(wallet: WalletInterface, recipient: string, amount: number, originator: string, host: string | undefined, persist: (payment: OutgoingPayment) => void, review?: FinalReview): Promise<OutgoingPayment> {
  recipient = identityKey(recipient)
  if (!validAmount(amount)) throw new Error('Enter a positive amount.')
  const derivationPrefix = Utils.toBase64(Random(16)), derivationSuffix = Utils.toBase64(Random(16))
  const { publicKey } = await wallet.getPublicKey({ protocolID: PAYMENT_PROTOCOL, keyID: `${derivationPrefix} ${derivationSuffix}`, counterparty: recipient, forSelf: false }, originator)
  let reference: string | undefined, saved = false
  try {
    const lockingScript = new P2PKH().lock(PublicKey.fromString(publicKey).toAddress()).toHex()
    const result = await wallet.createAction({ description: 'Sent BSV', labels: ['peerpay', 'outbound', recipient], outputs: [{ lockingScript, satoshis: amount, outputDescription: 'BSV payment', customInstructions: JSON.stringify({ derivationPrefix, derivationSuffix, type: 'BRC29' }) }], options: { noSend: true, signAndProcess: false, randomizeOutputs: false } }, originator)
    reference = result.signableTransaction?.reference
    if (review) {
      await approvePayment(result, lockingScript, amount, review)
      if (!review.current()) throw Error('The wallet or recipient changed.')
    }
    const signed = result.tx ? result : reference ? await wallet.signAction({ reference, spends: {}, options: { noSend: true } }, originator) : null
    if (!signed?.tx || !signed?.txid) throw new Error('The wallet did not return a payment transaction.')
    const transaction = Transaction.fromAtomicBEEF(signed.tx)
    if (review && (transaction.outputs[0]?.lockingScript.toHex() !== lockingScript || transaction.id('hex') !== signed.txid)) {
      throw Error('The payment does not match your review.')
    }
    if (transaction.outputs[0]?.satoshis !== amount) throw new Error('The wallet returned an unexpected amount.')
    const payment: OutgoingPayment = { txid: signed.txid, recipient, amount, host, noticeFormat: 'dual', createdAt: Date.now(), delivered: false, token: { transaction: Array.from(signed.tx), amount, outputIndex: 0, customInstructions: { derivationPrefix, derivationSuffix } } }
    persist(payment); saved = true; return payment
  } catch (error) {
    if (reference && !saved) {
      try { const aborted = await wallet.abortAction({ reference }, originator); if (!aborted.aborted) throw new Error('The wallet refused to release the inputs.') } catch (abortError) { throw new Error(`${(error as Error).message} Reserved inputs could not be released: ${(abortError as Error).message}`) }
    }
    throw error
  }
}

type ReceiverLookup = Pick<PeerPayClient, 'queryAdvertisements'>
type Relay = Pick<PeerPayClient, 'sendMessage'>

function unavailable(): Error {
  return new Error(say('pay_inbox_unknown', 'Couldn’t verify a receiving service. Ask for a payment link from their wallet.'))
}

/** This is an external recipient's route, never our local development endpoint. */
function receivingHost(value: string): string {
  const host = validateHost(value)
  const url = new URL(host)
  const name = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '')
  if (host.length > 2048 || url.protocol !== 'https:' ||
      (ipaddr.isValid(name) ? ipaddr.process(name).range() !== 'unicast'
        : !name.includes('.') || /\.(localhost|local|lan|home|internal)$/.test(name))) throw unavailable()
  return host
}

/**
 * Never let sendMessage silently choose the payer's own inbox. The SDK checks
 * advertisement signatures and binds them to the requested recipient. Its
 * directory is mainnet only. A recipient link pins an explicitly reviewed host.
 */
export async function resolvePaymentHost(client: ReceiverLookup, recipient: string, host?: string, chain = 'main'): Promise<string> {
  const key = identityKey(recipient)
  if (host !== undefined) {
    if (chain === 'ttn' && !isTtnMessageBox(host)) throw unavailable()
    return receivingHost(host)
  }
  if (chain !== 'main') throw unavailable()
  const routes = await client.queryAdvertisements(key).catch(() => [])
  const hosts = new Set(routes.map(route => receivingHost(route.host)))
  if (hosts.size !== 1) throw unavailable()
  return [...hosts][0]
}

/** Bind and save the destination before reserving inputs or creating a payment. */
export async function prepareRoutedPayment(
  client: ReceiverLookup, wallet: WalletInterface, recipient: string, amount: number, originator: string,
  host: string | undefined, chain: string, persist: (payment: OutgoingPayment) => void,
  stillCurrent: () => boolean = () => true, review?: FinalReview
): Promise<OutgoingPayment> {
  const route = await resolvePaymentHost(client, recipient, host, chain)
  if (!stillCurrent()) throw unavailable()
  return prepareMessageBoxPayment(wallet, recipient, amount, originator, route, persist, review)
}

export async function deliverMessageBoxPayment(client: Relay, payment: OutgoingPayment): Promise<void> {
  if (!payment.host) throw unavailable()
  const host = receivingHost(payment.host)
  const token = payment.token
  const body = JSON.stringify(payment.noticeFormat === 'dual' ? { ...token, ...token.customInstructions } : token)
  await sendOnce(client, { recipient: payment.recipient, messageBox: 'payment_inbox', body }, host)
}

/** The client generates the same recipient/body message ID on retry. Only
 * this exact authenticated duplicate response counts as a prior relay handoff. */
export async function sendOnce(client: Relay, message: Parameters<Relay['sendMessage']>[0], host: string): Promise<void> {
  try {
    await client.sendMessage(message, host)
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'Message Box send failed with HTTP 400 (ERR_DUPLICATE_MESSAGE).') throw error
  }
}

export const relayed = (row: OutgoingPayment) => row.delivered === true && (row.deliveredVia ?? row.via ?? 'messagebox') === 'messagebox'

export const canShareReceipt = (row: OutgoingPayment) =>
  relayed(row) || (!row.delivered && row.broadcastSubmitted === true)

/** A link can only redirect delivery to the same recipient, on this network, for this amount. */
export function receiptHost(payment: OutgoingPayment, link: string, chain: string): string {
  const target = parsePaymentTarget(link, chain)
  if (target.kind !== 'identity' || !target.host || target.recipient !== payment.recipient ||
      (target.amount !== undefined && target.amount !== payment.amount)) {
    throw new Error(say('pay_inbox_mismatch', 'Use a payment link from the same wallet for this payment.'))
  }
  if (chain === 'ttn' && !isTtnMessageBox(target.host)) throw unavailable()
  return receivingHost(target.host)
}

/**
 * Re-share a saved token only. There is deliberately no signing, broadcast,
 * createAction, or input reservation capability in this interface.
 */
export async function redeliverReceipt(
  client: Relay, payment: OutgoingPayment, link: string, chain: string,
  wallet: Pick<WalletInterface, 'getPublicKey'>, originator = 'wallet',
  stillCurrent: () => boolean = () => true
): Promise<void> {
  const host = receiptHost(payment, link, chain)
  const invalid = () => new Error(say('pay_inbox_invalid', 'Couldn’t verify the saved payment. Keep it and contact support.'))
  const { token } = payment
  if (!canShareReceipt(payment) || !validAmount(payment.amount) || token?.amount !== payment.amount ||
      token.outputIndex !== 0 || !Array.isArray(token.transaction) ||
      !token.transaction.every(b => Number.isInteger(b) && b >= 0 && b <= 255)) throw invalid()
  const { derivationPrefix, derivationSuffix } = token.customInstructions ?? {}
  if (![derivationPrefix, derivationSuffix].every(part => typeof part === 'string' && part.length > 0 && !/\s/.test(part))) throw invalid()
  let tx: Transaction
  try { tx = Transaction.fromAtomicBEEF(token.transaction) } catch { throw invalid() }
  if (tx.id('hex') !== payment.txid || tx.outputs[0]?.satoshis !== payment.amount) throw invalid()
  const { publicKey } = await wallet.getPublicKey({
    protocolID: PAYMENT_PROTOCOL, keyID: `${derivationPrefix} ${derivationSuffix}`,
    counterparty: payment.recipient, forSelf: false
  }, originator)
  const script = new P2PKH().lock(PublicKey.fromString(publicKey).toAddress()).toHex()
  if (tx.outputs[0].lockingScript.toHex() !== script || !stillCurrent()) throw invalid()
  await deliverMessageBoxPayment(client, { ...payment, host })
}
