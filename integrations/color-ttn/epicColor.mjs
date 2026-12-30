import { fundingRejected, unfundedMessage } from './funding.mjs';
import {
  Beef,
  Hash,
  P2PKH,
  PrivateKey,
  PublicKey,
  PushDrop,
  Random,
  Transaction,
  UnlockingScript,
  Utils,
} from '@bsv/sdk';
import {
  COLOR_KEY_ID,
  ColorPlan,
  assetBasket,
  colorProtocolID,
  assertUnlocks,
} from '@bsv/color-permission-module';
import { readActionCost } from '@bsv/wallet-toolbox-client';
import { OneColor } from '@bsv/templates';
import {
  decodeCanonical,
  decodeCode,
  encodeCanonical,
  encodeCode,
  outpoint,
  payloadDigest,
  readRegistration,
} from '@bsv/epic/core';
import { invoiceSuffix, profileId } from '@bsv/epic/profiles';
import {
  createSealedOptions,
  deriveInvoiceKeys,
  freshInvoiceId,
  hex,
  openBox,
  openInvoiceOption,
  paymentPlan,
  signRecord,
  verifyRecord,
} from '@bsv/epic/protocol';
import {
  actionLabel,
  EpicWalletClient,
  IndexedDbEpicStore,
  newEpicAttempt,
  transactionFee,
} from '@bsv/epic/wallet';
import {
  assertTtnWallet,
  ttn,
  verifyAncestry,
} from '../../integrations/epic-fixed-invoice/chain.mjs';

// Both hosts pin a private transport. No invoice-supplied URL is fetched.
const endpoint = 'https://invoice.ttn.invalid/epic';
const profile = profileId('1color-invoice');
const scheme = 'epic-unsafe';
const amount = '29';
const origin = 'color.local';
const now = () => Math.floor(Date.now() / 1000);
const bytes = (s) => Uint8Array.from(Utils.toArray(s, 'hex'));
const b64 = (b) => Utils.toBase64(Array.from(b));
const raw = (s) => Uint8Array.from(Utils.toArray(s, 'base64'));
const same = (a, b) => hex(a) === hex(b);
const hash = (tx) => tx.id('hex');
const pack = (tx) => b64(tx.toAtomicBEEF());
const unpack = (s) => Transaction.fromAtomicBEEF(Array.from(raw(s)));
const address = (k) => new P2PKH().lock(PublicKey.fromString(k).toAddress()).toHex();
const keyOk = (k) => /^0[23][0-9a-f]{64}$/.test(k) && PublicKey.fromString(k).validate();
const yes = (ok, msg) => {
  if (!ok) throw Error(msg);
};
const one = new OneColor();

// All signatures commit to the reviewed inputs and outputs. Compare the
// unsigned template even when a permission module filled extra witnesses.
function blank(tx) {
  const template = Transaction.fromBinary(tx.toBinary());
  for (const i of template.inputs) i.unlockingScript = new UnlockingScript();
  return Uint8Array.from(template.toBinary());
}
function receiptFor(asset, payer) {
  const customInstructions = JSON.stringify({
    version: 1,
    assetId: asset,
    senderIdentityKey: payer,
    derivationPrefix: b64(Random(16)),
    derivationSuffix: b64(Random(16)),
  });
  return {
    outputIndex: 0,
    protocol: 'basket insertion',
    insertionRemittance: { basket: assetBasket(asset, 'value'), customInstructions },
  };
}
export async function destination(wallet, admin, order, receipt, receiver) {
  const { payer, payee, asset } = order;
  const rem = receipt.insertionRemittance;
  yes(
    receipt.outputIndex === 0 &&
      receipt.protocol === 'basket insertion' &&
      rem.basket === assetBasket(asset, 'value'),
    'Incorrect receipt basket.'
  );
  const info = JSON.parse(rem.customInstructions);
  yes(
    info.assetId === asset &&
      info.version === 1 &&
      info.senderIdentityKey === payer &&
      Object.keys(info).length === 5,
    'Incorrect token owner.'
  );
  const { publicKey } = await wallet.getPublicKey(
    {
      protocolID: colorProtocolID(asset, info.derivationPrefix, info.derivationSuffix),
      keyID: COLOR_KEY_ID,
      counterparty: receiver ? payer : payee,
      forSelf: receiver,
    },
    admin
  );
  return one.lock(asset, BigInt(amount), Hash.hash160(Utils.toArray(publicKey, 'hex'))).toHex();
}
export function checkPlan(tx, marker, asset, script) {
  yes(
    tx.version === 1 &&
      tx.lockTime === 0 &&
      tx.outputs[0]?.satoshis === 1 &&
      tx.outputs[0].lockingScript.toHex() === script,
    'Recipient or amount changed.'
  );
  const seen = new Set(),
    tokens = [],
    outputs = [];
  let vin = -1,
    units = 0n;
  function value(o) {
    if (/^76a914[0-9a-f]{40}88ac$/.test(o.lockingScript.toHex())) return 0n;
    const v = OneColor.decode(o.lockingScript);
    yes(
      o.satoshis === 1 &&
        v.role === 'value' &&
        v.tokenId &&
        OneColor.tokenIdToString(v.tokenId) === asset &&
        v.restPubKeyHash &&
        v.payload === undefined &&
        v.amount > 0n,
      'Unsupported 1Color asset or policy.'
    );
    return v.amount;
  }
  for (const [i, input] of tx.inputs.entries()) {
    const parent = input.sourceTransaction,
      n = input.sourceOutputIndex;
    yes(
      parent && hash(parent) === input.sourceTXID && parent.outputs[n],
      'Missing transaction ancestry.'
    );
    const point = hash(parent) + '.' + n;
    yes(!seen.has(point), 'Duplicate input.');
    seen.add(point);
    if (hash(parent) === marker && n === 0) {
      vin = i;
      continue;
    }
    const qty = value(parent.outputs[n]);
    if (qty) {
      tokens.push(point);
      units += qty;
    }
  }
  for (const [i, o] of tx.outputs.entries()) {
    const qty = value(o);
    if (qty) {
      outputs.push(i);
      units -= qty;
    }
  }
  yes(
    vin >= 0 && tokens.length && outputs[0] === 0 && outputs.length <= 2 && units === 0n,
    'Marker or token balance mismatch.'
  );
  const fee = transactionFee(tx);
  yes(fee <= 250, 'TTN fee exceeds the 250-satoshi limit.');
  return { vin, tokens, outputs, fee };
}
async function signFrame(wallet, order, frame, kind) {
  const data = encodeCanonical(frame);
  const sig = await signRecord(wallet, 'epic ttn ' + kind, bytes(order.request), data, 'anyone');
  return { [kind === 'authorization' ? 'response' : 'request']: b64(data), signature: b64(sig) };
}
async function readFrame(wallet, order, envelope, kind) {
  const reply = kind === 'authorization';
  const data = raw(reply ? envelope.response : envelope.request);
  await verifyRecord(
    wallet,
    'epic ttn ' + kind,
    bytes(order.request),
    data,
    bytes(reply ? order.payee : order.payer),
    raw(envelope.signature)
  );
  return decodeCanonical(data);
}
function checkOrder(o, id, asset, issuer) {
  yes(
    o.profile === profile &&
      o.chain === ttn &&
      o.asset === asset &&
      o.amount === amount &&
      /^[a-f0-9]{64}$/.test(o.request) &&
      keyOk(o.payer) &&
      keyOk(o.payee) &&
      keyOk(o.viewer) &&
      o.payer !== o.payee &&
      (issuer ? o.payee : o.payer) === id,
    'Wrong asset, payer or recipient.'
  );
}
export async function openTerms(wallet, order, secret, marker, code, issuer) {
  const reg = readRegistration(marker),
    option = reg.payload.p;
  yes(
    option.profile === profile &&
      option.boxes?.length === 2 &&
      encodeCode(reg.digest, scheme) === code,
    'Wrong EPIC registration.'
  );
  const view = PrivateKey.fromHex(secret);
  const box = option.boxes.find((b) => hex(b.slice(37, 70)) === view.toPublicKey().toString());
  yes(box, 'This invoice is sealed for another viewer.');
  const [q] = openBox(box, view);
  const roles = await deriveInvoiceKeys(
    wallet,
    q,
    bytes(issuer ? order.payer : order.payee),
    issuer ? 'payee' : 'payer'
  );
  yes(same(invoiceSuffix(roles.settleKey, roles.cancelKey), reg.suffix), 'Wrong spend keys.');
  const terms = await openInvoiceOption({
    option,
    uris: [profile],
    index: 0,
    view,
    context: { c: reg.payload.c, q, chain: bytes(ttn), ...roles },
    merchant: bytes(order.payee),
    wallet,
    now: now(),
  });
  yes(
    terms.asset === order.asset &&
      terms.amount === amount &&
      hex(terms.payer) === order.payer &&
      terms.url === endpoint &&
      !terms.facilitator,
    'The signed terms differ from the request.'
  );
  return { q, terms };
}

