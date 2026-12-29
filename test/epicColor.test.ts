import { test, expect } from 'vitest';
import {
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
test('one authorized spend conserves the asset and binds its exact destination and marker', async () => {
  const { tx: marker, q } = await fixture();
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
    lockingScript: new OneColor().lock(asset, n, Array(20).fill(2)),
  });
  const tokens = new Transaction(1, [], [value(71n)], 0);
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
  const sig = await signer.sign(tx, 0);
  tx.inputs[0].unlockingScript = new UnlockingScript([{ op: 0 }, ...sig.chunks]);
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

test('EPIC receipt resumes across both sides of the credit write and never credits twice', async () => {
  const { tx } = await fixture();
  const txid = tx.id('hex');
  const state = { stage: 'authorized' };
  const output = { txid, userId: 1, vout: 0, satoshis: 1, spendable: true };
  const visible = {
    outpoint: txid + '.0',
    spendable: true,
    lockingScript: tx.outputs[0].lockingScript.toHex(),
  };
  let rows: (typeof output)[] = [];
  let writes = 0,
    settles = 0,
    checks = 0;
  const receipt = { outputIndex: 0 };
  const storage = {
    getAuth: async () => ({ userId: 1, identityKey: order.payee }),
    findOutputs: async (query: { partial: unknown }) => {
      expect(query.partial).toEqual({ txid, vout: 0 });
      return rows;
    },
  };
  const wallet = { chain: 'ttn', storage };
  const colorWallet = {
    listOutputs: async () => ({ outputs: [visible] }),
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
  expect(state.stage).toBe('credited');
});

test('EPIC credit stops on ambiguous evidence, a changed profile, an unrelated script or a spent point', async () => {
  const { tx } = await fixture();
  const txid = tx.id('hex');
  const state = { stage: 'authorized', creditStarted: true, txid };
  const row = { txid, userId: 1, vout: 0, satoshis: 1, spendable: true };
  let writes = 0;
  async function run(rows: unknown, identityKey = order.payee) {
    const wallet = {
      chain: 'ttn',
      storage: {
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
      receipt: { outputIndex: 0 },
      state,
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
