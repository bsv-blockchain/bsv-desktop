import { test, expect, vi } from 'vitest';
import { sdk, Wallet, ScriptTemplateBRC29 } from '@bsv/wallet-toolbox-client';
import { IndexedDbEpicStore } from '@bsv/epic/wallet';
import {
  Beef,
  CachedKeyDeriver,
  Hash,
  MerklePath,
  PrivateKey,
  ProtoWallet,
  Transaction,
  LockingScript,
  UnlockingScript,
  PushDrop,
  Utils,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import { profileId, invoiceSuffix } from '@bsv/epic/profiles';
import {
  decodeCode,
  encodeCanonical,
  outpoint,
  registrationScript,
  readRegistration,
  encodeCode,
} from '@bsv/epic/core';
import {
  deriveInvoiceKeys,
  createSealedOptions,
  freshInvoiceId,
  paymentPlan,
  signRecord,
} from '@bsv/epic/protocol';
import { ttn } from '../integrations/epic-fixed-invoice/chain.mjs';
import {
  connectInvoice,
  creditInvoice,
  publishInvoice,
  openTerms,
  checkPlan,
  destination,
  verifyExchange,
} from '../integrations/color-ttn/epicColor.mjs';
import { assetBasket } from '@bsv/color-permission-module';

const asBytes = (s) => Uint8Array.from(Utils.toArray(s, 'hex'));
const key = (k) => k.toPublicKey().toString();
const profile = profileId('1color-invoice');
const payerKey = PrivateKey.fromRandom(),
  issuerKey = PrivateKey.fromRandom();
const payer = new ProtoWallet(payerKey),
  issuer = new ProtoWallet(issuerKey);
const asset = 'ab'.repeat(32) + '_0';
const order = { asset, payer: key(payerKey), payee: key(issuerKey) };
async function fixture() {
  const anchor = new Transaction(
    1,
    [],
    [{ satoshis: 1, lockingScript: LockingScript.fromHex('51') }],
    0
  );
  const q = freshInvoiceId();
  const c = outpoint(anchor.id('hex'), 0);
  const roles = await deriveInvoiceKeys(issuer, q, asBytes(order.payer), 'payee');
  const viewers = [PrivateKey.fromRandom(), PrivateKey.fromRandom()];
  const [p] = await createSealedOptions(
    issuer,
    { c, q, ...roles, chain: asBytes(ttn) },
    [
      {
        profile,
        url: 'https://invoice.ttn.invalid/epic',
        payee: asBytes(order.payee),
        payer: asBytes(order.payer),
        amount: '29',
        asset,
        expires: Math.floor(Date.now() / 1000) + 1200,
        ...roles,
      },
    ],
    { payer: asBytes(key(viewers[0])), merchant: asBytes(key(viewers[1])) }
  );
  const script = LockingScript.fromBinary(
    registrationScript({ c, p }, invoiceSuffix(roles.settleKey, roles.cancelKey))
  );
  const tx = new Transaction(
    1,
    [
      {
        sourceTransaction: anchor,
        sourceTXID: anchor.id('hex'),
        sourceOutputIndex: 0,
        unlockingScript: new UnlockingScript(),
      },
    ],
    [{ satoshis: 1, lockingScript: script }],
    0
  );
  return { tx, viewers, code: encodeCode(readRegistration(tx).digest, 'epic-unsafe'), q };
}
test('both parties verify one sealed option, and unrelated viewers and substituted assets fail', async () => {
  const { tx, viewers, code } = await fixture();
  const secret = viewers[0].toHex(32);
  expect((await openTerms(payer, order, secret, tx, code, false)).terms.amount).toBe('29');
  expect((await openTerms(issuer, order, viewers[1].toHex(32), tx, code, true)).terms.asset).toBe(
    asset
  );
  await expect(
    openTerms(payer, { ...order, asset: '00'.repeat(32) + '_0' }, secret, tx, code, false)
  ).rejects.toThrow(/differ/);
  await expect(
    openTerms(payer, order, PrivateKey.fromRandom().toHex(32), tx, code, false)
  ).rejects.toThrow(/sealed/);
});
async function approvedPayment() {
  const { tx: marker, q, code } = await fixture();
  const receipt = {
    protocol: 'basket insertion',
    outputIndex: 0,
    insertionRemittance: {
      basket: assetBasket(asset, 'value'),
      customInstructions: JSON.stringify({
        version: 1,
        assetId: asset,
        senderIdentityKey: order.payer,
        derivationPrefix: 'one',
        derivationSuffix: 'two',
      }),
    },
  };
  const script = await destination(payer, undefined, order, receipt, false);
  expect(await destination(issuer, undefined, order, receipt, true)).toEqual(script);
  const value = (n) => ({
    satoshis: 1,
    lockingScript: new OneColor().lock(asset, n, Hash.hash160(Utils.toArray(order.payer, 'hex'))),
  });
  const tokens = new Transaction(1, [], [value(71n)], 0);
  marker.merklePath = MerklePath.fromCoinbaseTxidAndHeight(marker.id('hex'), 45000);
  tokens.merklePath = MerklePath.fromCoinbaseTxidAndHeight(tokens.id('hex'), 45001);
  const inputs = [marker, tokens].map((sourceTransaction) => ({
    sourceTransaction,
    sourceTXID: sourceTransaction.id('hex'),
    sourceOutputIndex: 0,
    sequence: 0xffffffff,
    unlockingScript: new UnlockingScript(),
  }));
  const tx = new Transaction(
    1,
    inputs,
    [{ satoshis: 1, lockingScript: LockingScript.fromHex(script) }, value(42n)],
    0
  );
  const signer = new PushDrop(payer).unlock(
    [2, 'epic invoice spend'],
    Utils.toBase64(Array.from(q)) + ' payer',
    order.payee,
    'all',
    false,
    1,
    marker.outputs[0].lockingScript
  );
  const raw = Uint8Array.from(tx.toBinary());
  const sig = await signer.sign(tx, 0);
  tx.inputs[0].unlockingScript = new UnlockingScript([{ op: 0 }, ...sig.chunks]);
  tx.inputs[1].unlockingScript = await new OneColor().unlock(payerKey).sign(tx, 1);
  return { tx, marker, raw, code, receipt, script, value };
}

test('one authorized spend conserves the asset and binds its exact destination and marker', async () => {
  const { tx, marker, script, value } = await approvedPayment();
  expect(checkPlan(tx, marker.id('hex'), asset, script).vin).toBe(0);
  expect(() => checkPlan(tx, marker.id('hex'), asset, '51')).toThrow(/Recipient/);
  expect(() => checkPlan(tx, '00'.repeat(32), asset, script)).toThrow();
  tx.outputs[1] = value(41n);
  expect(() => checkPlan(tx, marker.id('hex'), asset, script)).toThrow(/balance/);
});

test('a signed authorization binds the exact transaction, custody and both parties across restart', async () => {
  const { code } = await fixture();
  const id = freshInvoiceId();
  const intro = {
    ...order,
    chain: ttn,
    request: Utils.toHex([...id]),
    profile,
    amount: '29',
    viewer: key(PrivateKey.fromRandom()),
  };
  async function frame(wallet, kind, body) {
    const data = encodeCanonical(body);
    const signature = await signRecord(wallet, 'epic ttn ' + kind, id, data, 'anyone');
    return {
      [kind === 'authorization' ? 'response' : 'request']: Utils.toBase64([...data]),
      signature: Utils.toBase64([...signature]),
    };
  }
  const tx = new Transaction(
    1,
    [{ sourceTXID: '12'.repeat(32), sourceOutputIndex: 0, unlockingScript: new UnlockingScript() }],
    [{ satoshis: 1, lockingScript: LockingScript.fromHex('51') }],
    0
  );
  const raw = Uint8Array.from(tx.toBinary()),
    receipt = { outputIndex: 0 },
    sources = Uint8Array.of(1, 2);
  const fields = { code: decodeCode(code).digest, attempt: freshInvoiceId(), until: 1000 };
  const exchange = {
    introduction: await frame(payer, 'introduction', intro),
    proposal: await frame(payer, 'proposal', {
      ...fields,
      op: 'authorize',
      tx: raw,
      sources,
      receipt,
    }),
    authorization: await frame(issuer, 'authorization', {
      ...fields,
      state: 'authorized',
      plan: paymentPlan(raw, sources, receipt),
    }),
  };
  await verifyExchange(exchange, asset, code, tx, receipt);
  await expect(verifyExchange(exchange, asset, code, tx, { outputIndex: 1 })).rejects.toThrow();
  await expect(
    verifyExchange(
      {
        ...exchange,
        authorization: { ...exchange.authorization, signature: exchange.proposal.signature },
      },
      asset,
      code,
      tx,
      receipt
    )
  ).rejects.toThrow();
  tx.outputs[0].satoshis++;
  await expect(verifyExchange(exchange, asset, code, tx, receipt)).rejects.toThrow();
});

test('a missing wallet index after submission reopens only the verified original invoice', async () => {
  const { tx, code } = await fixture();
  const marker = tx.id('hex');
  const attempt = '42'.repeat(32);
  const state = { marker, attempt, code, released: true };
  const history = [
    { kind: 'signing', attempt, detail: { profile, operation: 'issue' } },
    { kind: 'signed', attempt, txid: marker, detail: { profile } },
  ];
  const submitted = { kind: 'submitted', attempt, txid: marker, detail: { profile } };
  let writes = 0;
  const client = {
    issuanceHistory: async () => history,
    publishIssued: async (input, reconcile) => {
      expect(input).toBe(code);
      if (reconcile) return marker;
      writes++;
      history.push(submitted);
      throw Error('Storage method createAction failed: Insufficient funds');
    },
    resolve: async () => ({ tx }),
    basket: { find: async () => undefined },
  };
  expect(await publishInvoice(client, state)).toEqual({ indexPending: true });
  expect(await publishInvoice(client, state)).toEqual({ indexPending: true });
  expect(writes).toBe(1);
  await expect(
    publishInvoice(
      {
        ...client,
        resolve: async () => {
          throw Error('TTN unavailable');
        },
      },
      state
    )
  ).rejects.toThrow(/TTN unavailable/);
  await expect(
    publishInvoice(
      {
        ...client,
        basket: {
          find: async () => ({
            code,
            issuerTxid: '00'.repeat(32),
            profile,
          }),
        },
      },
      state
    )
  ).rejects.toThrow(/Conflicting/);
  submitted.txid = '00'.repeat(32);
  await expect(publishInvoice(client, state)).rejects.toThrow(/Reconcile/);
  expect(writes).toBe(1);
});

test('issuer preserves failures before submission and never infers success from an error', async () => {
  for (const reason of ['Insufficient funds', 'Access denied', 'Timed out']) {
    const client = {
      issuanceHistory: async () => [],
      publishIssued: async () => {
        throw Error(reason);
      },
    };
    await expect(publishInvoice(client, {})).rejects.toThrow(reason);
  }
});

// Interrupt the receiver, using a real signed payment and synthetic one-leaf TTN proofs.
test('Check payment resumes the same signed receipt before or after a wallet commit', async () => {
  const { tx, marker, code, receipt, raw } = await approvedPayment();
  const txid = tx.id('hex');
  const beef = Utils.toBase64(tx.toAtomicBEEF());
  const point = { txid, vout: 0 };
  const roots = tx.inputs.map((input) => input.sourceTXID);
  const stored = {
    ...point,
    userId: 1,
    lockingScript: tx.outputs[0].lockingScript.toBinary(),
    basketId: 8,
    satoshis: 1,
    outputId: 42,
    spendable: false,
    spentBy: 201,
  };
  const local = {
    isActive: true,
    isEnabled: true,
    storageIdentityKey: key(PrivateKey.fromRandom()),
  };
  const storage = {
    getStores: () => [local],
    getAuth: async () => ({ userId: 1, identityKey: order.payee }),
    findOutputs: vi.fn(),
    findOutputBaskets: vi.fn(async () => [
      { basketId: 8, name: receipt.insertionRemittance.basket },
    ]),
  };
  const wallet = Object.assign(new ProtoWallet(issuerKey), {
    chain: 'ttn',
    storage,
    getNetwork: async () => ({ network: 'testnet' }),
    getHeaderForHeight: async () => ({
      header:
        '0000002022e7010e6884c1403a5e0bda1e51bc7159f88b1ae87a880d66fd1d67000000001000c5014d7c50c7a23c3210fedc2de592052ff4bbf93e14504966b9321ae2378253146bffff001d86d70c05',
    }),
  });
  const evidence = { marker: marker.id('hex'), payment: { txid, receipt, beef } };
  const epicFetch = async (_, { body }) => {
    const { tip, root } = JSON.parse(body);
    const data = tip
      ? { genesis: ttn, height: 46000 }
      : root
        ? { height: root, merkleRoot: roots[root - 45000] }
        : evidence;
    return { ok: true, json: async () => data };
  };
  const lookup = async (_, points) => ({
    type: 'output-list',
    outputs: points.map((p) => ({
      txid,
      beef: tx.toAtomicBEEF(),
      outputIndex: Number(p.split('.')[1]),
    })),
  });
  const provider = { admission: lookup, spendability: vi.fn(lookup) };
  const internalizeAction = vi.fn();
  const settlePayment = vi.fn();
  const host = {
    wallet,
    role: 'issuer',
    originator: 'local.test',
    epicFetch,
    settlePayment,
    colorWallet: { internalizeAction, listOutputs: async () => ({ outputs: [] }) },
  };
  const open = () => connectInvoice(host, provider, asset);
  let snapshot = JSON.stringify({
    order: {
      ...order,
      chain: ttn,
      profile,
      amount: '29',
      viewer: key(PrivateKey.fromRandom()),
      request: 'a0'.repeat(32),
    },
    code,
    receipt,
    marker: evidence.marker,
    stage: 'authorized',
    template: Utils.toBase64(Array.from(raw)),
  });
  vi.stubGlobal('localStorage', {
    getItem: () => snapshot,
    setItem: (_, next) => {
      snapshot = next;
    },
  });
  // Collection uses the invoice snapshot, never a new issuance journal entry.
  vi.spyOn(IndexedDbEpicStore, 'open').mockResolvedValue({});
  try {
    let credits = 0;
    storage.findOutputs.mockImplementation(async ({ partial }) => {
      expect(partial).toEqual(point);
      return credits ? [stored] : [];
    });
    internalizeAction.mockRejectedValueOnce(Error('before credit'));
    const first = await open();
    const old = await open();
    await expect(first.collect()).rejects.toThrow('before credit');
    await expect(old.collect()).rejects.toThrow('another window');
    expect((await open()).summary().stage).toBe('crediting');
    const pending = snapshot;
    expect(JSON.parse(pending)).toMatchObject({ txid, receipt, beef });
    wallet.chain = 'main';
    await expect((await open()).collect()).rejects.toThrow(/original TTN wallet/);
    wallet.chain = 'ttn';
    local.isEnabled = false;
    await expect((await open()).collect()).rejects.toThrow(/original TTN wallet/);
    local.isEnabled = true;
    const original = local.storageIdentityKey;
    local.storageIdentityKey = key(PrivateKey.fromRandom());
    await expect((await open()).collect()).rejects.toThrow(/original TTN wallet/);
    local.storageIdentityKey = original;
    for (const fault of [
      async () => {
        throw Error('history unavailable');
      },
      async () => [stored, stored],
      async () => [{ ...stored, userId: 2 }],
      async () => [{ ...stored, lockingScript: [0] }],
      async () => [{ ...stored, lockingScript: undefined }],
      async () => [{ ...stored, vout: 1 }],
      async () => [{ ...stored, basketId: 9 }],
    ]) {
      storage.findOutputs.mockImplementationOnce(fault);
      await expect((await open()).collect()).rejects.toThrow();
      expect(snapshot).toBe(pending);
    }
    storage.findOutputs.mockResolvedValueOnce([stored]).mockResolvedValueOnce([]);
    await expect((await open()).collect()).rejects.toThrow();
    storage.findOutputs
      .mockResolvedValueOnce([stored])
      .mockResolvedValueOnce([{ ...stored, userId: 2 }]);
    await expect((await open()).collect()).rejects.toThrow();
    snapshot = JSON.stringify({ ...JSON.parse(pending), txid: '11'.repeat(32) });
    await expect((await open()).collect()).rejects.toThrow();
    snapshot = pending;
    provider.spendability.mockResolvedValueOnce({ type: 'output-list', outputs: [] });
    await expect((await open()).collect()).rejects.toThrow();
    expect(internalizeAction).toHaveBeenCalledTimes(1);
    internalizeAction.mockImplementationOnce(async () => {
      credits++;
      throw Error('lost wallet response');
    });
    // The relay has removed its copy. Recheck the original signed receipt locally.
    evidence.payment = undefined;
    const sessions = await Promise.all([open(), open()]);
    const results = await Promise.allSettled(sessions.map((s) => s.collect()));
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(credits).toBe(1);
    expect(internalizeAction).toHaveBeenCalledTimes(2);
    expect(internalizeAction.mock.calls[1]).toEqual(internalizeAction.mock.calls[0]);
    // Already spent since collection. The receipt survives even though the live balance does not.
    provider.spendability.mockClear();
    settlePayment.mockRejectedValueOnce(Error('settlement interrupted'));
    await expect((await open()).collect()).rejects.toThrow('settlement interrupted');
    await (await open()).collect();
    await (await open()).collect();
    expect((await open()).summary().stage).toBe('credited');
    expect(provider.spendability).not.toHaveBeenCalled();
    expect(internalizeAction).toHaveBeenCalledTimes(2);
    expect(credits).toBe(1);
    expect(settlePayment).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test('EPIC credits an unmined payment once across interruptions on either side of the write', async () => {
  const { tx } = await approvedPayment();
  expect(tx.merklePath).toBeUndefined();
  let unprovenReads = 0;
  const txid = tx.id('hex');
  const state = { stage: 'authorized' };
  const output = {
    txid,
    outputId: 9,
    basketId: 2,
    lockingScript: tx.outputs[0].lockingScript.toBinary(),
    userId: 1,
    vout: 0,
    satoshis: 1,
    spendable: true,
  };
  let rows: (typeof output)[] = [];
  let writes = 0,
    settles = 0,
    checks = 0;
  const receipt = { outputIndex: 0, insertionRemittance: { basket: 'invoice' } };
  const storage = {
    getStores: () => [{ isEnabled: true, isActive: true, storageIdentityKey: 'local' }],
    findOutputBaskets: async () => [{ basketId: 2, name: 'invoice' }],
    getAuth: async () => ({ userId: 1, identityKey: order.payee }),
    findOutputs: async (query: { partial: unknown; txStatus?: string[] }) => {
      expect(query.partial).toEqual({ txid, vout: 0 });
      if (query.txStatus) {
        if (!query.txStatus.includes('unproven')) return [];
        unprovenReads++;
      }
      return rows;
    },
  };
  const wallet = { chain: 'ttn', storage };
  const colorWallet = {
    listOutputs: async () => {
      throw Error('Do not infer historical credit from a page of spendable outputs.');
    },
    internalizeAction: async (args: { tx: number[]; outputs: unknown[] }) => {
      expect(Transaction.fromAtomicBEEF(args.tx).toHex()).toEqual(tx.toHex());
      expect(args.outputs).toEqual([receipt]);
      writes++;
      rows = [output];
      throw Error('crash just after wallet write');
    },
  };
  let stop = true;
  const run = () =>
    creditInvoice({
      wallet,
      colorWallet,
      id: order.payee,
      tx,
      receipt,
      state: JSON.parse(JSON.stringify(state)),
      save(patch: object) {
        Object.assign(state, patch);
        if (stop) throw Error('crash before wallet write');
      },
      checkUnspent: async () => {},
      current: async () => {
        checks++;
      },
      settle: async () => {
        if (++settles === 1) throw Error('missing settlement response');
      },
    });
  await expect(run()).rejects.toThrow(/before wallet/);
  expect(writes).toBe(0);
  expect(state).toMatchObject({ stage: 'crediting', creditStarted: true, txid });
  stop = false;
  await expect(run()).rejects.toThrow(/after wallet/);
  expect(writes).toBe(1);
  await expect(run()).rejects.toThrow(/settlement/);
  await run();
  await run();
  expect(checks).toBeGreaterThan(3);
  expect(writes).toBe(1);
  expect(settles).toBe(2);
  expect(unprovenReads).toBeGreaterThan(0);
  expect(state.stage).toBe('credited');
});

test('EPIC credit stops on ambiguous evidence, a changed profile, an unrelated script or an unverified spent point', async () => {
  const { tx } = await approvedPayment();
  const txid = tx.id('hex');
  const state = { stage: 'authorized', creditStarted: true, txid };
  const row = {
    txid,
    outputId: 9,
    basketId: 2,
    lockingScript: [0],
    userId: 1,
    vout: 0,
    satoshis: 1,
    spendable: true,
  };
  let writes = 0;
  async function run(rows: unknown, identityKey = order.payee) {
    const wallet = {
      chain: 'ttn',
      storage: {
        getStores: () => [{ isEnabled: true, isActive: true, storageIdentityKey: 'local' }],
        findOutputBaskets: async () => [{ basketId: 2, name: 'invoice' }],
        getAuth: async () => ({ userId: 1, identityKey }),
        findOutputs: async () => rows,
      },
    };
    const colorWallet = {
      listOutputs: async () => ({
        outputs: [{ outpoint: txid + '.0', spendable: true, lockingScript: '00' }],
      }),
      internalizeAction: async () => {
        writes++;
      },
    };
    await creditInvoice({
      wallet,
      colorWallet,
      id: order.payee,
      tx,
      receipt: { outputIndex: 0, insertionRemittance: { basket: 'invoice' } },
      state,
      checkUnspent: async () => {},
      current: async () => {},
      save: () => {
        writes++;
      },
      settle: async () => {
        writes++;
      },
    });
  }
  for (const rows of [
    undefined,
    [row, row],
    [row],
    [{ ...row, userId: 2 }],
    [{ ...row, spentBy: 2 }],
    [{ ...row, vout: 1 }],
  ]) {
    await expect(run(rows)).rejects.toThrow(/Activity/);
  }
  await expect(run([], order.payer)).rejects.toThrow(/Activity/);
  expect(writes).toBe(0);
});

// Exercise real EPIC anchors, registration and encrypted basket writes with
// the published Wallet. All funding, storage, roots and relay replies are local.
async function issuerFixture({
  lost = 0,
  network = 1,
  storageFee = 10,
  refuse = (_leg: number): unknown => undefined,
} = {}) {
  const rows = new Map();
  const events = {
    read: async (stream, after, limit) =>
      (rows.get(stream) || []).slice(after, after + limit).map((r) => r.cipher),
    append: async (stream, previous, cipher, attempt) => {
      const list = rows.get(stream) || [];
      if (list.length !== previous) return false;
      list.push({ cipher, attempt });
      rows.set(stream, list);
      return true;
    },
    tail: async (stream, attempt) =>
      (rows.get(stream) || []).reduce(
        (last, row, i) => (!attempt || row.attempt === attempt ? i + 1 : last),
        0
      ),
  };
  vi.spyOn(IndexedDbEpicStore, 'open').mockResolvedValue(events);
  const roots = new Map(),
    activity = new Map();
  const keyDeriver = new CachedKeyDeriver(issuerKey);
  const derivationPrefix = 'BQ==',
    derivationSuffix = 'Bg==';
  const lock = new ScriptTemplateBRC29({ derivationPrefix, derivationSuffix, keyDeriver }).lock(
    issuerKey.toString(),
    order.payee
  );
  let leg = 0;
  const createAction = vi.fn(async (args) => {
    const refusal = refuse(leg + 1);
    if (refusal) throw refusal;
    const reference = Utils.toBase64([++leg, 2, 3, 4]);
    const source = new Transaction(1, [], [], leg);
    const sats = storageFee + network + (args.inputs.length ? 0 : 1);
    source.addOutput({ satoshis: sats, lockingScript: lock });
    roots.set(46000 + leg, source.id('hex'));
    source.merklePath = MerklePath.fromCoinbaseTxidAndHeight(source.id('hex'), 46000 + leg);
    const proof = new Beef();
    proof.mergeTransaction(source);
    const inputs = [];
    if (args.inputs.length) {
      const tx = Beef.fromBinary(args.inputBEEF).findAtomicTransaction(
        args.inputs[0].outpoint.txid
      );
      proof.mergeTransaction(tx);
      inputs.push({
        vin: 0,
        sourceSatoshis: 1,
        sourceTxid: tx.id('hex'),
        sourceVout: 0,
        sourceTransaction: tx.toBinary(),
        sourceLockingScript: tx.outputs[0].lockingScript.toHex(),
        providedBy: 'you',
        type: 'custom',
        ...args.inputs[0],
      });
    }
    inputs.push({
      vin: inputs.length,
      sourceSatoshis: sats,
      sourceTxid: source.id('hex'),
      sourceVout: 0,
      sourceTransaction: source.toBinary(),
      sourceLockingScript: lock.toHex(),
      senderIdentityKey: order.payee,
      providedBy: 'storage',
      type: 'P2PKH',
      derivationPrefix,
      derivationSuffix,
    });
    return {
      reference,
      derivationPrefix,
      inputBeef: proof.toBinary(),
      inputs,
      outputs: [
        { ...args.outputs[0], vout: 0, purpose: 'payment', providedBy: 'you' },
        {
          vout: 1,
          purpose: 'service-charge',
          satoshis: storageFee,
          lockingScript: lock.toHex(),
          providedBy: 'storage',
        },
      ],
    };
  });
  const processAction = vi.fn(async ({ reference, rawTx, sendWith }) => {
    if (sendWith.length) return { sendWithResults: [{ txid: sendWith[0], status: 'unproven' }] };
    const tx = Transaction.fromBinary(rawTx);
    activity.set(reference, { txid: tx.id('hex'), rawTx });
    if (lost === leg) throw Error('lost wallet reply');
    return {};
  });
  const storage = {
    _authId: { identityKey: order.payee },
    setWalletChain() {},
    createAction,
    processAction,
    abortAction: vi.fn(async () => ({ aborted: true })),
    getStores: () => [{ isActive: true, isEnabled: true, storageIdentityKey: 'local' }],
    getAuth: async () => ({ userId: 1, identityKey: order.payee }),
  };
  const wallet = new Wallet({ chain: 'ttn', keyDeriver, storage, lookupResolver: {} });
  wallet.setAdminOriginator('local.test');
  wallet.listOutputs = async () => ({ totalOutputs: 0, outputs: [] });
  wallet.getNetwork = async () => ({ network: 'testnet' });
  wallet.getHeaderForHeight = async () => ({
    header:
      '0000002022e7010e6884c1403a5e0bda1e51bc7159f88b1ae87a880d66fd1d67000000001000c5014d7c50c7a23c3210fedc2de592052ff4bbf93e14504966b9321ae2378253146bffff001d86d70c05',
  });
  const request = freshInvoiceId();
  const introduction = {
    ...order,
    chain: ttn,
    profile,
    amount: '29',
    viewer: key(PrivateKey.fromRandom()),
    request: Utils.toHex([...request]),
  };
  const data = encodeCanonical(introduction);
  const signature = await signRecord(payer, 'epic ttn introduction', request, data, 'anyone');
  let snapshot = JSON.stringify({
    stage: 'ready',
    order: introduction,
    introduction: { request: Utils.toBase64([...data]), signature: Utils.toBase64([...signature]) },
  });
  vi.stubGlobal('localStorage', {
    getItem: () => snapshot,
    setItem: (_, next) => {
      snapshot = next;
    },
  });
  let publication;
  const host = {
    role: 'issuer',
    originator: 'local.test',
    wallet,
    readIssuanceRate: vi.fn(async (): Promise<number | undefined> => 25),
    confirmIssuance: vi.fn(async () => true),
    issuanceHistory: vi.fn(async (sender, reference) => {
      expect(sender).toBe(order.payee);
      return activity.get(reference);
    }),
    epicFetch: async (path, { body }) => {
      const request = JSON.parse(body);
      if (path === '/issue') publication = request;
      const result = request.tip
        ? { genesis: ttn, height: 47000 }
        : request.root
          ? { height: request.root, merkleRoot: roots.get(request.root) }
          : publication;
      return { ok: true, json: async () => result };
    },
  };
  return { host, activity, storage, open: () => connectInvoice(host, {}, asset) };
}

test('one issuer approval covers exact setup, registration and shortcut debits', async () => {
  try {
    const f = await issuerFixture();
    const page = await f.open();
    await page.issue();
    expect(page.summary()).toMatchObject({
      stage: 'issued',
      issuanceTotal: 35,
      issuance: { setup: 12, registration: 11, shortcut: 12 },
    });
    expect(f.activity.size).toBe(3);
    expect(f.host.confirmIssuance).toHaveBeenCalledTimes(1);
    expect((await f.open()).summary().issuanceTotal).toBe(35);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test.each([1, 2])(
  'issuer recovery after wallet commit %i checks the original and never pays that leg again',
  async (lost) => {
    try {
      const f = await issuerFixture({ lost });
      const page = await f.open();
      await expect(page.issue()).rejects.toThrow();
      expect(f.activity.size).toBe(lost);
      expect(page.summary().checkingCost).toBe(lost === 1 ? 12 : 11);
      expect(f.storage.abortAction).not.toHaveBeenCalled();
      const reopened = await f.open();
      await reopened.issue();
      expect(reopened.summary()).toMatchObject({
        stage: 'issued',
        issuanceTotal: lost === 1 ? 35 : 23,
      });
      expect(reopened.summary().checkingCost).toBeUndefined();
      expect(f.storage.createAction).toHaveBeenCalledTimes(lost === 1 ? 3 : 2);
      expect(f.host.issuanceHistory).toHaveBeenCalledOnce();
      expect(f.host.confirmIssuance).toHaveBeenCalledTimes(lost === 1 ? 2 : 1);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }
);
test('issuer stops before signing at the per-action fee limit', async () => {
  try {
    const f = await issuerFixture({ storageFee: 250 });
    await expect((await f.open()).issue()).rejects.toThrow(/limit/);
    expect(f.activity.size).toBe(0);
    expect(f.storage.abortAction).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
test('shortcut limit keeps the verified registration and never reissues', async () => {
  try {
    const f = await issuerFixture({ storageFee: 190 });
    const page = await f.open();
    await page.issue();
    expect(page.summary()).toMatchObject({
      stage: 'issued',
      issuanceTotal: 383,
      indexPending: true,
    });
    expect(f.storage.abortAction).toHaveBeenCalledOnce();
    await expect((await f.open()).issue()).rejects.toThrow();
    expect(f.activity.size).toBe(2);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test('issuer recovery refuses missing and substituted history, even if a paid result was reported', async () => {
  try {
    const f = await issuerFixture({ lost: 2 });
    await expect((await f.open()).issue()).rejects.toThrow();
    const [setup, registration] = [...f.activity.values()];
    for (const result of [undefined, setup, { ...registration, txid: setup.txid }]) {
      f.host.issuanceHistory.mockResolvedValueOnce(result);
      await expect((await f.open()).issue()).rejects.toThrow(/Activity/);
    }
    expect(f.storage.createAction).toHaveBeenCalledTimes(2);
    expect(f.host.confirmIssuance).toHaveBeenCalledOnce();
    const page = await f.open();
    await page.issue();
    expect(page.summary()).toMatchObject({
      stage: 'issued',
      issuanceTotal: 23,
      indexPending: true,
    });
    expect(f.storage.createAction).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
test('issuer resumes a lost shortcut reply from Activity without a fourth action', async () => {
  try {
    const f = await issuerFixture({ lost: 3 });
    await expect((await f.open()).issue()).rejects.toThrow();
    expect(f.storage.abortAction).not.toHaveBeenCalled();
    const again = await f.open();
    await again.issue();
    expect(again.summary()).toMatchObject({ stage: 'issued', issuanceTotal: 35 });
    expect(f.storage.createAction).toHaveBeenCalledTimes(3);
    expect(f.host.confirmIssuance).toHaveBeenCalledOnce();
    expect(f.host.issuanceHistory).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
test('issuer stops if cancelled or a stale window resumes the same invoice', async () => {
  try {
    const f = await issuerFixture();
    const a = await f.open(),
      b = await f.open();
    f.host.confirmIssuance.mockResolvedValueOnce(false);
    await expect(a.issue()).rejects.toThrow(/cancelled/);
    expect(f.storage.createAction).not.toHaveBeenCalled();
    const inFlight = a.issue();
    await expect(a.issue()).rejects.toThrow(/in progress/);
    await inFlight;
    await expect(b.issue()).rejects.toThrow(/another window/);
    expect(f.storage.createAction).toHaveBeenCalledTimes(3);
    expect(f.host.confirmIssuance).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
test('issuer stops when the signed payer identity is replaced across reopen', async () => {
  try {
    const f = await issuerFixture();
    const state = JSON.parse(localStorage.getItem('invoice'));
    state.order.payer = key(PrivateKey.fromRandom());
    localStorage.setItem('invoice', JSON.stringify(state));
    await expect((await f.open()).issue()).rejects.toThrow(/request changed/);
    expect(f.host.confirmIssuance).not.toHaveBeenCalled();
    expect(f.storage.createAction).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test('local default rate exceeds the registration cap before setup or approval', async () => {
  try {
    const f = await issuerFixture();
    f.host.readIssuanceRate.mockResolvedValue(250);
    const page = await f.open();
    const message = await page.issue().catch((error) => error.message);
    expect(message).toMatch(/Registration alone costs at least (\d+) TTN sats at 250.*Nothing charged/);
    const minimum = Number(message.match(/at least (\d+)/)[1]);
    expect(minimum).toBeGreaterThan(250);
    expect(f.host.confirmIssuance).not.toHaveBeenCalled();
    expect(f.storage.createAction).not.toHaveBeenCalled();
    expect(page.summary().stage).toBe('ready');
    expect(f.activity.size).toBe(0);

    f.host.readIssuanceRate.mockResolvedValue(25);
    await page.issue();
    expect(page.summary().stage).toBe('issued');
    const script = f.storage.createAction.mock.calls[1][0].outputs[0].lockingScript;
    expect(Math.ceil((script.length / 2 / 1000) * 250)).toBeGreaterThanOrEqual(minimum);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test('no setup debit on an unknown rate or a rate change during approval', async () => {
  try {
    const f = await issuerFixture();
    const page = await f.open();
    f.host.readIssuanceRate.mockResolvedValueOnce(undefined);
    await expect(page.issue()).rejects.toThrow(/verify the active TTN fee rate/);
    expect(f.host.confirmIssuance).not.toHaveBeenCalled();
    f.host.readIssuanceRate.mockResolvedValueOnce(25).mockResolvedValueOnce(250);
    await expect(page.issue()).rejects.toThrow(/Registration alone/);
    expect(f.host.confirmIssuance).toHaveBeenCalledTimes(1);
    expect(f.storage.createAction).not.toHaveBeenCalled();
    expect(f.activity.size).toBe(0);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test('ambiguous funding reply keeps the 60-sat setup and never retries registration', async () => {
  try {
    const error = Object.assign(new sdk.WERR_INSUFFICIENT_FUNDS(479, 299), { reference: 'pending' });
    const f = await issuerFixture({ storageFee: 58, refuse: (leg) => leg === 2 && error });
    const page = await f.open();
    await expect(page.issue()).rejects.toThrow(/Check the original invoice/);
    expect(page.summary()).toMatchObject({ stage: 'issuing', issuanceTotal: 60 });
    const original = localStorage.getItem('invoice');
    const retry = await f.open();
    await expect(retry.issue()).rejects.toThrow(/Check the original invoice/);
    expect(localStorage.getItem('invoice')).toBe(original);
    expect(f.activity.size).toBe(1);
    expect(f.storage.createAction).toHaveBeenCalledTimes(2);
    expect(f.host.confirmIssuance).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test('a completed registration recovers at a high rate without another approval', async () => {
  try {
    const f = await issuerFixture({ lost: 2 });
    await expect((await f.open()).issue()).rejects.toThrow();
    f.host.readIssuanceRate.mockResolvedValue(250);
    const page = await f.open();
    await page.issue();
    expect(page.summary().stage).toBe('issued');
    expect(f.storage.createAction).toHaveBeenCalledTimes(2);
    expect(f.host.confirmIssuance).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
