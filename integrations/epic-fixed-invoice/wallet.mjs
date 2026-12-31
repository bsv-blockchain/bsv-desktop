import { P2PKH, PublicKey, Transaction, Utils } from '@bsv/sdk'
import {
  decodeCode,
  encodeCanonical,
  encodeCode,
  minimalPush,
  outpoint,
  payloadDigest,
  readRegistration
} from '@bsv/epic/core'
import { fixedInvoiceOutputs, fixedInvoicePayout } from '@bsv/epic/advanced'
import { epicLookupQuestion, epicSubject } from '@bsv/epic/overlay'
import {
  EpicWalletClient,
  IndexedDbEpicStore,
  newEpicAttempt,
  signChainPayment,
  publishChainPayment
} from '@bsv/epic/wallet'
import {
  assertMainWallet, assertTtnWallet, fixed, mainnet, requireLive, requireTtnOutput,
  ttn, ttnCheckpoint, ttnScope, verifyAncestry
} from './chain.mjs'

const sender = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const protocolID = [2, '3241645161d8']
const lock = (key) => new P2PKH().lock(PublicKey.fromString(key).toAddress()).toHex()
const plan = { kind: 'fixed-invoice' }
const maxPaymentFees = 10000
const parentId = (i) => i?.sourceTXID ?? i?.sourceTransaction?.id('hex')
async function request(path, options = {}, requestTtn) {
  let response, result
  try {
    response = requestTtn
      ? await requestTtn(path, options.body)
      : await fetch('/epic-overlay' + path, {
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(60000),
          ...options
        })
    result = await response.json()
  } catch (cause) {
    throw Error('The local invoice service is unavailable. Reconnect and retry this invoice.', {
      cause
    })
  }
  if (!response.ok) throw Error(result.error || 'Local overlay unavailable.')
  return { result, response }
}
export async function connect(options) {
  const testing = import.meta.env?.DEV && import.meta.env.VITE_EPIC_TTN === '1'
  const assertNetwork = testing ? assertTtnWallet : assertMainWallet
  await assertNetwork(options.wallet, options.originator)
  const transport = testing
    ? (path, init = {}) =>
        request(path, {
          ...init,
          headers: { ...init.headers, 'X-Epic-Wallet': 'private-ttn' }
        }, options.requestTtn)
    : request
  const { result: network } = await transport('/network')
  if (
    network.genesis !== (testing ? ttn : mainnet) ||
    (testing && (network.chain !== 'ttn' || network.checkpoint !== ttnCheckpoint ||
      network.scope !== ttnScope || network.lookup !== 'ls_epic')) ||
    network.scheme !== 'epic-unsafe' ||
    network.topic !== 'tm_epic'
  )
    throw Error('Wrong local overlay network or scheme.')
  return openAccount(options, {
    request: transport,
    chain: testing ? { genesis: ttn, branch: 'ttn' } : { genesis: mainnet, branch: 'bsv-mainnet' },
    checkTtnOutput: testing ? requireTtnOutput : undefined,
    withAccountLock: (key, operation) => navigator.locks.request(key, operation)
  })
}