// Reconcile an observed payment even after the signing window has closed.
// The deadline is checked by both wallets before signature, never by the
// recipient when recovering an already signed payment.
export async function verifyExchange(exchange, asset, code, tx, receipt) {
  const { introduction, proposal, authorization } = exchange;
  const order = decodeCanonical(raw(introduction.request));
  checkOrder(order, order.payee, asset, true);
  // These are publicly verifiable records. verifyRecord uses the SDK's
  // public verifier and never needs a private wallet here.
  await readFrame(undefined, order, introduction, 'introduction');
  const req = await readFrame(undefined, order, proposal, 'proposal');
  const res = await readFrame(undefined, order, authorization, 'authorization');
  const { digest } = decodeCode(code);
  yes(
    req.op === 'authorize' &&
      res.state === 'authorized' &&
      same(req.code, digest) &&
      same(res.code, digest) &&
      req.attempt.length === 32 &&
      same(req.attempt, res.attempt) &&
      req.until === res.until &&
      same(res.plan, paymentPlan(req.tx, req.sources, receipt)) &&
      same(req.tx, blank(tx)) &&
      same(encodeCanonical(req.receipt), encodeCanonical(receipt)),
    'Receipt differs from the authorized transaction.'
  );
}

// One user decision covers setup, registration (which reuses setup's sat)
// and at most one optional wallet shortcut. Keep the payer's fee limit.
export const issuanceLimit = 500;
const actionFeeLimit = 250;

function invoiceTerms(order, roles, expires) {
  return {
    profile,
    payee: bytes(order.payee),
    payer: bytes(order.payer),
    asset: order.asset,
    amount,
    url: endpoint,
    expires,
    ...roles,
  };
}

// Only for this one-option, two-viewer sealed invoice. Each box contains the
// entire canonical opening. Omit encryption overhead, signatures, script and
// transaction framing to obtain a lower bound, never an approval estimate.
function minimumPayloadBytes(order) {
  const key = new Uint8Array(33);
  const nonce = new Uint8Array(32);
  const terms = invoiceTerms(order, { settleKey: key, cancelKey: key }, 0);
  const opening = encodeCanonical([nonce, [[profile, nonce]], nonce, terms, new Uint8Array()]);
  return encodeCanonical({ c: new Uint8Array(36), p: { profile, boxes: [opening, opening] } }).length;
}

async function checkIssuanceRate(host, state) {
  const rate = await host.readIssuanceRate?.();
  yes(
    Number.isFinite(rate) && rate > 0,
    'Can’t verify the active TTN fee rate. Check Transaction fees in Settings and restart if prompted.'
  );
  const minimum = Math.ceil((minimumPayloadBytes(state.order) / 1000) * rate);
  yes(
    minimum <= actionFeeLimit,
    `Registration alone costs at least ${minimum} TTN sats at ${rate} sats/kB, ` +
      `above the ${actionFeeLimit} limit. ` +
      (state.issuance?.setup === undefined ? 'Nothing charged.' : 'Setup won’t be repeated.') +
      ' Review Transaction fees in Settings.'
  );
}

const reconcileIssue =
  'Check the original invoice in Activity before continuing. Do not pay again.';
const skipShortcut = 'Invoice shortcut unavailable within this approval.';
const checkRegistration =
  'The wallet couldn’t verify registration. Check the original invoice in Activity. Don’t issue another.';

