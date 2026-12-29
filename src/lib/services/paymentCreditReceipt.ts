import { Hash, Transaction, Utils, type WalletInterface } from '@bsv/sdk'
import { PeerPayClient, type IncomingPayment, type PeerPayReceiptJournal } from '@bsv/message-box-client'
import type { WalletStorageManager } from '@bsv/wallet-toolbox-client'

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

/** One authenticated relay, no discovery or fallback. The published client
 * binds the payment key, validates a fresh envelope and refuses relay fees. */
export async function acceptRequestedPayment(
  session: CreditSession, payment: IncomingPayment,
  scope: { host: string; chain: string; identity: string },
  current: () => boolean, alreadySeen: boolean
) {
  const { host, chain, identity } = scope
  const { messageId, sender, token } = payment
  const { derivationPrefix, derivationSuffix } = token.customInstructions
  const txid = Transaction.fromAtomicBEEF(token.transaction).id('hex')
  const outputIndex = token.outputIndex ?? 0
  const amount = token.amount
  const mismatch = 'Could not verify this payment in the current wallet. Refresh Receive.'
  if (!requestsCreditReceipt(messageId) || (chain !== 'main' && chain !== 'test' && chain !== 'ttn') ||
      !host.startsWith('https://') || (payment.outputIndex != null && payment.outputIndex !== outputIndex)) throw Error(mismatch)
  const check = () => {
    if (!current() || session.currentChain() !== chain) throw Error(mismatch)
  }
  check()
  const receiver = new PeerPayClient({
    walletClient: session.wallet, originator: session.originator, messageBoxHost: host,
    currentNetwork: async () => { check(); return chain }
  })
  const evidence = deliveryEvidence(session, check)
  let creditedHere = false
  const result = await receiver.acceptPaymentWithReceipt(messageId, chain, host, async expected => {
    check()
    if (expected.network !== chain || expected.recipient !== identity || expected.sender !== sender ||
        expected.txid !== txid || expected.outputIndex !== outputIndex || expected.amount !== amount) throw Error(mismatch)
    // Include spent credits. A seen flag, overall balance or relay response
    // alone never proves payment. Do not internalize an ambiguous row again.
    const rows = await session.storage.findOutputs({
      partial: { txid, vout: outputIndex }, txStatus: ['completed', 'unproven'], noScript: true, paged: { limit: 2 }
    })
    check()
    if (rows.length === 0 && !alreadySeen && !creditedHere) {
      creditedHere = true
      return []
    }
    const [row] = rows
    if (rows.length !== 1 || row.txid !== txid || row.vout !== outputIndex || row.satoshis !== amount ||
        row.senderIdentityKey !== sender || row.derivationPrefix !== derivationPrefix ||
        row.derivationSuffix !== derivationSuffix || row.change !== true) throw Error(mismatch)
    return [{ recipient: identity, sender: row.senderIdentityKey, network: chain, txid: row.txid,
      outputIndex: row.vout, amount: row.satoshis }]
  }, evidence.journal)
  if (result.acknowledged) {
    try { evidence.clear() } catch { /* already acknowledged */ }
  }
  return creditedHere
}