export async function openAccount(
  { wallet, originator, expectedIdentity, role, isCurrent, store = localStorage },
  { request, chain, events, checkTtnOutput, withAccountLock = (_key, operation) => operation() }
) {
  if (!wallet?.getServices || !wallet.pendingSignActions)
    throw Error('Unlock a local wallet account to use EPIC.')
  const identity = (await wallet.getPublicKey({ identityKey: true }, originator)).publicKey
  if (!isCurrent() || !expectedIdentity || identity !== expectedIdentity)
    throw Error('The selected wallet changed. Reopen the payment screen.')
  const testing = chain.genesis === ttn && chain.branch === 'ttn'
  const active = async () => {
    if (testing) await assertTtnWallet(wallet, originator)
    if (
      !isCurrent() ||
      (await wallet.getPublicKey({ identityKey: true }, originator)).publicKey !== identity
    )
      throw Error('The selected wallet changed.')
  }
  const ns = ['epic-unsafe', chain.genesis, role, identity].join('/')
  const services = wallet.getServices()
  const tracker = await services.getChainTracker()
  const read = () => JSON.parse(store.getItem(ns) || 'null')
  const save = (value) => store.setItem(ns, JSON.stringify(value))
  async function checkLive(tx, vout, kind = 'marker') {
    const funding = kind === 'funding'
    const label = funding ? 'Wallet funding input' : kind === 'payment' ? 'Invoice payment' : 'Invoice marker'
    // A session observation cannot certify spendability. Keep the independent check.
    if (testing && checkTtnOutput) await checkTtnOutput(request, tx, vout, label)
    else await requireLive(services, tx, vout, label)
    if (testing && funding) return
    const id = tx.id('hex')
    if (testing) {
      const { result } = await request('/observed/' + id)
      if (result.scope !== ttnScope || result.txid !== id ||
          (kind === 'marker' && !result.activeInvoice))
        throw Error('This TTN invoice is unavailable or already used.')
      return
    }
    const { result } = await request('/live/' + id + '/' + vout)
    if (result.outpoint !== id + '.' + vout || result.satoshis !== tx.outputs[vout].satoshis)
      throw Error('Current outpoint evidence does not match the wallet.')
  }
  const verify = async (tx, profile, purpose) => {
    await active()
    if (profile !== fixed) throw Error('Unsupported invoice profile.')
    if (purpose !== 'issue') {
      await verifyAncestry(tx, tracker)
      await checkLive(tx, 0)
    }
  }
  async function submit(tx) {
    const body = Uint8Array.from(tx.toAtomicBEEF())
    const { result, response } = await request('/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Topics': '["tm_epic"]' },
      body
    })
    const ack = result.tm_epic
    const registration = (() => {
      try {
        return readRegistration(tx).payload.p.profile === fixed
      } catch {
        return false
      }
    })()
    if (
      response.headers.get('X-EPIC-Txid') !== tx.id('hex') ||
      !ack ||
      !(registration ? ack.outputsToAdmit : ack.coinsRemoved)?.includes(0)
    )
      throw Error('Missing exact topic acknowledgment.')
  }
  const published = async (tx) => {
    if (testing) {
      // publishChainPayment probes the signed payment before its first submit.
      // Only an explicit empty result for this known invoice permits publication.
      if (role === 'payer') {
        const marker = parentId(tx.inputs[0])
        const { result: spend } = await request('/spender/' + marker)
        if (spend.scope === ttnScope && spend.pending === true && !spend.beef && !spend.submitted)
          return false
        if (!spend.beef || spend.submitted !== tx.id('hex') ||
            epicSubject(spend.beef).toHex() !== tx.toHex())
          throw Error('A different or unresolved payment exists for this invoice.')
      }
      const { result } = await request('/observed/' + tx.id('hex'))
      return result.scope === ttnScope && result.txid === tx.id('hex')
    }
    // Topic admission alone says nothing about mainnet processing.
    const seen = await services.getRawTx(tx.id('hex'))
    if (!seen.rawTx || Transaction.fromBinary(seen.rawTx).toHex() !== tx.toHex()) return false
    await submit(tx)
    return true
  }
  const client = await EpicWalletClient.connect({
    wallet,
    originator,
    chain,
    basket: 'epic unsafe fixed invoices',
    store: events ?? (await IndexedDbEpicStore.open(ns + '/journal')),
    verify,
    async resolve(code) {
      const { digest, scheme } = decodeCode(code)
      if (scheme !== 'epic-unsafe') throw Error('Use an epic-unsafe: code from the local wallet.')
      const { result } = await request('/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(epicLookupQuestion(Utils.toHex(digest)))
      })
      if (
        result.type !== 'output-list' ||
        result.outputs?.length !== 1 ||
        result.outputs[0].outputIndex !== 0
      )
        throw Error('Expected one active fixed-key invoice.')
      return epicSubject(result.outputs[0].beef)
    },
    async publish(tx) {
      await active()
      const id = tx.id('hex')
      await submit(tx)
      const sent = await wallet.createAction(
        {
          description: 'Broadcast reviewed EPIC transaction',
          options: { sendWith: [id], acceptDelayedBroadcast: false }
        },
        originator
      )
      if (
        !sent.sendWithResults?.some((r) => r.txid === id && r.status === 'unproven') &&
        !(await published(tx))
      )
        throw Error(
          'Waiting for the wallet processor to acknowledge this transaction. Retry the same invoice.'
        )
      return { txid: id }
    },
    published
  })
  async function issue(amount) {
    await active()
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 2100000000000000)
      throw Error('Enter a positive integer satoshi amount.')
    let state = read()
    if (state && !state.credit && !state.provisionalCredit && state.amount !== amount)
      throw Error('Finish the current invoice first.')
    if (!state || state.credit || state.provisionalCredit) {
      state = { amount, attempt: newEpicAttempt() }
      save(state)
    }
    if (!state.code) {
      const anchorEvents = await client.journal.page('anchor:' + state.attempt, 0, 2)
      if (anchorEvents.length === 1 && anchorEvents[0].kind === 'signing') {
        // Before rotating an unsigned anchor attempt, reconcile the wallet that funded it.
        const actions = await client.actions(state.attempt, 0, 2)
        if (actions.totalActions !== 0 || actions.actions.length !== 0)
          throw Error(
            'The wallet has an action for this invoice. Check Activity before issuing again.'
          )
        await active()
        state.attempt = newEpicAttempt()
        save(state)
      }
    }
    if (!state.code || !(await client.issuanceHistory(state.code))[1]) {
      const anchor = await client.createAnchor(state.attempt).catch((error) => {
        if (
          error?.code === 'WERR_INSUFFICIENT_FUNDS' ||
          /insufficient funds in the available inputs/i.test(error?.message ?? '')
        ) {
          throw Error(
            'Add spendable BSV to this wallet for issuance fees, then choose Resume invoice. The payer covers the invoice amount.',
            { cause: error }
          )
        }
        throw error
      })
      const c = outpoint(anchor.tx.id('hex'), anchor.vout)
      state.remittance = {
        derivationPrefix: Utils.toBase64(Utils.toArray(anchor.tx.id('hex'), 'hex')),
        derivationSuffix: Utils.toBase64(Array.from(c.slice(32))),
        senderIdentityKey: sender
      }
      const { publicKey } = await wallet.getPublicKey(
        {
          protocolID,
          keyID: state.remittance.derivationPrefix + ' ' + state.remittance.derivationSuffix,
          counterparty: sender,
          forSelf: true
        },
        originator
      )
      const payload = {
        c,
        p: {
          profile: fixed,
          key: Uint8Array.from(Utils.toArray(publicKey, 'hex')),
          amount: String(amount)
        }
      }
      state.recipient = publicKey
      const bytes = encodeCanonical(payload)
      state.code = encodeCode(payloadDigest(bytes), 'epic-unsafe')
      save(state)
      const suffix = fixedInvoiceOutputs(bytes)[0]
        .lockingScript.toUint8Array()
        .slice(minimalPush(bytes).length + 1)
      await client.issue(
        { scheme: 'epic-unsafe', inputs: [anchor], payload, suffix },
        state.attempt
      )
    }
    state.marker = await client.publishIssued(state.code)
    save(state)
    return state
  }
  async function receive() {
    const state = read()
    if (!state?.marker) throw Error('Issue the invoice first.')
    await active()
    const { result } = await request('/spender/' + state.marker)
    if (result.pending && !result.beef) {
      if (state.credit) return state
      if (state.provisionalCredit && state.provisionalCredit !== result.submitted + '.0')
        throw Error(
          'The network no longer reports the recorded payment. Review its transaction in Activity.'
        )
      if (!result.submitted) throw Error('No payment detected yet.')
      if (!/^[0-9a-f]{64}$/.test(result.submitted)) throw Error('Invalid settlement reference.')
      state.submitted = result.submitted
      save(state)
      return state
    }
    const tx = epicSubject(result.beef)
    const [, signed] = await client.issuanceHistory(state.code)
    const issued = Transaction.fromAtomicBEEF(signed.detail.beef)
    const expected = fixedInvoicePayout(readRegistration(issued).bytes)
    if (
      issued.id('hex') !== state.marker ||
      parentId(tx.inputs[0]) !== state.marker ||
      tx.inputs[0].sourceOutputIndex !== 0 ||
      tx.version !== 1 ||
      tx.outputs[0]?.satoshis !== expected.satoshis ||
      tx.outputs[0].lockingScript.toHex() !== expected.lockingScript.toHex()
    )
      throw Error('Settlement does not match this invoice.')
    const credit = tx.id('hex') + '.0'
    if (result.pending) {
      if (result.submitted !== tx.id('hex') || tx.merklePath)
        throw Error('Pending transaction evidence does not match the submitted payment.')
      await verifyAncestry(tx, tracker)
      // A valid BEEF alone does not establish that the network currently accepts this spend.
      await checkLive(tx, 0, 'payment')
    } else if (!tx.merklePath || !(await tx.merklePath.verify(tx.id('hex'), tracker))) {
      throw Error('Waiting for verified confirmation.')
    }
    const recorded = state.credit ?? state.provisionalCredit
    if (recorded && recorded !== credit)
      throw Error(
        'Settlement changed. Reconcile the previously recorded wallet output before crediting again.'
      )
    if (!recorded) {
      await active()
      const result = await wallet.internalizeAction(
        {
          tx: tx.toAtomicBEEF(),
          description: 'Receive EPIC fixed-key invoice',
          outputs: [
            { outputIndex: 0, protocol: 'wallet payment', paymentRemittance: state.remittance }
          ]
        },
        originator
      )
      if (!result.accepted) throw Error('Wallet did not accept the settlement.')
    }
    if (result.pending) {
      if (state.credit) return state
      state.submitted = tx.id('hex')
      state.provisionalCredit = credit
    } else {
      state.credit = credit
      delete state.provisionalCredit
    }
    save(state)
    return state
  }
  async function pay(text, approve) {
    await active()
    const { scheme, digest } = decodeCode(text.trim())
    if (scheme !== 'epic-unsafe') throw Error('This build accepts only epic-unsafe: invoices.')
    const code = encodeCode(digest, scheme)
    let state = read()
    if (state?.code !== code) {
      if (state && !state.paid) throw Error('Resolve the previously started payment first.')
      const previousReceipt = state?.paid
        ? { code: state.code, paid: state.paid, amount: state.amount }
        : undefined
      state = { code, attempt: newEpicAttempt(), previousReceipt }
      save(state)
    }
    if (state.paid) return state
    let signed = false
    for await (const event of client.history(code))
      if (event.attempt === state.attempt && event.kind === 'signed') signed = true
    if (!signed) {
      let cancelled = false
      try {
        await signChainPayment(
          client,
          code,
          plan,
          {
            maxFee: maxPaymentFees,
            async approve(tx, fee, r) {
              const recipient = Utils.toHex(r.option.key)
              const amount = Number(r.option.amount)
              if (
                parentId(tx.inputs[0]) !== r.tx.id('hex') ||
                tx.inputs[0].sourceOutputIndex !== 0 ||
                tx.outputs[0]?.satoshis !== amount ||
                tx.outputs[0].lockingScript.toHex() !== lock(recipient)
              )
                throw Error('Wrong invoice payout.')
              const drafts = Object.values(wallet.pendingSignActions).filter(
                (d) => d.tx.toHex() === tx.toHex()
              )
              if (drafts.length !== 1) throw Error('Wallet funding plan unavailable.')
              const { dcr } = drafts[0]
              for (const [vin, i] of tx.inputs.entries()) {
                if (!vin) continue // The marker is checked during resolution and again after review.
                await checkLive(i.sourceTransaction, i.sourceOutputIndex, 'funding')
                const owned = dcr.inputs.find((row) => row.vin === vin)
                if (
                  owned?.providedBy !== 'storage' ||
                  owned.sourceTxid !== parentId(i) ||
                  owned.sourceVout !== i.sourceOutputIndex ||
                  !owned.derivationPrefix ||
                  !owned.derivationSuffix
                )
                  throw Error('Unexpected wallet funding input.')
                const { publicKey } = await wallet.getPublicKey(
                  {
                    protocolID,
                    keyID: owned.derivationPrefix + ' ' + owned.derivationSuffix,
                    counterparty: owned.senderIdentityKey || identity,
                    forSelf: true
                  },
                  originator
                )
                if (
                  lock(publicKey) !==
                  i.sourceTransaction.outputs[i.sourceOutputIndex].lockingScript.toHex()
                )
                  throw Error('Unrecognized wallet funding key.')
              }
              let storageFee = 0
              for (const [vout, output] of tx.outputs.entries()) {
                if (!vout) continue
                const row = dcr.outputs.find((o) => o.vout === vout)
                if (row?.providedBy !== 'storage' || row.satoshis !== output.satoshis)
                  throw Error('The wallet could not verify an additional payment output.')
                if (row.purpose === 'storage-commission' || row.purpose === 'service-charge') {
                  if (
                    storageFee ||
                    !Number.isSafeInteger(row.satoshis) ||
                    row.satoshis <= 0 ||
                    row.lockingScript !== output.lockingScript.toHex()
                  )
                    throw Error('The wallet could not verify its storage fee.')
                  storageFee = row.satoshis
                  continue
                }
                if (row.purpose !== 'change' || !row.derivationSuffix)
                  throw Error('Unrecognized additional payment output.')
                const { publicKey } = await wallet.getPublicKey(
                  {
                    protocolID,
                    keyID: dcr.derivationPrefix + ' ' + row.derivationSuffix,
                    counterparty: identity,
                    forSelf: true
                  },
                  originator
                )
                if (lock(publicKey) !== output.lockingScript.toHex())
                  throw Error('Unrecognized change output.')
              }
              await active()
              const debit = amount + fee + storageFee - 1
              if (fee + storageFee > maxPaymentFees)
                throw Error('The combined network and storage fees exceed the payment fee limit.')
              if (!Number.isSafeInteger(debit) || debit !== drafts[0].amount)
                throw Error('The wallet debit does not match the reviewed payment.')
              if (
                !(await approve({
                  recipient,
                  amount,
                  fee,
                  storageFee,
                  debit,
                  marker: r.tx.id('hex')
                }))
              ) {
                cancelled = true
                throw Error('Payment cancelled.')
              }
              state.amount = amount
              save(state)
              await active()
              await checkLive(r.tx, 0)
            }
          },
          state.attempt
        )
      } catch (e) {
        // Pre-sign failures have no authorized artifact and may be reviewed again.
        let authorized = false
        for await (const event of client.history(code))
          if (event.attempt === state.attempt && ['authorized', 'signed'].includes(event.kind))
            authorized = true
        if (cancelled || !authorized) {
          if (state.previousReceipt) save(state.previousReceipt)
          else store.removeItem(ns)
        }
        throw e
      }
    }
    state.paid = await publishChainPayment(client, code, state.attempt, plan, published)
    delete state.previousReceipt
    save(state)
    return state
  }
  return {
    identity,
    read,
    issue: (amount) => withAccountLock(ns, () => issue(amount)),
    receive: () => withAccountLock(ns, receive),
    pay: (text, approve) => withAccountLock(ns, () => pay(text, approve))
  }
}
