import { Hash, MerklePath, Transaction, Utils } from '@bsv/sdk'

export const ttn = '000000000499eabba0a88f5b3747231c74b9191c1a4a04b2c2ea817976b7776d'
export const ttnCheckpoint = '0000000091e740059e6b2fa8f44fb2f1c71a05ab16e54ed5d65a139c98c8ec45'
export const ttnScope = 'private-fixed-invoice-session-v1'

export async function assertTtnWallet(wallet, originator) {
  // BRC-100 maps several test chains to testnet. Bind the exact branch too.
  if ((await wallet.getNetwork({}, originator)).network !== 'testnet')
    throw Error('Select a TTN test account.')
  const { header } = await wallet.getHeaderForHeight({ height: 44000 }, originator)
  if (
    !/^[0-9a-f]{160}$/i.test(header) ||
    Utils.toHex(Hash.hash256(Utils.toArray(header, 'hex')).reverse()) !== ttnCheckpoint
  )
    throw Error('The wallet could not verify the TTN branch.')
}

export const mainnet = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f'
const bsvCheckpoint = '000000000000000001d956714215d96ffc00e0afda4cd0a96c96f8d802b1662b'
export const fixed = 'https://brc.dev/epic/v1/fixed-key-invoice'
export const txidPattern = /^[0-9a-f]{64}$/

export async function assertMainWallet(wallet, originator) {
  if ((await wallet.getNetwork({}, originator)).network !== 'mainnet')
    throw Error('Select a BSV mainnet account.')
  const { header } = await wallet.getHeaderForHeight({ height: 556767 }, originator)
  if (
    !/^[0-9a-f]{160}$/i.test(header) ||
    Utils.toHex(Hash.hash256(Utils.toArray(header, 'hex')).reverse()) !== bsvCheckpoint
  )
    throw Error('The wallet could not verify the BSV mainnet branch.')
}

export async function confirmed(services, id, tracker) {
  if (!txidPattern.test(id)) throw Error('Invalid transaction ID.')
  const raw = await services.getRawTx(id)
  if (!raw.rawTx) throw Error('Waiting for transaction data.')
  const tx = Transaction.fromBinary(raw.rawTx)
  const { merklePath } = await services.getMerklePath(id)
  if (tx.id('hex') !== id || !merklePath || !(await merklePath.verify(id, tracker)))
    throw Error('Waiting for verified confirmation.')
  // Toolbox can use a different SDK instance than the installed EPIC package.
  tx.merklePath = MerklePath.fromBinary(merklePath.toBinary())
  return tx
}

// Accept unmined ancestry only for final transactions in this local wallet profile.
// The caller also requires a fresh, positive UTXO observation including mempool spends.
export async function verifyAncestry(tx, tracker) {
  if (tx.merklePath) {
    if (!(await tx.merklePath.verify(tx.id('hex'), tracker)))
      throw Error('The invoice inclusion proof could not be verified.')
    return
  }
  const visited = new Set()
  const spent = new Set()
  const pending = [tx]
  while (pending.length) {
    const current = pending.pop()
    const id = current.id('hex')
    if (visited.has(id) || current.merklePath) continue
    visited.add(id)
    if (visited.size > 4096 || !current.inputs.length || current.lockTime !== 0)
      throw Error('The wallet needs a mined proof for this invoice ancestry.')
    for (const input of current.inputs) {
      const parent = input.sourceTransaction
      if (
        !parent ||
        !parent.outputs[input.sourceOutputIndex] ||
        (input.sourceTXID && input.sourceTXID !== parent.id('hex')) ||
        (current.version >= 2 && (input.sequence ?? 0xffffffff) >>> 31 === 0)
      )
        throw Error('The invoice ancestry is incomplete or requires a mined proof.')
      const point = parent.id('hex') + '.' + input.sourceOutputIndex
      if (spent.has(point)) throw Error('Conflicting inputs in the invoice ancestry.')
      spent.add(point)
      pending.push(parent)
    }
  }
  if (!(await tx.verify(tracker))) throw Error('The invoice ancestry could not be verified.')
}

export async function requireLive(services, tx, vout, label = 'Output') {
  const output = tx.outputs[vout]
  const id = tx.id('hex')
  const result = await services.getUtxoStatus(
    output.lockingScript.toHex(),
    'script',
    id + '.' + vout
  )
  if (result.status !== 'success') throw Error(label + ' status is unavailable. Try again shortly.')
  if (result.isUtxo === false) throw Error(label + ' is no longer listed as spendable.')
  const detail = result.details?.find(
    (d) => d.txid === id && d.index === vout && d.satoshis === output.satoshis
  )
  if (result.isUtxo !== true || !detail) throw Error(label + ' spendability could not be verified.')
  return detail
}

// The private TTN endpoint derives availability from linked blocks and two
// identical mempool reads. Bind that observation to the caller's exact output.
export async function requireTtnOutput(request, tx, vout, label) {
  const txid = tx.id('hex')
  const expected = tx.outputs[vout]
  if (!txidPattern.test(txid) || !Number.isSafeInteger(vout) || vout < 0 || !expected)
    throw Error('Invalid TTN outpoint.')
  const { result } = await request('/outpoint/' + txid + '/' + vout)
  if (
    result?.scope !== ttnScope ||
    result.outpoint !== txid + '.' + vout ||
    result.script !== expected.lockingScript.toHex() ||
    result.satoshis !== expected.satoshis
  )
    throw Error(label + ' spendability could not be verified.')
  if (result.unspent !== true) throw Error(label + ' is no longer listed as spendable.')
}
