import { confirmInvoiceAsset, invoiceAsset, invoiceInventory } from '../integrations/color-ttn/invoiceAsset';
import { TtnColorAppWallet } from '../integrations/color-ttn/appWallet';
import { checkPlainTransfer, checkSigned, settleTtn } from '../integrations/color-ttn/settlement';
import { describe, expect, it, vi } from 'vitest';
import { createHostLedger, memoryStorage } from '@bsv/mandala';
import { createMandalaProfile, MANDALA_PROFILE_ID } from '@bsv/mandala/profile';
import {
  COLOR_KEY_ID,
  ColorPlan,
  assetBasket,
  colorProtocolID,
  createColorModule,
} from '@bsv/color-permission-module';
import {
  Hash,
  LockingScript,
  P2PKH,
  PrivateKey,
  ProtoWallet,
  Transaction,
  Utils,
  type CreateActionArgs,
  type InternalizeActionArgs,
  type WalletInterface,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import {
  checkedIdentity,
  issueOrSend,
  isTransferCancellation,
  transferAmountError,
  parseTransfer,
  receive,
  unitsFrom,
} from '../integrations/color-ttn/actions';
import { createColorProvider } from '../integrations/color-ttn/provider';
import {
  epicColorFetch,
  isEpicColorBridgeEnabled,
  isTtnColorBridgeEnabled,
} from '../integrations/color-ttn/bridge';

const bridge = '/color-ttn';
const id = '07'.repeat(32) + '_0';
const holding = { id, units: 100n };
const sender = new ProtoWallet(PrivateKey.fromRandom());
const recipient = new ProtoWallet(PrivateKey.fromRandom());
function little(value: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

// Public TTN header at height 44,000.
const header = Buffer.concat([
  little(536870912),
  Buffer.from('00000000671dfd660d887ae81a8bf85971bc511eda0b5e3a40c184680e01e722', 'hex').reverse(),
  Buffer.from('37e21a32b9664950143ef9bbf42f0592e52ddcfe10323ca2c7507c4d01c50010', 'hex').reverse(),
  little(1796494210),
  little(486604799),
  little(84727686),
]).toString('hex');

function wallet(proto: ProtoWallet, overrides: Partial<WalletInterface> = {}) {
  return {
    getNetwork: async () => ({ network: 'testnet' }),
    getHeaderForHeight: async () => ({ header }),
    getPublicKey: proto.getPublicKey.bind(proto),
    ...overrides,
  } as WalletInterface;
}

describe('TTN 1Color panel', () => {
  it('routes only an explicitly enabled TTN profile to the development bridge', () => {
    try {
      vi.stubEnv('VITE_COLOR_TTN', '0');
      expect(isTtnColorBridgeEnabled('ttn')).toBe(false);
      vi.stubEnv('VITE_COLOR_TTN', '1');
      expect(isTtnColorBridgeEnabled('ttn')).toBe(true);
      for (const chain of ['main', 'test', 'tstn'] as const)
        expect(isTtnColorBridgeEnabled(chain)).toBe(false);
      vi.stubEnv('DEV', false);
      expect(isTtnColorBridgeEnabled('ttn')).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('requires both test flags to expose EPIC token invoices on TTN', () => {
    try {
      vi.stubEnv('VITE_COLOR_TTN', '1');
      vi.stubEnv('VITE_EPIC_TTN', '0');
      expect(isEpicColorBridgeEnabled('ttn')).toBe(false);
      vi.stubEnv('VITE_EPIC_TTN', '1');
      expect(isEpicColorBridgeEnabled('ttn')).toBe(true);
      for (const chain of ['main', 'test', 'tstn'] as const) {
        expect(isEpicColorBridgeEnabled(chain)).toBe(false);
      }
      vi.stubEnv('VITE_COLOR_TTN', '0');
      expect(isEpicColorBridgeEnabled('ttn')).toBe(false);
      vi.stubEnv('VITE_COLOR_TTN', '1');
      vi.stubEnv('DEV', false);
      expect(isEpicColorBridgeEnabled('ttn')).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('allows only the four local EPIC invoice operations and never forwards caller headers', async () => {
    const request = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', request);
    try {
      const init = { method: 'POST', body: '{}', headers: { 'X-Irrelevant': 'discard' } };
      for (const path of [
        '/',
        '/other',
        '/submit',
        '/issue?new',
        '//example.org/issue',
        'https://example.org/issue',
      ]) {
        await expect(epicColorFetch(path, init)).rejects.toThrow(/TTN token invoice/);
      }
      await expect(epicColorFetch('/settle', { ...init, method: 'GET' })).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
      for (const path of ['/lookup', '/issue', '/settle', '/status']) {
        await epicColorFetch(path, init);
        expect(request).toHaveBeenLastCalledWith('/epic-color-ttn' + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          credentials: 'omit',
          redirect: 'error',
          signal: expect.any(AbortSignal),
        });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('validates EPIC-style BRC-207 custody with Mandala registered, including sender and recipient binding', async () => {
    const owner = PrivateKey.fromRandom();
    const ownerHash = Hash.hash160(owner.toPublicKey().encode(true));
    const color = new OneColor();
    const coins = new P2PKH();
    const source = new Transaction();
    source.addOutput({ satoshis: 1, lockingScript: color.lock(null, 100n, ownerHash) });
    source.addOutput({ satoshis: 1000, lockingScript: coins.lock(ownerHash) });
    const assetId = source.id('hex') + '_0';
    const derivationPrefix = Utils.toBase64(Array(16).fill(101));
    const derivationSuffix = Utils.toBase64(Array(16).fill(198));
    const senderIdentityKey = await checkedIdentity(wallet(sender));
    const payee = await checkedIdentity(wallet(recipient));
    const child = await sender.getPublicKey({
      protocolID: colorProtocolID(assetId, derivationPrefix, derivationSuffix),
      keyID: COLOR_KEY_ID,
      counterparty: payee,
      forSelf: false,
    });
    const tx = new Transaction();
    tx.addInput({
      sourceTransaction: source,
      sourceOutputIndex: 0,
      unlockingScriptTemplate: color.unlock(owner),
    });
    tx.addInput({
      sourceTransaction: source,
      sourceOutputIndex: 1,
      unlockingScriptTemplate: coins.unlock(owner),
    });
    tx.addOutput({
      satoshis: 1,
      lockingScript: color.lock(assetId, 29n, Hash.hash160(Utils.toArray(child.publicKey, 'hex'))),
    });
    tx.addOutput({ satoshis: 1, lockingScript: color.lock(assetId, 71n, ownerHash) });
    tx.addOutput({ satoshis: 850, lockingScript: coins.lock(ownerHash) });
    await tx.sign();

    const provider = createColorProvider(bridge, async (_path, init) => {
      const { query } = JSON.parse(String(init?.body));
      const transfer = query.type === 'color-spendability';
      const requested = transfer ? tx : source;
      expect(query.outpoints).toEqual([requested.id('hex') + '.0']);
      return Response.json({
        type: 'output-list',
        outputs: [{ outputIndex: 0, beef: requested.toBEEF() }],
      });
    });
    const data = new Map<string, string>();
    const ledger = createHostLedger(memoryStorage());
    const handler = createColorModule({
      wallet: wallet(recipient),
      provider,
      requestTokenAccess: async () => false,
      profiles: { [MANDALA_PROFILE_ID]: createMandalaProfile({ overlays: [], ledger }) },
      store: {
        get: async (key) => data.get(key),
        set: async (key, value) => {
          data.set(key, value);
        },
        delete: async (key) => {
          data.delete(key);
        },
        keys: async (prefix) => [...data.keys()].filter((key) => key.startsWith(prefix)),
      },
    });
    const receiveInvoice = (senderIdentityKey: string) =>
      handler.onRequest({
        method: 'internalizeAction',
        originator: 'color.local',
        args: {
          tx: tx.toAtomicBEEF(),
          description: 'Receive EPIC 1Color payment',
          outputs: [
            {
              outputIndex: 0,
              protocol: 'basket insertion',
              insertionRemittance: {
                basket: assetBasket(assetId, 'value'),
                customInstructions: JSON.stringify({
                  version: 1,
                  assetId,
                  senderIdentityKey,
                  derivationPrefix,
                  derivationSuffix,
                }),
              },
            },
          ],
        },
      });
    await expect(receiveInvoice(payee)).rejects.toThrow(/BRC-207/);
    await expect(receiveInvoice(senderIdentityKey)).resolves.toMatchObject({
      args: { outputs: [{ outputIndex: 0, protocol: 'basket insertion' }] },
    });
    handler.dispose();
  });

  it('requires the exact TTN network and header', async () => {
    await expect(
      checkedIdentity(
        wallet(sender, {
          getNetwork: async () => ({ network: 'mainnet' }),
        })
      )
    ).rejects.toThrow(/TTN test profile/);
    await expect(
      checkedIdentity(
        wallet(sender, {
          getHeaderForHeight: async () => ({ header: '00'.repeat(80) }),
        })
      )
    ).rejects.toThrow(/checkpoint/);
    expect(() => createColorProvider('https://example.org')).toThrow(/local/);
  });

  it('distinguishes an explicit cancelled review from payment or service errors', () => {
    const denied = () => Error('Permission denied.');
    expect(isTransferCancellation(Object.assign(denied(), { code: 'ERR_PERMISSION_DENIED' }))).toBe(true);
    expect(isTransferCancellation(denied())).toBe(true);
    expect(isTransferCancellation(Object.assign(Error(), { name: 'ColorConsentDeclinedError' }))).toBe(true);
    for (const details of [{code: 'WERR_REVIEW_ACTIONS'}, {code: 'EACCES'}, {tx: []}, {txid: 'pending'}, {sendWithResults: []}])
      expect(isTransferCancellation(Object.assign(denied(), details))).toBe(false);
    expect(isTransferCancellation(Error('Storage method failed. Permission denied.'))).toBe(false);
    expect(isTransferCancellation(Error('The service did not respond.'))).toBe(false);
  });

  it('explains a local fee shortfall without treating an uncertain send as free to repeat', async () => {
    const key = await checkedIdentity(wallet(sender));
    const target = await checkedIdentity(wallet(recipient));
    const message = 'Storage method createAction failed: Insufficient funds in the available inputs to cover ' +
      'the cost of the required outputs and the transaction fee (76 more satoshis are needed, for a total of 77), plus additional fees.';
    const request = (error: Error, send = true) =>
      issueOrSend(wallet(sender, {createAction: async () => { throw error; }}),
        key, '5', send ? { holding, recipient: target } : undefined);
    await expect(request(Error(message))).rejects.toThrow(/Check Activity.*Do not send again/);
    const typed = () => Object.assign(Error(message), {
      code: 'WERR_INSUFFICIENT_FUNDS', moreSatoshisNeeded: 76,
    });
    await expect(request(typed())).rejects.toThrow(/Nothing was charged.*76 TTN sats.*review/);
    await expect(request(Object.assign(Error(message), {
      name: 'WERR_INSUFFICIENT_FUNDS', moreSatoshisNeeded: 1,
    }), false)).rejects.toThrow(/at least 1 TTN sat /);
    for (const field of ['tx', 'txid', 'signableTransaction', 'reference', 'sendWithResults']) {
      await expect(request(Object.assign(typed(), { [field]: undefined })))
        .rejects.toThrow(/Check Activity.*Do not send again/);
    }
    await expect(request(Object.assign(Error('Storage method signAction failed: Insufficient funds'), {
      code: 'WERR_INSUFFICIENT_FUNDS',
    }))).rejects.toThrow(/Check Activity.*Do not send again/);
    for (const error of [
      Error('Insufficient funds reported after submission'),
      Object.assign(Error(message), { txid: '12'.repeat(32) }),
      Object.assign(Error(message), { code: 'WERR_BROADCAST_UNAVAILABLE' }),
      Error('Lost reply while sending'),
      Object.assign(Error('BRC-207: insufficient spendable balance of ' + id), {
        code: 'WERR_BROADCAST_UNAVAILABLE', txid: '12'.repeat(32),
      }),
    ]) {
      await expect(request(error)).rejects.toBe(error);
    }
  });

  it('gives inventory guidance when a visible token cannot be selected, without replaying the request', async () => {
    const key = await checkedIdentity(wallet(sender));
    const target = await checkedIdentity(wallet(recipient));
    const failed = vi.fn(async () => {
      throw Error('BRC-207: insufficient spendable balance of ' + id);
    });
    const request = issueOrSend(wallet(sender, {createAction: failed}), key, '5', {
      holding: { id, units: 17n }, recipient: target,
    });
    await expect(request).rejects.toThrow(/17 units.*reserved.*Activity.*refresh/);
    await expect(request).rejects.not.toThrow(/BRC-207|Nothing was charged|try again|[a-f0-9]{64}/);
    expect(failed).toHaveBeenCalledOnce();
  });

  it('rejects invalid amounts, self-payment, and insufficient balance before funding', async () => {
    expect(transferAmountError('29', 12n)).toMatch(/12 units available/);
    expect(transferAmountError('12', 12n)).toBeUndefined();
    for (const invalid of ['', '0', '-5', '03', '1.2', '1e3', '1000000000']) {
      expect(() => unitsFrom(invalid)).toThrow();
    }
    const key = await checkedIdentity(wallet(sender));
    const target = await checkedIdentity(wallet(recipient));
    await expect(
      issueOrSend(wallet(sender), key, '29', { holding, recipient: key })
    ).rejects.toThrow(/other wallet/);
    await expect(
      issueOrSend(wallet(sender), key, '101', { holding, recipient: target })
    ).rejects.toThrow(/available/);
  });

  it('builds an owned fixed issue, then a recipient-bound handoff and admission lookup', async () => {
    const txs: Transaction[] = [];
    const plans: Array<ColorPlan | undefined> = [];
    const submit = async (args: CreateActionArgs) => {
      plans.push(ColorPlan.fromLabels(args.labels));
      const tx = new Transaction();
      const output = args.outputs![0];
      tx.addOutput({
        satoshis: output.satoshis,
        lockingScript: LockingScript.fromHex(output.lockingScript),
      });
      txs.push(tx);
      return { tx: tx.toAtomicBEEF(), txid: tx.id('hex') };
    };
    const accept = vi.fn(async (_args: InternalizeActionArgs) => ({ accepted: true as const }));
    const a = wallet(sender, { createAction: submit });
    const b = wallet(recipient, { internalizeAction: accept });
    const key = await checkedIdentity(a);
    const target = await checkedIdentity(b);
    const issued = await issueOrSend(a, key, '100');
    expect(plans[0]?.operations).toEqual([{ assetId: 'ISSUE', operation: 'deploy-fixed' }]);
    expect(plans[0]?.ownedOutputs[0].senderIdentityKey).toBe(key);
    expect(issued.id).toBe(txs[0].id('hex') + '_0');
    const sent = await issueOrSend(a, key, '29', { holding, recipient: target });
    const code = sent.code!;
    const { prefix, suffix } = parseTransfer(code);
    const derived = await recipient.getPublicKey({
      protocolID: colorProtocolID(id, prefix, suffix),
      keyID: 'color',
      counterparty: key,
      forSelf: true,
    });
    const lock = new OneColor().lock(
      id,
      29n,
      Hash.hash160(Utils.toArray(derived.publicKey, 'hex'))
    );
    expect(txs[1].outputs[0].lockingScript.toHex()).toBe(lock.toHex());
    const provider = createColorProvider(bridge, async (url, init) => {
      expect(url).toBe(bridge + '/lookup');
      expect(JSON.parse(String(init?.body))).toEqual({
        service: 'ls_color_' + id,
        query: {
          type: 'color-spendability',
          version: 1,
          topic: 'tm_color_' + id,
          assetId: id,
          outpoints: [sent.txid + '.0'],
        },
      });
      return Response.json({
        type: 'output-list',
        outputs: [{ beef: txs[1].toBEEF(), outputIndex: 0 }],
      });
    });
    await expect(receive(b, target, provider, code.replace(/:29$/, ':30'))).rejects.toThrow(
      /do not match/
    );
    expect(accept).not.toHaveBeenCalled();
    await receive(b, target, provider, code);
    const insertion = accept.mock.calls[0][0].outputs[0].insertionRemittance!;
    expect(insertion.basket).toBe(assetBasket(id, 'value'));
    expect(JSON.parse(insertion.customInstructions!)).toEqual({
      version: 1,
      assetId: id,
      senderIdentityKey: key,
      derivationPrefix: prefix,
      derivationSuffix: suffix,
    });
  });
  it('retains a signed transfer across an overlay outage with no second wallet debit', async () => {
    const posts: Uint8Array[] = [];
    const provider = createColorProvider(bridge, async (url, init) => {
      expect(url).toBe(bridge + '/submit');
      posts.push(init!.body as Uint8Array);
      if (posts.length === 1) throw Error('Disconnected');
      const outputsToAdmit = posts.length === 2 ? [] : [0];
      return Response.json({ ['tm_color_' + id]: { outputsToAdmit, coinsToRetain: [] } });
    });
    const createAction = vi.fn(async (args: CreateActionArgs) => {
      const tx = new Transaction();
      tx.addOutput({
        satoshis: 1,
        lockingScript: LockingScript.fromHex(args.outputs![0].lockingScript),
      });
      const beef = tx.toAtomicBEEF();
      await provider.submit(['tm_color_' + id], beef);
      return { tx: beef, txid: tx.id('hex') };
    });
    const actor = wallet(sender, { createAction });
    const key = await checkedIdentity(actor);
    const target = await checkedIdentity(wallet(recipient));
    const transfer = await issueOrSend(actor, key, '29', { holding, recipient: target });
    expect(transfer.pending?.message).toMatch(/Disconnected/);
    expect(parseTransfer(transfer.code!).txid).toBe(transfer.txid);
    await expect(transfer.pending!.retry()).rejects.toThrow(/did not admit/);
    await transfer.pending!.retry();
    expect(createAction).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([posts[0], posts[0], posts[0]]);
  });
});

describe('TTN 1Color guard release', () => {
  function fixture() {
    const template = new OneColor();
    const keyHash = Array(20).fill(5);
    const deploy = new Transaction();
    deploy.addOutput({ satoshis: 1, lockingScript: template.lock(null, 100n, keyHash) });
    const asset = deploy.id('hex') + '_0';
    const transfer = new Transaction();
    transfer.addOutput({ satoshis: 1, lockingScript: template.lock(asset, 9n, keyHash) });
    transfer.addOutput({ satoshis: 1, lockingScript: template.lock(asset, 20n, keyHash) });
    const txid = transfer.id('hex');
    const unrelated = 'af'.repeat(32);
    const guard = {
      held: vi.fn(async () => [unrelated, txid]),
      release: vi.fn(async () => undefined),
    };
    const outputs = [0, 1].map((outputIndex) => ({ beef: transfer.toBEEF(), outputIndex }));
    const provider = createColorProvider(bridge, async (_url, init) => {
      const { query } = JSON.parse(String(init?.body));
      expect(query.type).toBe('color-admission');
      expect(query.assetId).toBe(asset);
      const requested = query.outpoints;
      if (requested[0] === deploy.id('hex') + '.0') {
        return Response.json({
          type: 'output-list',
          outputs: [{ beef: deploy.toBEEF(), outputIndex: 0 }],
        });
      }
      expect(requested).toEqual([txid + '.0', txid + '.1']);
      return Response.json({ type: 'output-list', outputs });
    });
    const run = () => settleTtn('wallet', provider, asset, transfer, guard, true);
    return { run, guard, outputs, deploy, transfer, txid, asset, unrelated };
  }

  it('waits for the monitor then releases only the matched sender hold', async () => {
    const { run, guard, txid, unrelated } = fixture();
    guard.held.mockResolvedValueOnce([unrelated]);
    vi.useFakeTimers();
    try {
      const settlement = run();
      await vi.advanceTimersByTimeAsync(1200);
      await settlement;
      expect(guard.held).toHaveBeenCalledTimes(2);
      expect(guard.release.mock.calls).toEqual([['wallet', 'ttn', txid]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the transaction held when a change output is missing and retries the same transaction', async () => {
    const { run, guard, outputs, txid } = fixture();
    const change = outputs.pop()!;
    await expect(run()).rejects.toThrow(/every 1Color output/);
    expect(guard.release).not.toHaveBeenCalled();
    outputs.push(change);
    await run();
    expect(guard.release.mock.calls).toEqual([['wallet', 'ttn', txid]]);
  });

  it('rejects wrong transaction IDs and duplicate output admissions', async () => {
    const { run, guard, outputs, deploy } = fixture();
    outputs[1] = { outputIndex: 0, beef: deploy.toBEEF() };
    await expect(run()).rejects.toThrow(/unexpected output/);
    outputs[1] = outputs[0];
    await expect(run()).rejects.toThrow(/unexpected output/);
    expect(guard.release).not.toHaveBeenCalled();
  });

  it('refuses payload-bearing deployments, a different asset, and unsigned recovery', () => {
    const { transfer } = fixture();
    expect(() => checkPlainTransfer(transfer, id)).toThrow(/ordinary/);
    expect(() => checkSigned(transfer)).toThrow(/signed/);
    const custom = new Transaction();
    custom.addOutput({
      satoshis: 1,
      lockingScript: new OneColor().lock(null, 100n, Array(20).fill(8), [123, 125]),
    });
    expect(() => checkPlainTransfer(custom, custom.id('hex') + '_0')).toThrow(/ordinary/);
  });
});

describe('external TTN 1Color wallet', () => {
  const origin = 'localhost:5184';

  async function fixture(
    mode: 'issue' | 'transfer' = 'issue',
    change: 'last' | 'first' | 'separate' = 'last'
  ) {
    const key = PrivateKey.fromRandom();
    const pkh = Hash.hash160(key.toPublicKey().encode(true));
    const coins = new P2PKH();
    const color = new OneColor();
    const funding = new Transaction();
    funding.addOutput({ satoshis: 1000, lockingScript: coins.lock(pkh) });
    const deploy = new Transaction();
    deploy.addInput({
      sourceTransaction: funding,
      sourceOutputIndex: 0,
      unlockingScriptTemplate: coins.unlock(key),
    });
    deploy.addOutput({ satoshis: 1, lockingScript: color.lock(null, 100n, pkh) });
    deploy.addOutput({ satoshis: 900, lockingScript: coins.lock(pkh) });
    await deploy.sign();
    const asset = deploy.id('hex') + '_0';
    const tx = mode === 'issue' ? deploy : new Transaction();
    let tokens = deploy;
    if (mode === 'transfer') {
      if (change === 'separate') {
        // Move only the token. The original deployment will contribute
        // ordinary change, but no token, to the final transaction.
        tokens = new Transaction();
        tokens.addInput({
          sourceTransaction: deploy,
          sourceOutputIndex: 0,
          unlockingScriptTemplate: color.unlock(key),
        });
        tokens.addOutput({ satoshis: 1, lockingScript: color.lock(asset, 100n, pkh) });
        await tokens.sign();
      }
      tx.addInput({
        sourceTransaction: tokens,
        sourceOutputIndex: 0,
        unlockingScriptTemplate: color.unlock(key),
      });
      tx.addInput({
        sourceTransaction: deploy,
        sourceOutputIndex: 1,
        unlockingScriptTemplate: coins.unlock(key),
      });
      tx.addOutput({ satoshis: 1, lockingScript: color.lock(asset, 29n, pkh) });
      tx.addOutput({ satoshis: 1, lockingScript: color.lock(asset, 71n, pkh) });
      tx.addOutput({ satoshis: 800, lockingScript: coins.lock(pkh) });
      if (change === 'first') tx.inputs.reverse();
      await tx.sign();
    }
    const selector = mode === 'issue' ? 'ISSUE' : asset;
    const args: CreateActionArgs = {
      description: 'Test asset action',
      outputs: [
        {
          satoshis: 1,
          lockingScript: tx.outputs[0].lockingScript.toHex(),
          outputDescription: 'Token',
        },
      ],
      labels: ColorPlan.toLabels({
        version: 1,
        assets: [selector],
        ownedOutputs: [],
        operations: [
          { assetId: selector, operation: mode === 'issue' ? 'deploy-fixed' : 'transfer' },
        ],
        inputPositions: [],
        changePositions: [],
        sighashTypes: [],
      }),
      options: { randomizeOutputs: false, acceptDelayedBroadcast: true, returnTXIDOnly: false },
    };
    const signed = { tx: tx.toAtomicBEEF(), txid: tx.id('hex') };
    const guard = {
      held: vi.fn(async () => ['aa'.repeat(32), signed.txid]),
      released: vi.fn(async (_key: string, _chain: string, _id: string) => false),
      release: vi.fn(async () => undefined),
    };
    const provider = createColorProvider(bridge, async (_path, init) => {
      const { query } = JSON.parse(String(init!.body));
      const transaction = [deploy, tokens, tx].find((item) =>
        query.outpoints[0].startsWith(item.id('hex') + '.')
      )!;
      return Response.json({
        type: 'output-list',
        outputs: query.outpoints.map((point: string) => ({
          beef: transaction.toBEEF(),
          outputIndex: Number(point.split('.')[1]),
        })),
      });
    });
    const active = vi.fn(() => true);
    const createAction = vi.fn<WalletInterface['createAction']>().mockResolvedValue(signed);
    const signAction = vi.fn<WalletInterface['signAction']>().mockResolvedValue(signed);
    const internalizeAction = vi
      .fn<WalletInterface['internalizeAction']>()
      .mockResolvedValue({ accepted: true });
    const getVersion = vi.fn(async () => ({ version: 'wallet-brc100-1.0.0; brc207-color=4;' }));
    const app = new TtnColorAppWallet(
      { identityKey: 'wallet', guard, provider, active },
      wallet(sender, { createAction, signAction, internalizeAction, getVersion }),
      'profile',
      () => {}
    );
    return {
      app,
      args,
      createAction,
      signAction,
      internalizeAction,
      signed,
      guard,
      provider,
      asset,
      getVersion,
      active,
    };
  }

  it('advertises exactly the active capability in a short SDK version', async () => {
    const { app, getVersion, active } = await fixture();
    const { version } = await app.getVersion({}, origin);
    expect(version).toEqual('wallet-1.0.0; brc207-color=4;');
    expect(version.length).toBeLessThanOrEqual(30);
    getVersion.mockResolvedValue({ version: 'wallet-brc100-1.0.0' });
    expect((await app.getVersion({}, origin)).version).not.toContain('brc207-color');
    active.mockReturnValue(false);
    expect((await app.getVersion({}, origin)).version).not.toContain('brc207-color');
  });

  it.each(['issue', 'transfer'] as const)(
    'releases only a matching approved %s and returns original signed bytes',
    async (mode) => {
      const { app, args, createAction, guard, signed } = await fixture(mode);
      await expect(app.createAction(args, origin)).resolves.toEqual(signed);
      expect(createAction).toHaveBeenCalledWith(args, origin);
      expect(guard.release.mock.calls).toEqual([['wallet', 'ttn', signed.txid]]);
    }
  );

  it('recognizes only a completed release of this exact issuance through the app bridge', async () => {
    const { app, args, guard, signed } = await fixture('issue');
    guard.held.mockResolvedValue(['aa'.repeat(32)]);
    guard.released.mockResolvedValue(true);
    await expect(app.createAction(args, origin)).resolves.toEqual(signed);
    expect(guard.released).toHaveBeenCalledWith('wallet', 'ttn', signed.txid);
    expect(guard.release).not.toHaveBeenCalled();
  });

  it.each(['first', 'last'] as const)(
    'releases the held token parent once before its child with the change input %s',
    async (change) => {
      const { app, args, guard, signed, asset, createAction } = await fixture('transfer', change);
      const parent = asset.slice(0, 64);
      guard.held.mockResolvedValue(['aa'.repeat(32), signed.txid, parent]);
      await expect(app.createAction(args, origin)).resolves.toEqual(signed);
      expect(createAction).toHaveBeenCalledTimes(1);
      expect(guard.release.mock.calls).toEqual([
        ['wallet', 'ttn', parent],
        ['wallet', 'ttn', signed.txid],
      ]);
    }
  );

  it('keeps every hold when a different admitted parent contributes only fee change', async () => {
    const { app, args, guard, asset, signed, createAction } = await fixture('transfer', 'separate');
    const transfer = Transaction.fromAtomicBEEF(signed.tx);
    const tokenParent = transfer.inputs[0].sourceTransaction!.id('hex');
    const feeParent = asset.slice(0, 64);
    expect(tokenParent).not.toBe(feeParent);
    guard.held.mockResolvedValue([tokenParent, feeParent, signed.txid]);
    await expect(app.createAction(args, origin)).rejects.toMatchObject({ code: 5, ...signed });
    expect(guard.release).not.toHaveBeenCalled();
    expect(createAction).toHaveBeenCalledTimes(1);
  });

  it('settles a split action only after signing the same reference and origin', async () => {
    const { app, args, createAction, guard, signed } = await fixture('transfer');
    const reference = 'YWJj';
    createAction.mockResolvedValueOnce({ signableTransaction: { reference, tx: signed.tx } });
    await app.createAction(args, origin);
    await app.signAction({ reference, spends: {} }, 'other.example');
    expect(guard.release).not.toHaveBeenCalled();
    await app.signAction({ reference, spends: {} }, origin);
    expect(guard.release.mock.calls).toEqual([['wallet', 'ttn', signed.txid]]);
  });

  it('requires wallet acceptance of the exact received color output', async () => {
    const { app, signed, asset, guard, internalizeAction } = await fixture('transfer');
    const receive: InternalizeActionArgs = {
      tx: signed.tx,
      description: 'Receive asset',
      outputs: [
        {
          outputIndex: 0,
          protocol: 'basket insertion',
          insertionRemittance: { basket: assetBasket(asset, 'value') },
        },
      ],
    };
    internalizeAction.mockRejectedValueOnce(new Error('Declined'));
    await expect(app.internalizeAction(receive, origin)).rejects.toThrow('Declined');
    expect(guard.release).not.toHaveBeenCalled();
    await app.internalizeAction(receive, origin);
    expect(guard.release.mock.calls).toEqual([['wallet', 'ttn', signed.txid]]);
  });

  it('preserves review bytes when admission fails, does not release or recreate', async () => {
    const { app, args, signed, provider, guard, createAction } = await fixture('transfer');
    provider.admission = async () => ({ type: 'output-list', outputs: [] });
    await expect(app.createAction(args, origin)).rejects.toMatchObject({ code: 5, ...signed });
    expect(guard.release).not.toHaveBeenCalled();
    expect(createAction).toHaveBeenCalledTimes(1);
  });

  it('keeps holds on denials, noSend, unrelated actions and stale profile', async () => {
    const { app, args, guard, createAction, active } = await fixture();
    createAction.mockRejectedValueOnce(new Error('Declined'));
    await expect(app.createAction(args, origin)).rejects.toThrow('Declined');
    await app.createAction({ ...args, options: { noSend: true } }, origin);
    await app.createAction({ ...args, labels: [] }, origin);
    active.mockReturnValue(false);
    await expect(app.createAction(args, origin)).rejects.toMatchObject({ code: 5 });
    expect(guard.release).not.toHaveBeenCalled();
  });
});

it('confirms a chosen invoice asset from one wallet read and current spendability', async () => {
  const txid = '11'.repeat(32);
  const other = '22'.repeat(32) + '_0';
  const outputs = [id, other, id].map((asset, index) => ({
    outpoint: txid + '.' + index,
    satoshis: 1,
    spendable: true,
    lockingScript: new OneColor().lock(asset, 20n, Array(20).fill(1)).toHex(),
  }));
  const listOutputs = vi.fn(async () => ({ totalOutputs: outputs.length, outputs }));
  const getPublicKey = vi.fn<WalletInterface['getPublicKey']>(sender.getPublicKey.bind(sender));
  const walletA = wallet(sender, { getPublicKey, listOutputs });
  const session = await invoiceInventory(walletA);
  expect(session.assets.map((item) => item.units)).toEqual([40n, 20n]);
  expect(invoiceAsset(session.assets, '')).toBeUndefined();
  const proof = (outputIndex: number) => ({ txid, outputIndex, beef: [] as number[] });
  const spendability = vi.fn(async () => ({
    type: 'output-list' as const,
    outputs: [proof(2), proof(0)],
  }));
  const provider = { spendability };
  await confirmInvoiceAsset(session, walletA, id, provider);
  expect(spendability).toHaveBeenCalledWith(id, [txid + '.0', txid + '.2']);
  await expect(confirmInvoiceAsset(session, wallet(recipient), id, provider)).rejects.toThrow(/wallet/);
  await expect(confirmInvoiceAsset({ ...session, expires: 0 }, walletA, id, provider)).rejects.toThrow(/expired/);
  expect(spendability).toHaveBeenCalledTimes(1);
  for (const points of [[proof(0)], [proof(0), proof(0)], [proof(0), proof(1)]]) {
    spendability.mockResolvedValueOnce({ type: 'output-list', outputs: points });
    await expect(confirmInvoiceAsset(session, walletA, id, provider)).rejects.toThrow(/balance/);
  }
  expect(listOutputs).toHaveBeenCalledTimes(1);
  expect(getPublicKey).toHaveBeenCalledTimes(1);
});

it('offers only this issuer’s pending receipt after spending the last unit', async () => {
  const listOutputs = async () => ({ totalOutputs: 0, outputs: [] });
  const issuer = wallet(sender, { listOutputs });
  const other = wallet(recipient, { listOutputs });
  const payee = await checkedIdentity(issuer);
  const pending = {
    stage: 'authorized', order: { payee, asset: id }, creditStarted: true, txid: 'ab'.repeat(32),
  };
  const prefix = 'epic-ttn-1color-v1/issuer/' + payee + '/';
  const store = {
    length: 2,
    key: (i: number) => prefix + (i === 0 ? '19'.repeat(32) + '_0' : id),
    getItem: (key: string) => (key === prefix + id ? JSON.stringify(pending) : '{'),
  } as unknown as Storage;
  const session = await invoiceInventory(issuer, store);
  expect(invoiceAsset(session.assets, '')).toBe(id);
  expect(session.recoveries.has(id)).toBe(true);
  const spendability = vi.fn();
  await confirmInvoiceAsset(session, issuer, id, { spendability });
  expect(spendability).not.toHaveBeenCalled();
  await expect(invoiceInventory(other, store)).rejects.toThrow(/Receive/);
  pending.stage = 'credited';
  await expect(invoiceInventory(issuer, store)).rejects.toThrow(/Receive/);
});