// The published client persists its signed anchor and marker. Bridge the
// narrower gap between the wallet committing and the client saving its result
// with the same encrypted, revision-checked EPIC journal. Never sign on replay.
function issuerActions(host, state, current, save) {
  const { wallet, originator: admin } = host;
  const legs = ['setup', 'registration', 'shortcut'];
  let client, approved, draft, signing;
  const stream = () => 'invoice-cost:' + state.attempt;
  async function check(store) {
    await current();
    const auth = await wallet.storage.getAuth(true);
    yes(
      wallet.chain === 'ttn' &&
        auth.identityKey === state.order.payee &&
        store === activeStore(wallet.storage),
      reconcileIssue
    );
  }
  function signed(detail, tx, txid) {
    yes(txid === hash(tx) && same(blank(tx), detail.template), reconcileIssue);
    for (const i of tx.inputs.keys()) assertUnlocks(tx, i);
    return tx;
  }
  async function record(detail, tx) {
    await check(detail.store);
    await client.journal.transition(stream(), state.attempt, ['signing'], {
      kind: 'signed',
      time: Date.now(),
      txid: hash(tx),
      detail: { leg: detail.leg, total: detail.total, beef: Uint8Array.from(tx.toAtomicBEEF()) },
    });
    save({ issuance: { ...state.issuance, [detail.leg]: detail.total }, checkingCost: undefined });
  }
  async function resume(instance) {
    client = instance;
    approved = undefined;
    if (!state.attempt) return;
    const entries = await client.journal.page(stream(), 0, 6);
    for (let i = 0; i < entries.length; i += 2) {
      const { attempt, kind, detail } = entries[i];
      const { leg, total, store, reference } = detail;
      yes(
        kind === 'signing' &&
          attempt === state.attempt &&
          leg === legs[i / 2] &&
          detail.request === state.order.request &&
          detail.payer === state.order.payer,
        reconcileIssue
      );
      await check(store);
      const done = entries[i + 1];
      let tx;
      if (done) {
        yes(
          done.attempt === attempt && done.kind === 'signed' && done.detail.total === total,
          reconcileIssue
        );
        tx = signed(detail, Transaction.fromAtomicBEEF(done.detail.beef), done.txid);
        if (state.issuance?.[leg] !== total)
          save({ issuance: { ...state.issuance, [leg]: total }, checkingCost: undefined });
      } else {
        try {
          const { txid, rawTx } = await host.issuanceHistory(state.order.payee, reference);
          const proof = Beef.fromBinaryStrict(detail.proof);
          proof.mergeTransaction(Transaction.fromBinary(rawTx));
          tx = signed(detail, Transaction.fromAtomicBEEF(proof.toBinaryAtomic(txid)), txid);
          yes(same(tx.toBinary(), rawTx), reconcileIssue);
          await record(detail, tx);
        } catch {
          // Missing shortcut evidence cannot invalidate an observed invoice.
          if (leg === 'shortcut' && state.released) return;
          throw Error(reconcileIssue);
        }
      }
      if (leg === 'setup') {
        const history = await client.journal.page('anchor:' + attempt, 0, 2);
        if (!history[1]) await client.recoverAnchor(tx, attempt);
        else yes(history[1].txid === hash(tx), reconcileIssue);
      } else if (leg === 'registration') {
        await client.recordIssued(state.code, attempt, tx);
      }
    }
  }
  const guarded = new Proxy(wallet, {
    get(target, method) {
      if (method === 'createAction')
        return async (args, originator) => {
          const shortcut = args.outputs?.[0]?.basket === 'epic ttn color invoices';
          if (shortcut && !approved) throw Error(skipShortcut);
          yes(
            approved &&
              approved === state.attempt &&
              originator === admin &&
              !draft &&
              args.options?.signAndProcess === false &&
              args.outputs?.length === 1 &&
              args.outputs[0].satoshis === 1,
            reconcileIssue
          );
          const entries = await client.journal.page(stream(), 0, 6);
          const leg = legs[entries.length / 2];
          const registration = leg === 'registration';
          yes(
            leg &&
              shortcut === (leg === 'shortcut') &&
              shortcut === !!state.released &&
              (args.inputs?.length ?? 0) === (registration ? 1 : 0) &&
              (shortcut || args.labels?.[0] === actionLabel(state.attempt)) &&
              !!args.options.noSend === registration &&
              (!registration || args.inputs[0].outpoint === entries[1].txid + '.0'),
            reconcileIssue
          );
          const store = activeStore(wallet.storage);
          await check(store);
          const result = await target.createAction(args, originator);
          draft = { leg, store, result, inputs: args.inputBEEF, entries };
          return result;
        };
      if (method === 'abortAction')
        return (args, originator) => {
          draft = undefined;
          // completeBoundAction normally aborts after a rejected promise.
          // Once handed to the signer, a missing reply is not a cancellation.
          if (signing === args.reference) return { aborted: false };
          return target.abortAction(args, originator);
        };
      if (method === 'signAction')
        return async (args, originator) => {
          const { reference } = args;
          const { leg, store, result, inputs, entries } = draft;
          const registration = leg === 'registration';
          const cost = readActionCost(result, 1, registration ? 1 : 0);
          const previous = entries.reduce(
            (sum, event) => sum + (event.kind === 'signed' ? event.detail.total : 0),
            0
          );
          const plan = target.pendingSignActions?.[reference];
          const tx = Transaction.fromAtomicBEEF(result.signableTransaction.tx);
          yes(
            approved === state.attempt &&
              originator === admin &&
              cost.reference === reference &&
              plan?.reference === reference &&
              plan.dcr.reference === reference &&
              plan.amount === cost.total &&
              tx.toHex() === plan.tx.toHex() &&
              !!args.options.noSend === registration,
            reconcileIssue
          );
          yes(
            cost.networkFee + cost.storageFee <= actionFeeLimit &&
              cost.total >= 0 &&
              previous + cost.total <= issuanceLimit,
            leg === 'shortcut'
              ? skipShortcut
              : 'Invoice cost exceeds the TTN limit. Check Activity.'
          );
          const proof = Beef.fromBinaryStrict(Array.from(plan.dcr.inputBeef));
          if (inputs) proof.mergeBeef(inputs);
          for (const input of tx.inputs)
            yes(
              proof.findAtomicTransaction(input.sourceTXID)?.toHex() ===
                input.sourceTransaction.toHex(),
              reconcileIssue
            );
          const detail = {
            leg,
            store,
            reference,
            total: cost.total,
            template: blank(tx),
            proof: Uint8Array.from(proof.toBinary()),
            request: state.order.request,
            payer: state.order.payer,
          };
          await check(store);
          await client.journal.append(stream(), entries.length, {
            kind: 'signing',
            attempt: state.attempt,
            time: Date.now(),
            detail,
          });
          await check(store);
          save({ checkingCost: cost.total });
          signing = reference;
          draft = undefined;
          try {
            const reply = await target.signAction(args, originator);
            const original = signed(detail, Transaction.fromAtomicBEEF(reply.tx), reply.txid);
            await record(detail, original);
            return reply;
          } catch {
            throw Error(
              'The wallet did not confirm this step. Resume the invoice to check Activity.'
            );
          }
        };
      const member = target[method];
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
  return {
    wallet: guarded,
    resume,
    approve() {
      approved = state.attempt;
    },
  };
}

// EPIC records submission before paying for a separate basket reference.
// A restart here must never repeat the paid write or replace the marker.
export async function publishInvoice(client, state) {
  const { code, marker, attempt } = state;
  let history = await client.issuanceHistory(code);
  if (!history[2]) {
    try {
      const txid = await client.publishIssued(code);
      yes(txid === marker, 'Unexpected invoice publication.');
      return { indexPending: false };
    } catch (error) {
      // An unaffordable or unapproved shortcut is optional. Never take the
      // error itself as evidence that publication succeeded.
      if (
        !(error instanceof Error) ||
        !(/insufficient funds/i.test(error.message) || error.message.includes(skipShortcut))
      )
        throw error;
      history = await client.issuanceHistory(code);
      if (!history[2]) throw error;
    }
  }
  const [start, signed, submitted] = history;
  yes(
    state.released &&
      attempt &&
      start?.kind === 'signing' &&
      start.detail.operation === 'issue' &&
      signed?.kind === 'signed' &&
      submitted?.kind === 'submitted' &&
      history.every((event) => event.attempt === attempt && event.detail.profile === profile) &&
      signed.txid === marker &&
      submitted.txid === marker,
    'Reconcile the original invoice in Activity.'
  );
  // Resolve through the pinned relay, including TTN observation, ancestry
  // and profile checks. Reconcile-only also validates the signed journal.
  const { tx } = await client.resolve(code, profile, 'direct', 'issuer');
  yes(hash(tx) === marker, 'Published invoice differs from the signed marker.');
  yes((await client.publishIssued(code, true)) === marker, 'Invalid publication journal.');
  const saved = await client.basket.find(code);
  yes(
    !saved || (saved.issuerTxid === marker && saved.profile === profile && saved.code === code),
    'Conflicting wallet invoice reference.'
  );
  return { indexPending: !saved };
}

// The panel holds a cross-window Web Lock. Also fence concurrent sessions in
// this renderer, including direct callers that do not go through the panel.
const collecting = new Set();
const reviewCredit = 'Check Activity in the original TTN wallet. Do not pay again.';

function activeStore(storage) {
  const active = storage?.getStores?.().filter((s) => s.isActive);
  const store = active?.[0];
  yes(
    active?.length === 1 && store.isEnabled && !store.endpointURL && store.storageIdentityKey,
    reviewCredit
  );
  return store.storageIdentityKey;
}

// Query the authenticated profile by exact outpoint. The spendable list can
// omit a prior credit (spent, reserved or on another page). Only an entirely
// absent row permits importing the same verified, still-unspent receipt.
async function hasCredit(storage, txid, basket, userId, script) {
  const query = () => ({ partial: { txid, vout: 0 }, noScript: false, paged: { limit: 2 } });
  const rows = await storage.findOutputs(query());
  yes(Array.isArray(rows), reviewCredit);
  if (!rows.length) return false;
  const [row] = rows;
  yes(
    rows.length === 1 &&
      row.txid === txid &&
      row.userId === userId &&
      Array.isArray(row.lockingScript) &&
      same(row.lockingScript, script) &&
      row.vout === 0 &&
      row.satoshis === 1 &&
      Number.isSafeInteger(row.outputId) &&
      row.outputId > 0 &&
      Number.isSafeInteger(row.basketId) &&
      row.basketId > 0,
    reviewCredit
  );
  const live = await storage.findOutputs({ ...query(), txStatus: ['completed', 'unproven'] });
  const baskets = await storage.findOutputBaskets({
    partial: { basketId: row.basketId },
    paged: { limit: 2 },
  });
  yes(
    live.length === 1 &&
      live[0].outputId === row.outputId &&
      live[0].userId === userId &&
      live[0].satoshis === 1 &&
      Array.isArray(live[0].lockingScript) &&
      same(live[0].lockingScript, script) &&
      live[0].txid === txid &&
      live[0].vout === 0 &&
      live[0].basketId === row.basketId &&
      baskets.length === 1 &&
      baskets[0].basketId === row.basketId &&
      baskets[0].name === basket,
    reviewCredit
  );
  return true;
}

// Native transfer codes and invoice credits must agree on a previously
// recorded outpoint, even when reserved or spent since the original credit.
export async function receiptHistory(wallet, id, txid, basket, script) {
  const { storage } = wallet;
  const store = activeStore(storage);
  const auth = await storage.getAuth(true);
  const check = async () => {
    const current = await storage.getAuth(true);
    yes(wallet.chain === 'ttn' && wallet.storage === storage && activeStore(storage) === store &&
      Number.isSafeInteger(auth.userId) && auth.userId > 0 && current.userId === auth.userId &&
      auth.identityKey === id && current.identityKey === id, reviewCredit);
  };
  return async () => {
    await check();
    const exists = await hasCredit(storage, txid, basket, auth.userId, script);
    await check();
    return exists;
  };
}

// The signed template, destination and inputs were verified by collectOnce.
// Bind recovery to the same authenticated local wallet and its complete history,
// including a payment no longer present on the first page of spendable assets.
export async function creditInvoice({
  wallet,
  colorWallet,
  id,
  tx,
  receipt,
  state,
  save,
  current,
  checkUnspent,
  settle,
}) {
  const txid = hash(tx);
  yes(receipt.outputIndex === 0 && (!state.txid || state.txid === txid), reviewCredit);
  if (state.stage === 'credited') return;
  const { storage } = wallet;
  const store = activeStore(storage);
  yes(!state.creditStore || state.creditStore === store, reviewCredit);
  const checkWallet = async () => {
    await current();
    const auth = await storage.getAuth(true);
    yes(
      wallet.chain === 'ttn' &&
        wallet.storage === storage &&
        activeStore(storage) === store &&
        auth.identityKey === id &&
        Number.isSafeInteger(auth.userId) &&
        auth.userId > 0,
      reviewCredit
    );
    return auth.userId;
  };
  const userId = await checkWallet();
  const script = tx.outputs[0].lockingScript.toBinary();
  const credited = () =>
    hasCredit(storage, txid, receipt.insertionRemittance.basket, userId, script);
  const recorded = await credited();
  if (!recorded) await checkUnspent();
  // A previous IPC request may have committed during the overlay check.
  if (!recorded && !(await credited())) {
    yes((await checkWallet()) === userId, reviewCredit);
    save({ stage: 'crediting', creditStarted: true, creditStore: store, txid, beef: pack(tx) });
    const accepted = await colorWallet.internalizeAction(
      { tx: tx.toAtomicBEEF(), description: 'Receive EPIC 1Color invoice', outputs: [receipt] },
      origin
    );
    yes(accepted.accepted && (await credited()), reviewCredit);
  }
  yes((await checkWallet()) === userId, reviewCredit);
  await settle();
  yes((await checkWallet()) === userId, reviewCredit);
  save({ stage: 'credited', txid, beef: undefined });
}

export async function connectInvoice(host, provider, asset) {
  const { wallet, originator: admin, colorWallet, epicFetch } = host;
  const issuer = host.role === 'issuer';
  const id = (await wallet.getPublicKey({ identityKey: true }, admin)).publicKey;
  const key = 'epic-ttn-1color-v1/' + host.role + '/' + id + '/' + asset;
  const auth = { protocolID: [2, 'epic ttn trial'], counterparty: 'self', keyID: asset };
  // The UI takes a Web Lock for each command. Reject an older tab once
  // another tab has moved the journal forward between commands.
  let snapshot = localStorage.getItem(key);
  const state = JSON.parse(snapshot ?? '{}');
  const unchanged = () =>
    yes(
      localStorage.getItem(key) === snapshot,
      'This invoice changed in another window. Reopen it here.'
    );
  const save = (patch) => {
    unchanged();
    const next = JSON.stringify({ ...state, ...patch });
    localStorage.setItem(key, next);
    snapshot = next;
    Object.assign(state, patch);
  };
  const current = async () => {
    unchanged();
    await assertTtnWallet(wallet, admin);
    yes(
      (await wallet.getPublicKey({ identityKey: true }, admin)).publicKey === id,
      'The wallet changed. Reopen the test panel.'
    );
  };
  async function post(path, body) {
    const res = await epicFetch(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(60000),
    });
    yes(
      res.ok,
      'TTN ' + path.slice(1) + ' unavailable (' + res.status + '). Keep the original invoice open.'
    );
    return res.json();
  }
  const status = (obj) => post('/status', obj);
  const poll = () => status({ code: state.code });
  const tip = await status({ tip: true });
  await current();
  yes(
    tip.genesis === ttn && tip.height >= 44000 && /^[a-f0-9]{64}_0$/.test(asset),
    'Invalid TTN session.'
  );
  const tracker = {
    currentHeight: async () => (await status({ tip: true })).height,
    isValidRootForHeight: async (root, height) => {
      const h = await status({ root: height });
      return h.height === height && h.merkleRoot === root;
    },
  };
  const party = new Proxy(wallet, {
    get(target, method) {
      const fn = target[method];
      return typeof fn === 'function' ? (args) => fn.call(target, args, admin) : fn;
    },
  });
  async function newViewer() {
    const view = PrivateKey.fromRandom();
    const { ciphertext } = await wallet.encrypt(
      { ...auth, plaintext: Utils.toArray(view.toHex(32), 'hex') },
      admin
    );
    save({ secret: b64(ciphertext) });
    return view.toPublicKey().toString();
  }
  async function secret() {
    const { plaintext } = await wallet.decrypt(
      { ...auth, ciphertext: Array.from(raw(state.secret)) },
      admin
    );
    return Utils.toHex(plaintext);
  }
  const actions = issuer && issuerActions(host, state, current, save);
  const client = await EpicWalletClient.connect({
    wallet: issuer ? actions.wallet : wallet,
    originator: admin,
    chain: { genesis: ttn, branch: 'ttn' },
    basket: 'epic ttn color invoices',
    store: await IndexedDbEpicStore.open(key + '/journal'),
    async resolve(code) {
      return unpack((await post('/lookup', { code })).beef);
    },
    async verify(tx, kind) {
      await current();
      yes(kind === profile, 'Expected a 1Color invoice.');
      await verifyAncestry(tx, tracker);
    },
    async publish(tx) {
      yes(issuer && hash(tx) === state.marker, 'Unexpected issuer action.');
      const beef = pack(tx);
      const ack = await post('/issue', { code: state.code, beef });
      yes(ack.code === state.code && ack.beef === beef, 'Invalid EPIC acknowledgement.');
      if (!state.released) {
        save({ released: true });
        const sent = await wallet.createAction(
          {
            description: 'Publish sealed TTN invoice',
            options: { sendWith: [state.marker], acceptDelayedBroadcast: false },
          },
          admin
        );
        if (!sent.sendWithResults?.some((r) => r.txid === state.marker && r.status === 'unproven'))
          await status({ observe: state.marker });
      } else await status({ observe: state.marker });
      return { txid: state.marker };
    },
  });
  const summary = () => ({
    asset,
    id,
    peer: issuer ? state.order?.payer : state.order?.payee,
    stage: state.creditStarted && state.stage !== 'credited' ? 'crediting' : state.stage || 'start',
    code: state.code,
    marker: state.marker,
    indexPending: state.indexPending,
    txid: state.txid,
    expires: state.expires,
    until: state.until,
    fee: state.fee,
    issuance: state.issuance,
    issuanceTotal: state.issuance && Object.values(state.issuance).reduce((sum, v) => sum + v, 0),
    checkingCost: state.checkingCost,
  });
  async function introduce(payee) {
    await current();
    yes(!issuer && !state.code, 'Invoice already in progress.');
    if (!state.intro) {
      const order = {
        request: newEpicAttempt(),
        profile,
        amount,
        asset,
        chain: ttn,
        payer: id,
        payee,
        viewer: await newViewer(),
      };
      checkOrder(order, id, asset, false);
      save({ order, intro: await signFrame(party, order, order, 'introduction') });
    }
    await status({ introduce: state.intro });
    save({ stage: 'requested' });
  }
  async function request() {
    await current();
    yes(issuer && !state.marker && !state.attempt, 'An invoice already exists.');
    const { introduction } = await status({ introduction: true });
    yes(introduction, 'Ask Metanet to request an invoice first.');
    const order = decodeCanonical(raw(introduction.request));
    checkOrder(order, id, asset, true);
    await readFrame(party, order, introduction, 'introduction');
    save({ order, introduction, stage: 'ready' });
  }
  let issuing = false;
  async function issue() {
    yes(!issuing, 'This invoice is already in progress.');
    issuing = true;
    try {
      await issueOnce();
    } finally {
      issuing = false;
    }
  }
  async function issueOnce() {
    await current();
    yes(
      issuer && state.order && !state.txid && ['ready', 'issuing'].includes(state.stage),
      'Select the signed invoice request.'
    );
    const order = state.order;
    checkOrder(order, id, asset, true);
    await actions.resume(client);
    if (!state.marker) {
      const issued = state.code && (await client.issuanceHistory(state.code));
      if (!issued?.length) {
        if (state.attempt) {
          const anchorHistory = await client.journal.page('anchor:' + state.attempt, 0, 2);
          yes(
            !anchorHistory.length || (anchorHistory[1] && state.issuance?.setup !== undefined),
            reconcileIssue
          );
        }
        // Older ready snapshots kept only the decoded request. Require the
        // identical signed request before approving any new work.
        const intro = state.introduction ?? (await status({ introduction: true })).introduction;
        yes(
          intro && same(encodeCanonical(order), raw(intro.request)),
          'The invoice request changed. Review it again.'
        );
        await readFrame(party, order, intro, 'introduction');
        await current();
        await checkIssuanceRate(host, state);
        yes(
          await host.confirmIssuance?.(issuanceLimit, state.issuance?.setup ?? 0),
          'Issuance cancelled.'
        );
        await current();
        await checkIssuanceRate(host, state);
        if (!state.attempt)
          save({ attempt: newEpicAttempt(), stage: 'issuing', introduction: intro });
        actions.approve();
      }
      const anchor = await client.createAnchor(state.attempt);
      const c = outpoint(hash(anchor.tx), anchor.vout);
      const payer = bytes(order.payer);
      if (!state.code) {
        const q = freshInvoiceId();
        const roles = await deriveInvoiceKeys(party, q, payer, 'payee');
        const expires = now() + 3600;
        const terms = invoiceTerms(order, roles, expires);
        const [p] = await createSealedOptions(
          party,
          { chain: bytes(ttn), q, c, ...roles },
          [terms],
          { payer: bytes(order.viewer), merchant: bytes(await newViewer()) }
        );
        const payload = { c, p };
        const encoded = encodeCanonical(payload);
        save({
          expires,
          code: encodeCode(payloadDigest(encoded), scheme),
          payload: b64(encoded),
          suffix: b64(invoiceSuffix(roles.settleKey, roles.cancelKey)),
        });
      }
      const history = await client.issuanceHistory(state.code);
      if (history.length === 0) {
        const plan = {
          scheme,
          inputs: [anchor],
          payload: decodeCanonical(raw(state.payload)),
          suffix: raw(state.suffix),
        };
        const result = await client.issue(plan, state.attempt).catch((error) => {
          // A funding error does not establish whether the signer was reached.
          if (fundingRejected(error)) throw Error(checkRegistration);
          throw error;
        });
        yes(result.code === state.code, 'Invoice code changed.');
        save({ marker: hash(result.tx), markerBeef: pack(result.tx) });
      } else {
        yes(
          history[0].attempt === state.attempt &&
            history[1]?.kind === 'signed' &&
            history[1].attempt === state.attempt &&
            history[1].detail.beef,
          checkRegistration
        );
        save({ marker: history[1].txid, markerBeef: b64(history[1].detail.beef) });
      }
    }
    await openTerms(party, order, await secret(), unpack(state.markerBeef), state.code, true);
    const publication = await publishInvoice(client, state);
    save({ stage: 'issued', ...publication });
  }
  async function review() {
    await current();
    yes(!issuer && state.order && !state.txid, 'Return to the payer profile.');
    const { code } = await status({ introduction: true });
    yes(code, 'The issuer has not published the invoice yet.');
    yes(!state.code || code === state.code, 'Invoice changed.');
    const { tx } = await client.resolve(code, profile);
    const { terms } = await openTerms(party, state.order, await secret(), tx, code, false);
    save({ code, expires: terms.expires, marker: hash(tx), stage: 'review' });
  }
  async function verifyPoints(points, history = false) {
    const answer = await provider[history ? 'admission' : 'spendability'](asset, points);
    const remaining = new Set(points);
    for (const o of answer.outputs) {
      const tx = Transaction.fromBEEF(o.beef, o.txid);
      yes(remaining.delete(hash(tx) + '.' + o.outputIndex), 'Wrong 1Color admission.');
    }
    yes(!remaining.size, 'The 1Color overlay has not verified these outputs.');
  }
  async function inspect(tx, receipt, signed = false) {
    const script = await destination(wallet, admin, state.order, receipt, issuer);
    const plan = checkPlan(tx, state.marker, asset, script);
    if (!signed) {
      await verifyPoints(plan.tokens);
      for (const i of tx.inputs) await verifyAncestry(i.sourceTransaction, tracker);
    } else {
      for (const [i] of tx.inputs.entries()) assertUnlocks(tx, i);
      await verifyAncestry(tx, tracker);
      await verifyPoints(
        plan.outputs.map((i) => hash(tx) + '.' + i),
        true
      );
    }
    return plan;
  }
  async function authorize(proposal) {
    const order = state.order;
    const req = await readFrame(party, order, proposal, 'proposal');
    const { digest } = decodeCode(state.code);
    yes(
      req.op === 'authorize' &&
        same(req.code, digest) &&
        req.attempt.length === 32 &&
        req.until > now() &&
        req.until <= Math.min(state.expires, now() + 300),
      'Expired or mismatched authorization request.'
    );
    const marker = unpack(state.markerBeef);
    await openTerms(party, order, await secret(), marker, state.code, true);
    const tx = Transaction.fromBinary(Array.from(req.tx));
    const parents = Beef.fromBinary(Array.from(req.sources));
    for (const i of tx.inputs) i.sourceTransaction = parents.findAtomicTransaction(i.sourceTXID);
    yes(same(req.tx, blank(tx)), 'Unexpected signature in the proposed transaction.');
    await inspect(tx, req.receipt);
    await status({ observe: state.marker });
    const plan = paymentPlan(req.tx, req.sources, req.receipt);
    const response = {
      state: 'authorized',
      plan,
      attempt: req.attempt,
      code: digest,
      until: req.until,
    };
    yes(req.until > now(), 'Request expired before authorization.');
    if (!state.authorization)
      save({
        authorization: await signFrame(party, order, response, 'authorization'),
        template: b64(req.tx),
        receipt: req.receipt,
      });
    yes(same(raw(state.template), req.tx), 'Approval already bound to another payment.');
    await status({ code: state.code, authorization: state.authorization });
    save({ stage: 'authorized' });
  }
  async function collect() {
    yes(!collecting.has(key), 'Finish checking this payment in the other window.');
    collecting.add(key);
    try {
      await collectOnce();
    } finally {
      collecting.delete(key);
    }
  }
  async function collectOnce() {
    await current();
    yes(issuer && state.marker, 'Issue an invoice first.');
    if (state.stage === 'credited') return;
    const latest = await poll();
    yes(latest.marker === state.marker, 'Invoice mismatch.');
    let payment = latest.payment;
    if (!payment && state.creditStarted) {
      yes(state.beef && state.txid, reviewCredit);
      payment = { beef: state.beef, receipt: state.receipt, txid: state.txid };
    }
    if (!payment) {
      if (latest.proposal && !latest.authorization) await authorize(latest.proposal);
      else if (latest.authorization && state.authorization) save({ stage: 'authorized' });
      return;
    }
    const { beef, txid, receipt } = payment,
      tx = unpack(beef);
    yes(
      state.template &&
        (!state.creditStarted || state.txid === txid) &&
        same(blank(tx), raw(state.template)) &&
        hash(tx) === txid &&
        same(encodeCanonical(receipt), encodeCanonical(state.receipt)),
      'Payment differs from the signed authorization.'
    );
    checkOrder(state.order, id, asset, true);
    await inspect(tx, receipt, true);
    await creditInvoice({
      wallet,
      colorWallet,
      id,
      tx,
      receipt,
      state,
      save,
      current,
      checkUnspent: () => verifyPoints([txid + '.0']),
      settle: () => host.settlePayment?.(id, asset, tx),
    });
  }
  // Signable transactions can omit ancestry. Reattach only evidence matching
  // the selected input IDs from the wallet's own pending action and the marker.
  async function fund(tx, reference, marker, plan) {
    const draft = wallet.pendingSignActions?.[reference];
    yes(draft?.tx.toHex() === tx.toHex(), 'The wallet funding record is missing.');
    const { dcr } = draft;
    const proofs = Beef.fromBinary(Array.from(dcr.inputBeef));
    proofs.mergeTransaction(marker);
    for (const [vin, input] of tx.inputs.entries()) {
      const parent = proofs.findAtomicTransaction(input.sourceTXID);
      yes(
        parent && parent.toHex() === input.sourceTransaction.toHex(),
        'Missing wallet source proof.'
      );
      input.sourceTransaction = parent;
      if (
        plan.vin === vin ||
        plan.tokens.includes(input.sourceTXID + '.' + input.sourceOutputIndex)
      )
        continue;
      const row = dcr.inputs.find((r) => r.vin === vin);
      yes(
        row?.providedBy === 'storage' &&
          row.sourceTxid === input.sourceTXID &&
          row.sourceVout === input.sourceOutputIndex,
        'Unexpected funding input.'
      );
      const { publicKey } = await wallet.getPublicKey(
        {
          protocolID: [2, '3241645161d8'],
          keyID: row.derivationPrefix + ' ' + row.derivationSuffix,
          counterparty: row.senderIdentityKey || id,
          forSelf: true,
        },
        admin
      );
      yes(
        address(publicKey) === parent.outputs[input.sourceOutputIndex].lockingScript.toHex(),
        'Unknown funding key.'
      );
    }
    let storage = 0;
    for (const [vout, output] of tx.outputs.entries()) {
      if (plan.outputs.includes(vout)) continue;
      const row = dcr.outputs.find((o) => o.vout === vout);
      yes(
        row?.providedBy === 'storage' && row.satoshis === output.satoshis,
        'Unexpected payment output.'
      );
      if (['storage-commission', 'service-charge'].includes(row.purpose)) {
        yes(
          !storage && row.satoshis > 0 && row.lockingScript === output.lockingScript.toHex(),
          'Unexpected storage fee.'
        );
        storage = row.satoshis;
      } else {
        yes(row.purpose === 'change' && row.derivationSuffix, 'Unknown payment output.');
        const { publicKey } = await wallet.getPublicKey(
          {
            protocolID: [2, '3241645161d8'],
            keyID: dcr.derivationPrefix + ' ' + row.derivationSuffix,
            counterparty: id,
            forSelf: true,
          },
          admin
        );
        yes(address(publicKey) === output.lockingScript.toHex(), 'Unknown change key.');
      }
    }
    yes(plan.fee + storage <= 250, 'Combined fees exceed 250 test sats.');
    return storage;
  }
  async function pay() {
    await current();
    yes(
      !issuer && state.stage === 'review' && !state.txid,
      'Reconcile the original payment first.'
    );
    const { order, code, marker } = state;
    const { tx: source } = await client.resolve(code, profile);
    yes(hash(source) === marker, 'Invoice marker changed.');
    await openTerms(party, order, await secret(), source, code, false);
    const receipt = receiptFor(asset, id);
    const script = await destination(wallet, admin, order, receipt, false);
    const labels = ColorPlan.toLabels({
      version: 1,
      assets: [asset],
      ownedOutputs: [],
      operations: [{ assetId: asset, operation: 'transfer' }],
      inputPositions: [],
      changePositions: [],
      sighashTypes: [],
    });
    const options = {
      randomizeOutputs: false,
      acceptDelayedBroadcast: false,
      returnTXIDOnly: false,
    };
    const created = await colorWallet.createAction(
      {
        description: 'Pay EPIC 1Color invoice',
        version: 1,
        lockTime: 0,
        labels,
        inputs: [
          {
            outpoint: marker + '.0',
            inputDescription: 'EPIC invoice marker',
            unlockingScriptLength: 75,
          },
        ],
        inputBEEF: source.toBEEF(),
        outputs: [
          { satoshis: 1, lockingScript: script, outputDescription: 'Pay 29 TTN token units' },
        ],
        options: { ...options, signAndProcess: false },
      },
      origin
    ).catch((error) => {
      // This call prepares only. Never translate failures from sign or delivery.
      const message = unfundedMessage(error, true);
      if (message) throw Error(message);
      throw error;
    });
    const pending = created.signableTransaction;
    yes(pending, 'The wallet did not return the invoice for signing. Check Activity.');
    const { reference } = pending;
    try {
      const tx = Transaction.fromAtomicBEEF(pending.tx);
      const plan = checkPlan(tx, marker, asset, script);
      const storage = await fund(tx, reference, source, plan);
      await inspect(tx, receipt);
      const parents = new Beef();
      for (const i of tx.inputs) parents.mergeTransaction(i.sourceTransaction);
      const req = {
        op: 'authorize',
        code: decodeCode(code).digest,
        attempt: freshInvoiceId(),
        until: Math.min(now() + 300, state.expires),
        tx: blank(tx),
        sources: Uint8Array.from(parents.toBinary()),
        receipt,
      };
      const proposal = await signFrame(party, order, req, 'proposal');
      save({
        stage: 'proposed',
        proposal,
        reference,
        receipt,
        fee: plan.fee + storage,
        prepared: pack(tx),
        until: req.until,
      });
    } catch (e) {
      await colorWallet.abortAction({ reference }, origin);
      throw e;
    }
    await status({ code, proposal: state.proposal });
  }
  async function finish() {
    await current();
    yes(!issuer && state.stage === 'proposed', 'Check the existing payment.');
    const { order, code, marker, receipt, proposal, reference } = state;
    const { authorization } = await status({ code, proposal });
    yes(authorization, 'Leave the invoice open in BSV Desktop to authorize this payment.');
    const req = await readFrame(party, order, proposal, 'proposal');
    const response = await readFrame(party, order, authorization, 'authorization');
    yes(
      response.state === 'authorized' &&
        same(response.plan, paymentPlan(req.tx, req.sources, receipt)) &&
        same(response.code, decodeCode(code).digest) &&
        same(response.attempt, req.attempt) &&
        response.until === req.until &&
        response.until > now(),
      'Missing or expired approval.'
    );
    const { tx: source } = await client.resolve(code, profile);
    yes(hash(source) === marker, 'Marker changed.');
    const { q } = await openTerms(party, order, await secret(), source, code, false);
    const tx = unpack(state.prepared);
    yes(
      same(blank(tx), req.tx) && wallet.pendingSignActions?.[reference]?.tx.toHex() === tx.toHex(),
      'The prepared payment changed. Check Activity.'
    );
    const { vin } = await inspect(tx, receipt);
    const signer = new PushDrop(wallet, admin).unlock(
      [2, 'epic invoice spend'],
      b64(q) + ' payer',
      order.payee,
      'all',
      false,
      1,
      source.outputs[0].lockingScript
    );
    const sig = await signer.sign(tx, vin);
    const unlockingScript = new UnlockingScript([{ op: 0 }, ...sig.chunks]).toHex();
    await current();
    yes(response.until > now(), 'Approval expired before signing.');
    save({ stage: 'signing' });
    let signed;
    try {
      const result = await colorWallet.signAction(
        {
          reference,
          spends: { [vin]: { unlockingScript } },
          options: { acceptDelayedBroadcast: false, returnTXIDOnly: false },
        },
        origin
      );
      signed = result.tx;
    } catch (e) {
      if (e?.beef) signed = e.beef;
      else if (e?.tx && e?.txid && e.code === 'WERR_REVIEW_ACTIONS') signed = e.tx;
      else throw e;
    }
    yes(signed, 'Check Activity for the signed transaction.');
    const actual = Transaction.fromAtomicBEEF(signed);
    yes(same(blank(actual), req.tx), 'The signed transaction differs from the approved payment.');
    for (const [i, input] of actual.inputs.entries()) {
      input.sourceTransaction = tx.inputs[i].sourceTransaction;
      assertUnlocks(actual, i);
    }
    save({ stage: 'signed', txid: hash(actual), beef: pack(actual) });
    await deliver();
  }
  async function deliver() {
    await current();
    const { beef, txid, code, receipt } = state;
    yes(!issuer && state.stage === 'signed' && beef && txid, 'Missing signed payment.');
    const tx = unpack(beef);
    await status({ observe: txid });
    await provider.submit(['tm_color_' + asset], tx.toAtomicBEEF());
    await inspect(tx, receipt, true);
    const ack = await post('/settle', { code, receipt, beef });
    yes(ack.txid === txid, 'Receipt ID mismatch.');
    save({ stage: 'paid', prepared: undefined, secret: undefined, proposal: undefined });
  }
  return { summary, introduce, request, issue, review, collect, pay, finish, deliver };
}
