import { Hash, Transaction, Utils, type WalletInterface } from '@bsv/sdk'
import { PeerPayClient, type IncomingPayment, type PeerPayReceiptJournal } from '@bsv/message-box-client'
import type { WalletStorageManager } from '@bsv/wallet-toolbox-client'
import { isTtnMessageBox, overlayPreset } from '../networkConfig'
import { paymentBytes } from './peerPayNotice'

/** Only a standard PeerPay intent requests a signed v1 credit receipt. */
export const requestsCreditReceipt = (id: string) =>
  /^wallet-payment-v1-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)

export type CreditSession = {
  wallet: WalletInterface
  storage: Pick<WalletStorageManager, 'findOutputs'>
  originator: string
  currentChain: () => string | undefined
}

// Retain only encrypted delivery evidence while the original inbox still needs
// cleanup. The SDK re-verifies the signature and routing fields on every retry.
function deliveryEvidence(session: CreditSession, check: () => void) {
  let slot: string | undefined
  const options = (messageId: string) => ({
    protocolID: [2, 'peerpay delivered receipt'] as [2, string],
    keyID: messageId, counterparty: 'self'
  })
  const journal: PeerPayReceiptJournal = {
    async load(key) {
      check()
      const scope = [key.host, key.messageBox, key.intentId, key.messageId]
      slot = 'messagebox-received-v1:ack:' + Utils.toHex(Hash.sha256(Utils.toArray(JSON.stringify(scope), 'utf8')))
      const saved = localStorage.getItem(slot)
      if (saved == null) return undefined
      const { plaintext } = await session.wallet.decrypt({
        ...options(key.messageId), ciphertext: Utils.toArray(saved, 'base64')
      }, session.originator)
      check()
      return JSON.parse(Utils.toUTF8(plaintext))
    },
    async save(receipt) {
      check()
      if (!slot) throw Error('Missing receipt scope.')
      const { ciphertext } = await session.wallet.encrypt({
        ...options(receipt.messageId), plaintext: Utils.toArray(JSON.stringify(receipt), 'utf8')
      }, session.originator)
      check()
      localStorage.setItem(slot, Utils.toBase64(ciphertext))
    }
  }
  return { journal, clear() { if (slot) localStorage.removeItem(slot) } }
}

const mismatch = 'Could not verify this payment in the current wallet. Refresh Receive.'

/** Use the signed output for both the seen key and the credit lookup. */
export function paymentOutput(payment: IncomingPayment) {
  const { token } = payment
  const tx = Transaction.fromAtomicBEEF(paymentBytes(token.transaction))
  const outputIndex = token.outputIndex ?? payment.outputIndex ?? 0
  if (!Number.isSafeInteger(outputIndex) || outputIndex < 0 ||
      (payment.outputIndex != null && payment.outputIndex !== outputIndex) ||
      !Number.isSafeInteger(token.amount) || token.amount <= 0 ||
      tx.outputs[outputIndex]?.satoshis !== token.amount) throw Error(mismatch)
  return { txid: tx.id('hex'), outputIndex }
}

/** Include spent credits. Only an absent row allows a new import. */
export async function verifyPaymentCredit(
  session: CreditSession, payment: IncomingPayment, output: ReturnType<typeof paymentOutput>,
  chain: string, current: () => boolean
): Promise<boolean> {
  const { txid, outputIndex } = output
  const { derivationPrefix, derivationSuffix } = payment.token.customInstructions
  const check = () => {
    if (!current() || session.currentChain() !== chain) throw Error(mismatch)
  }
  check()
  const rows = await session.storage.findOutputs({
    partial: { txid, vout: outputIndex }, txStatus: ['completed', 'unproven'], noScript: true, paged: { limit: 2 }
  })
  check()
  if (!rows.length) return false
  const [row] = rows
  if (rows.length !== 1 || row.txid !== txid || row.vout !== outputIndex || row.satoshis !== payment.token.amount ||
      row.senderIdentityKey !== payment.sender || row.derivationPrefix !== derivationPrefix ||
      row.derivationSuffix !== derivationSuffix || row.change !== true) throw Error(mismatch)
  return true
}

/** One authenticated relay, no discovery or fallback. The published client
 * binds the payment key, validates a fresh envelope and refuses relay fees. */
export async function acceptRequestedPayment(
  session: CreditSession, payment: IncomingPayment,
  scope: { host: string; chain: string; identity: string },
  current: () => boolean, alreadySeen: boolean
) {
  const { host, chain, identity } = scope
  const { messageId, sender, token } = payment
  const output = paymentOutput(payment)
  const { txid, outputIndex } = output
  const amount = token.amount
  if (!requestsCreditReceipt(messageId) || (chain !== 'main' && chain !== 'test' && chain !== 'ttn') ||
      (chain === 'ttn' && !isTtnMessageBox(host)) || !host.startsWith('https://') || outputIndex !== (token.outputIndex ?? 0)) throw Error(mismatch)
  const check = () => {
    if (!current() || session.currentChain() !== chain) throw Error(mismatch)
  }
  check()
  const receiver = new PeerPayClient({
    walletClient: session.wallet, originator: session.originator, messageBoxHost: host,
    networkPreset: overlayPreset(chain, 'mainnet'),
    currentNetwork: async () => { check(); return chain }
  })
  const evidence = deliveryEvidence(session, check)
  let creditedHere = false
  const result = await receiver.acceptPaymentWithReceipt(messageId, chain, host, async expected => {
    check()
    if (expected.network !== chain || expected.recipient !== identity || expected.sender !== sender ||
        expected.txid !== txid || expected.outputIndex !== outputIndex || expected.amount !== amount) throw Error(mismatch)
    if (await verifyPaymentCredit(session, payment, output, chain, current)) return [expected]
    if (alreadySeen || creditedHere) throw Error(mismatch)
    creditedHere = true
    return []
  }, evidence.journal)
  if (result.acknowledged) {
    try { evidence.clear() } catch { /* already acknowledged */ }
  }
  return creditedHere
}
