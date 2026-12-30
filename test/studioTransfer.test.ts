import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  Beef,
  MerklePath,
  UnlockingScript,
  Hash,
  LockingScript,
  P2PKH,
  PrivateKey,
  ProtoWallet,
  Transaction,
  Utils,
  type WalletInterface,
} from '@bsv/sdk';
import {
  COLOR_KEY_ID,
  ColorPlan,
  colorProtocolID,
  createColorModule,
} from '@bsv/color-permission-module';
import { OneColor } from '@bsv/templates';
import { bindIssuances, issuanceProvider, issuanceRecovery } from '../integrations/color-ttn/deployments';
import { studioTransfers } from '../integrations/color-ttn/studioTransfer';
import { receiptStore, recoverTransfers } from '../integrations/color-ttn/receipt';
import { buildColorConsentView } from '../src/lib/permissionModules/color/consentView';

import { WalletPermissionsManager } from '@bsv/wallet-toolbox-client';
import { ColorStoreService } from '../electron/colorStore';
import { createIpcColorModuleStore } from '../src/lib/permissionModules/color/store';
import { isTrialTransferHost, nativeTransferHost } from '../integrations/color-ttn/bridge';
import { PendingAdmission } from '../integrations/color-ttn/provider';
import { issueOrSend, parseTransfer } from '../integrations/color-ttn/actions';
import { forgetRememberedApprovals } from '../src/lib/pages/Dashboard/Apps/disconnectApps';

vi.mock('../electron/ttnPackage', () => ({ ttnStudioOrigin: 'https://studio.example' }));
const host = 'studio.example';
const reference = 'local-test-ref';
const prefix = 'db'.repeat(16);
const suffix = 'cc'.repeat(16);
const key = PrivateKey.fromRandom();
const proto = new ProtoWallet(key);
const sender = key.toPublicKey().toString();
const recipient = PrivateKey.fromRandom().toPublicKey().toString();

const header = Buffer.concat([
  Buffer.from('00000020', 'hex'),
  Buffer.from('00000000671dfd660d887ae81a8bf85971bc511eda0b5e3a40c184680e01e722', 'hex').reverse(),
  Buffer.from('37e21a32b9664950143ef9bbf42f0592e52ddcfe10323ca2c7507c4d01c50010', 'hex').reverse(),
  ...[1796494210, 486604799, 84727686].map((n) => {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(n);
    return buf;
  }),
]).toString('hex');

async function fixture(origin = host) {
  const owner = Hash.hash160(key.toPublicKey().encode(true));
  const color = new OneColor();
  const coin = new P2PKH();
  const source = new Transaction();
  source.addOutput({ satoshis: 1, lockingScript: color.lock(null, 100n, owner) });
  source.addOutput({ satoshis: 1000, lockingScript: coin.lock(owner) });
  const id = source.id('hex') + '_0';
  const derivation = {
    protocolID: colorProtocolID(id, prefix, suffix),
    keyID: COLOR_KEY_ID,
    counterparty: recipient,
    forSelf: false,
  };
  const derived = await proto.getPublicKey(derivation);
  const destination = color.lock(id, 29n, Hash.hash160(Utils.toArray(derived.publicKey, 'hex')));
  const tx = new Transaction();
  tx.addInput({
    sourceTransaction: source,
    sourceOutputIndex: 0,
    unlockingScriptTemplate: color.unlock(key),
  });
  tx.addInput({
    sourceTransaction: source,
    sourceOutputIndex: 1,
    unlockingScriptTemplate: coin.unlock(key),
  });
  tx.addOutput({ satoshis: 1, lockingScript: destination });
  tx.addOutput({ satoshis: 1, lockingScript: color.lock(id, 71n, owner) });
  tx.addOutput({ satoshis: 900, lockingScript: coin.lock(owner) });
  await tx.sign();
  const txid = tx.id('hex');
  const proofs = new Beef();
  proofs.mergeTransaction(source);
  const inputBeef = proofs.toBinary();
  proofs.mergeTransaction(tx);
  const bytes = proofs.toBinaryAtomic(txid);
  const unsigned = Transaction.fromAtomicBEEF(bytes);
  for (const input of unsigned.inputs) input.unlockingScript = new UnlockingScript();
  const wallet = Object.assign(Object.create(proto), {
    storage: { getStores: () => [{ isActive: true, isEnabled: true }] },
    pendingSignActions: { [reference]: { reference, tx: unsigned, amount: 100, dcr: { reference, inputBeef, outputs: [] } } },
    createAction: vi.fn(),
    signAction: vi.fn(),
  }) as WalletInterface;
  const data = new Map<string, string>();
  const store = {
    keys: async (prefix: string) => [...data.keys()].filter((key) => key.startsWith(prefix)),
    get: async (key: string) => data.get(key),
    set: vi.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    delete: vi.fn(),
  };
  const signer = studioTransfers(wallet, sender, origin, store, async () => true);
  const prompt = vi.fn(async (_app: string, _message: string) => true);
  const msg = {
    type: 'color_send',
    handoff: false,
    lockTime: 0,
    destinations: [
      {
        outputIndex: 0,
        satoshis: 1,
        lockingScript: destination.toHex(),
        assetId: id,
        role: 'value',
        amount: '29',
      },
    ],
    assets: [
      {
        assetId: id,
        operations: ['transfer'],
        outgoingAmount: '29',
        inputAmount: '100',
        keptAmount: '71',
        foreignAmount: '0',
        minted: '0',
        burned: '0',
        transferred: '100',
        authorityInputs: 0,
        foreignAuthorityInputs: 0,
        keptAuthorities: 0,
        outgoingAuthorities: 0,
      },
    ],
    satoshis: { inputs: 1001, outputs: 902, fee: 99 },
    signatures: [{ inputIndex: 0, outpoint: source.id('hex') + '.0', sighashType: 65 }],
  };
  const sign = vi.fn();
  const onResponse = vi.fn(async (r) => r);
  const hooks = signer.decorate({
    handleRequest: async (req, next) => next(req.args),
    onRequest: async (req) => {
      if (!(await signer.confirm(origin, JSON.stringify(msg), prompt))) throw Error('denied');
      sign();
      return { args: req.args };
    },
    onResponse,
  });
  const labels = ColorPlan.toLabels({
    version: 1,
    assets: [id],
    operations: [{ assetId: id, operation: 'transfer' }],
    ownedOutputs: [],
    inputPositions: [],
    changePositions: [],
    sighashTypes: [],
  });
  const action = {
    transaction: unsigned,
    reference,
    noSend: false,
    createArgs: {
      labels, description: 'send tokens',
      inputs: [{ outpoint: source.id('hex') + '.0', inputDescription: 'Original tokens' }],
      outputs: tx.outputs.slice(0, 2).map((output, index) => ({
        satoshis: output.satoshis!,
        lockingScript: output.lockingScript.toHex(),
        outputDescription: index === 0 ? 'Transfer to recipient' : 'Retained tokens',
      })),
    },
  };
  const context = { method: 'signAction', originator: origin, action };
  const observe = (app = origin) =>
    hooks.handleRequest(
      { method: 'getPublicKey', originator: app, args: derivation },
      async () => derived
    );
  const approve = () => hooks.onRequest({ ...context, args: { reference } });
  const reply = () => hooks.onResponse({ tx: bytes, txid }, context);
  const history = vi.fn(async () => ({ txid, rawTx: tx.toBinary(), broadcast: true }));
  const held = vi.fn(async (): Promise<string[]> => []);
  const admission = vi.fn(async (_id: string, points: string[]) => ({
    type: 'output-list',
    outputs: points.map((point) => ({
      outputIndex: Number(point.split('.')[1]),
      beef: (point.startsWith(txid) ? tx : source).toBEEF(),
    })),
  }));
  const submit = vi.fn(async ([topic]: string[]) => ({ [topic]: { outputsToAdmit: [0, 1] } }));
  const recover = (app = origin) =>
    recoverTransfers(
      wallet,
      sender,
      app,
      { admission, submit } as any,
      receiptStore(wallet, sender, app, store),
      history,
      { held } as any
    );
  return {
    wallet,
    signer,
    data,
    store,
    sign,
    prompt,
    bytes,
    submit,
    msg,
    observe,
    approve,
    reply,
    recover,
    history,
    held,
    onResponse,
    admission,
    txid,
    file: JSON.stringify({
      format: '1color-ttn-v1',
      id,
      prefix,
      suffix,
      sender,
      beef: Utils.toBase64(bytes),
    }),
  };
}

describe('Token Studio TTN recovery', () => {
  it.each(['changed', 'unpriced'])('refuses a %s debit before storing a receipt or signing', async reason => {
    const f = await fixture();
    const plan = (f.wallet as any).pendingSignActions[reference];
    if (reason === 'unpriced') delete plan.amount;
    else f.prompt.mockImplementationOnce(async () => { plan.amount++; return true; });
    await f.observe();
    await expect(f.approve()).rejects.toThrow();
    expect(f.store.set).not.toHaveBeenCalled();
    expect(f.sign).not.toHaveBeenCalled();
  });

  it.each(['signed', 'lost before response', 'overlay failure'])(
    'exports the exact original private file without signing again · %s',
    async (scenario) => {
      const f = await fixture();
      await f.observe();
      await f.approve();
      const approved = buildColorConsentView(f.prompt.mock.calls[0][1]);
      expect(approved.studioTransfer).toEqual({ recipient, units: '29', debit: 100, carrier: 1, storage: 0 });
      expect(approved.satoshis?.fee).toBe(99);
      expect(f.store.set.mock.invocationCallOrder[0]).toBeLessThan(
        f.sign.mock.invocationCallOrder[0]
      );
      if (scenario === 'overlay failure') {
        f.onResponse.mockRejectedValueOnce(Error('offline'));
        await expect(f.reply()).rejects.toThrow('offline');
      } else if (scenario === 'signed') await f.reply();
      for (const value of [...f.data.keys(), ...f.data.values()]) {
        for (const x of [sender, recipient, prefix, suffix, reference])
          expect(value).not.toContain(x);
      }
      const restored = await f.recover().list();
      expect(restored.unresolved).toBe(0);
      expect(restored.receipts[0]).toMatchObject({
        status: 'ready',
        txid: f.txid,
        recipient,
        units: '29',
      });
      expect(await f.recover().file(restored.receipts[0].key)).toBe(f.file);
      expect(f.wallet.signAction).not.toHaveBeenCalled();
      expect(f.wallet.createAction).not.toHaveBeenCalled();
    }
  );

  it.each([
    'missing',
    'wrong app',
    'wrong script',
    'wrong units',
    'wrong fee',
    'revoked',
    'denied',
    'disk full',
  ])('refuses signing · %s', async (reason) => {
    const f = await fixture();
    if (reason !== 'missing') await f.observe(reason === 'wrong app' ? 'other.example' : host);
    if (reason === 'wrong script') f.msg.destinations[0].lockingScript = '00';
    if (reason === 'wrong units') f.msg.destinations[0].amount = '4';
    if (reason === 'wrong fee') f.msg.satoshis.fee = 11;
    if (reason === 'revoked')
      f.prompt.mockImplementationOnce(async () => {
        f.signer.revoke();
        return true;
      });
    if (reason === 'denied') f.prompt.mockResolvedValueOnce(false);
    if (reason === 'disk full') f.store.set.mockRejectedValueOnce(Error('unavailable'));
    await expect(f.approve()).rejects.toThrow();
    expect(f.sign).not.toHaveBeenCalled();
    expect(f.data.size).toBe(0);
  });

  it.each([nativeTransferHost, host])(
    'retries a hold with the identical proof bytes without a second debit · %s',
    async (app) => {
      const f = await fixture(app);
      await f.observe();
      await f.approve();
      await f.reply();
      const [key] = f.data.keys();
      const release = vi.fn();
      f.held.mockResolvedValue([f.txid]);
      Object.assign(f.wallet, {
        getNetwork: async () => ({ network: 'testnet' }),
        getHeaderForHeight: async () => ({ header }),
      });
      vi.stubGlobal('window', { electronAPI: { colorGuard: { held: f.held, release } } });
      try {
        await expect(f.recover().code(key)).rejects.toThrow();
        await expect(f.recover().file(key)).rejects.toThrow();
        const lostResponse = new PendingAdmission(f.bytes, async () => {}, Error('offline'));
        f.submit.mockRejectedValueOnce(lostResponse);
        f.admission.mockResolvedValueOnce({ type: 'output-list', outputs: [] });
        await expect(f.recover().retry(key)).rejects.toThrow();
        expect(release).not.toHaveBeenCalled();
        if (app === host) f.submit.mockRejectedValueOnce(lostResponse);
        await f.recover().retry(key);
        expect(f.submit).toHaveBeenCalledWith(expect.any(Array), f.bytes);
        expect(release).toHaveBeenCalledWith(sender, 'ttn', f.txid);
        expect(f.wallet.signAction).not.toHaveBeenCalled();
        expect(f.wallet.createAction).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it.each([nativeTransferHost, host])(
    'separates code and file recovery after restart · %s',
    async (app) => {
      const other = app === nativeTransferHost ? host : nativeTransferHost;
      const f = await fixture(app);
      await f.observe(other);
      await expect(f.approve()).rejects.toThrow();
      await f.observe();
      await f.approve();
      f.signer.dispose();
      const [id] = f.data.keys();
      expect(await f.recover(other).list()).toEqual({ receipts: [], unresolved: 0 });
      await expect(f.recover(other).file(id)).rejects.toThrow();
      expect(await f.recover().file(id)).toBe(f.file);
      expect(parseTransfer(await f.recover().code(id))).toMatchObject({
        sender,
        prefix,
        suffix,
        txid: f.txid,
        units: 29n,
      });
      expect(f.sign).toHaveBeenCalledOnce();
      Object.assign(f.wallet, {
        storage: { getStores: () => [{ isActive: true, isEnabled: true, endpointURL: 'remote' }] },
      });
      await expect(f.recover().code(id)).rejects.toThrow();
      await expect(f.recover().file(id)).rejects.toThrow();
    }
  );

  it.each([
    ['disabled', { isActive: true, isEnabled: false }],
    ['unverified', { isActive: true }],
  ] as const)('keeps the original private while local storage is %s', async (_reason, store) => {
    const f = await fixture();
    await f.observe();
    await f.approve();
    await f.reply();
    const [id] = f.data.keys();
    const original = f.data.get(id);
    const active = { isActive: true, isEnabled: true };
    const storage = { getStores: vi.fn((): { isActive: boolean; isEnabled?: boolean }[] => [store]) };
    Object.assign(f.wallet, { storage });
    const recovery = f.recover();
    expect(await recovery.list()).toEqual({ receipts: [], unresolved: 1 });
    await expect(recovery.code(id)).rejects.toThrow();
    await expect(recovery.file(id)).rejects.toThrow();
    await expect(recovery.retry(id)).rejects.toThrow();
    expect(f.history).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.data.get(id)).toBe(original);

    // The same wallet can resume only after its local primary is verified.
    storage.getStores.mockReturnValue([active]);
    expect(await recovery.file(id)).toBe(f.file);
    expect(f.sign).toHaveBeenCalledOnce();
  });

  it('rechecks local storage after reading the original transfer', async () => {
    const f = await fixture();
    await f.observe();
    await f.approve();
    await f.reply();
    const [id] = f.data.keys();
    const active = { isActive: true, isEnabled: true };
    Object.assign(f.wallet, { storage: { getStores: () => [active] } });
    f.held.mockImplementationOnce(async () => {
      active.isEnabled = false;
      return [];
    });
    await expect(f.recover().file(id)).rejects.toThrow();
    expect(f.history).toHaveBeenCalledOnce();
    expect(f.admission).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
    active.isEnabled = true;
    expect(await f.recover().file(id)).toBe(f.file);
    expect(f.sign).toHaveBeenCalledOnce();
  });

  it('scopes disconnects and auto-pay exclusions to the exact transfer origins', () => {
    const target = new EventTarget();
    const revoked: string[] = [];
    target.addEventListener('studio-disconnect', (e) => revoked.push((e as CustomEvent).detail));
    vi.stubGlobal('window', target);
    try {
      for (const app of [host, nativeTransferHost, 'color.local', host + '.invalid']) {
        expect(isTrialTransferHost(app)).toBe([host, nativeTransferHost].includes(app));
        forgetRememberedApprovals(undefined, 'https://' + app + '/');
      }
      expect(revoked).toEqual([host, nativeTransferHost]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('recovers a native send via the published permission manager after reopening the local store', async () => {
    // Use real module-managed token custody and input signatures. Only the
    // TTN provider, local coin selection, IPC and UI are simulated.
    const root = await mkdtemp(join(tmpdir(), 'color-ttn-reload-'));
    const openStore = () =>
      createIpcColorModuleStore(sender, 'ttn', new ColorStoreService({ root }));
    const store = openStore();
    const token = new OneColor();
    const coin = new P2PKH();
    const source = new Transaction();
    const seed = {
      version: 1,
      assetId: 'ISSUE',
      senderIdentityKey: sender,
      derivationPrefix: prefix,
      derivationSuffix: suffix,
    };
    const { publicKey } = await proto.getPublicKey({
      protocolID: colorProtocolID('ISSUE', prefix, suffix),
      keyID: COLOR_KEY_ID,
      counterparty: sender,
      forSelf: true,
    });
    source.addOutput({
      satoshis: 1,
      lockingScript: token.lock(null, 100n, Hash.hash160(Utils.toArray(publicKey, 'hex'))),
    });
    source.addOutput({ satoshis: 1000, lockingScript: coin.lock(key.toAddress()) });
    const id = source.id('hex') + '_0';
    const tx = new Transaction();
    const lookup = async (_asset: string, points: string[]) => ({
      type: 'output-list' as const,
      outputs: points.map((point) => ({
        outputIndex: Number(point.split('.')[1]),
        beef: (point.startsWith(source.id('hex')) ? source : tx).toBEEF(),
      })),
    });
    const submit = vi.fn(async () => ({}));
    const provider = { admission: lookup, spendability: lookup, submit };
    const storage = { getStores: () => [{ isActive: true, isEnabled: true }] };
    const pendingSignActions = {};
    const wallet = Object.assign(Object.create(proto), {
      storage,
      pendingSignActions,
      getNetwork: async () => ({ network: 'testnet' }),
      getHeaderForHeight: async () => ({ header }),
      listOutputs: async () => ({
        totalOutputs: 1,
        BEEF: source.toBEEF(),
        outputs: [
          {
            outpoint: source.id('hex') + '.0',
            satoshis: 1,
            spendable: true,
            lockingScript: source.outputs[0].lockingScript.toHex(),
            customInstructions: JSON.stringify(seed),
            tags: ['p color ' + 'da'.repeat(32)],
          },
        ],
      }),
      createAction: vi.fn(async (args, app) => {
        expect(app).toBe(nativeTransferHost);
        expect(args.inputs[0].outpoint).toBe(source.id('hex') + '.0');
        tx.addInput({
          sourceTransaction: source,
          sourceOutputIndex: 0,
          unlockingScript: new UnlockingScript(),
        });
        tx.addInput({
          sourceTransaction: source,
          sourceOutputIndex: 1,
          unlockingScript: new UnlockingScript(),
          unlockingScriptTemplate: coin.unlock(key),
        });
        for (const output of args.outputs)
          tx.addOutput({
            satoshis: output.satoshis,
            lockingScript: LockingScript.fromHex(output.lockingScript),
          });
        tx.addOutput({ satoshis: 900, lockingScript: coin.lock(key.toAddress()) });
        Object.assign(pendingSignActions, {
          [reference]: { reference, tx, amount: 100, dcr: { reference, inputBeef: source.toBEEF(), outputs: [] } },
        });
        return { signableTransaction: { reference, tx: tx.toAtomicBEEF() } };
      }),
      signAction: vi.fn(async (args) => {
        expect(await store.keys('color.v1.local.ttn.')).toHaveLength(1);
        tx.inputs[0].unlockingScript = UnlockingScript.fromHex(args.spends[0].unlockingScript);
        tx.inputs[1].unlockingScript = await tx.inputs[1].unlockingScriptTemplate!.sign(tx, 1);
        const signed = Transaction.fromBinary(tx.toBinary());
        const proof = Beef.fromBinaryStrict(source.toBEEF());
        proof.mergeTransaction(signed);
        return { txid: signed.id('hex'), tx: proof.toBinaryAtomic(signed.id('hex')) };
      }),
    }) as WalletInterface;
    const hosted = studioTransfers(wallet, sender, host, store, async () => true);
    const native = studioTransfers(wallet, sender, nativeTransferHost, store, async () => true);
    const reviews: string[] = [];
    const mod = createColorModule({
      wallet,
      provider,
      store,
      requestTokenAccess: (app, msg) =>
        native.confirm(app, msg, async (origin, review) => {
          expect(origin).toBe(nativeTransferHost);
          if (JSON.parse(review).type === 'color_send') reviews.push(review);
          return true;
        }),
    });
    const manager = new WalletPermissionsManager(wallet, 'admin.example', {
      encryptWalletMetadata: false,
      permissionModules: { color: native.decorate(hosted.decorate(mod)) },
    });
    vi.spyOn(manager, 'ensureSpendingAuthorization').mockResolvedValue(true);
    vi.spyOn(manager, 'ensureProtocolPermission').mockResolvedValue(true);
    try {
      const sent = await issueOrSend(manager, sender, '29', {
        recipient,
        holding: { id, units: 100n },
      });
      expect(reviews).toHaveLength(1);
      expect(buildColorConsentView(reviews[0]).studioTransfer).toEqual({ recipient, units: '29', debit: 100, carrier: 1, storage: 0 });
      const signed = vi.mocked(wallet.signAction).mock.results[0];
      const signedBytes = (await signed.value).tx;
      expect(submit).toHaveBeenCalledWith(['tm_color_' + id], signedBytes);
      native.dispose();
      hosted.dispose();
      // Start fresh with the same wallet identity and no cached action.
      const reopened = Object.assign(new ProtoWallet(key), {
        storage,
      }) as unknown as WalletInterface;
      let completed = false;
      const callMethod = vi.fn(async (identity, chain, method, [args]) => {
        expect([identity, chain]).toEqual([sender, 'ttn']);
        if (method === 'findTransactions') {
          expect(args.partial).toEqual({ reference });
          return {
            success: true,
            result: [
              {
                reference,
                txid: sent.txid,
                isOutgoing: true,
                status: completed ? 'completed' : 'unproven',
              },
            ],
          };
        }
        expect(method).toBe(completed ? 'findProvenTxs' : 'findProvenTxReqs');
        expect(args.partial).toEqual({ txid: sent.txid });
        return {
          success: true,
          result: [
            {
              txid: sent.txid,
              rawTx: tx.toBinary(),
              status: completed ? undefined : 'unconfirmed',
            },
          ],
        };
      });
      vi.stubGlobal('window', {
        electronAPI: { storage: { callMethod }, colorGuard: { held: async () => [] } },
      });
      const recovery = recoverTransfers(
        reopened,
        sender,
        nativeTransferHost,
        provider as any,
        receiptStore(reopened, sender, nativeTransferHost, openStore())
      );
      const list = await recovery.list();
      expect(list.unresolved).toBe(0);
      expect(list.receipts).toHaveLength(1);
      const entry = list.receipts[0];
      expect(await recovery.code(entry.key)).toBe(sent.code);
      completed = true;
      expect(JSON.parse(await recovery.file(entry.key)).beef).toBe(Utils.toBase64(signedBytes));
      expect(wallet.createAction).toHaveBeenCalledOnce();
      expect(wallet.signAction).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      mod.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses held, unbroadcast, wrong-source and corrupted evidence', async () => {
    const f = await fixture();
    await f.observe();
    await f.approve();
    await f.reply();
    const [key] = f.data.keys();
    f.held.mockResolvedValueOnce([f.txid]);
    await expect(f.recover().file(key)).rejects.toThrow();
    f.history.mockResolvedValueOnce({ ...(await f.history()), broadcast: false });
    await expect(f.recover().file(key)).rejects.toThrow();
    f.history.mockResolvedValueOnce({ ...(await f.history()), txid: '00'.repeat(32) });
    await expect(f.recover().file(key)).rejects.toThrow();
    f.admission.mockResolvedValueOnce({ type: 'output-list', outputs: [] });
    await expect(f.recover().file(key)).rejects.toThrow();
    f.data.set(key, 'altered');
    expect(await f.recover().list()).toEqual({ receipts: [], unresolved: 1 });
  });
});

describe('TTN original issuance', () => {
  it.each([
    'missing input proof',
    'unproven subject',
    'mined subject',
    'Studio, interrupted release',
    'Studio, lost release response',
    'post-broadcast ARC lag',
    'interrupted after credit',
    'profile switch during spendability',
    'changed charges',
  ])('finishes a signed deployment after restart exactly once with %s', async (kind) => {
    const root = await mkdtemp(join(tmpdir(), 'color-recover-issue-'));
    const openStore = () =>
      createIpcColorModuleStore(sender, 'ttn', new ColorStoreService({ root }));
    const coin = new P2PKH();
    const funding = new Transaction();
    funding.addOutput({ satoshis: 12, lockingScript: coin.lock(key.toAddress()) });
    const tx = new Transaction();
    const studio = kind.startsWith('Studio');
    const mined = kind === 'mined subject';
    const proven = (subject: Transaction) => {
      const txid = subject.id('hex');
      const bump = MerklePath.fromCoinbaseTxidAndHeight(txid, 44100);
      return {
        txid,
        rawTx: subject.toBinary(),
        merklePath: bump.toBinary(),
        height: bump.blockHeight,
        merkleRoot: bump.computeRoot(txid),
      };
    };
    let corrupt = false;
    let custody = '';
    let foreign = false;
    const history = vi.fn(
      async (
        identity,
        chain,
        method,
        [
          {
            partial: { txid },
          },
        ],
      ) => {
        expect([identity, chain]).toEqual([sender, 'ttn']);
        const subject = txid === tx.id('hex');
        expect(subject || txid === funding.id('hex')).toBe(true);
        if (method === 'findOutputs') {
          expect(subject).toBe(true);
          return { success: true, result: [{
            txid, vout: 0, spendable: true, satoshis: 1,
            customInstructions: foreign ? 'corrupt' : custody,
            lockingScript: tx.outputs[0].lockingScript.toBinary(),
          }] };
        }
        const status = mined ? 'completed' : kind === 'unproven subject' ? 'unproven' : 'nosend';
        const action = { txid, isOutgoing: true, status };
        const result =
          method === 'findTransactions'
            ? [action]
            : method === 'findProvenTxs'
              ? subject
                ? mined
                  ? [proven(tx)]
                  : []
                : [{ ...proven(funding), ...(corrupt && { merkleRoot: '00'.repeat(32) }) }]
              : [{ ...action, rawTx: tx.toBinary(), inputBEEF: new Beef().toBinary() }];
        return { success: true, result };
      },
    );
    vi.stubGlobal('window', { electronAPI: { storage: { callMethod: history } } });
    let accepted = false;
    let available: number[] = [];
    let filed = '';
    let held = true;
    let denyRelease = kind === 'Studio, interrupted release';
    let spendable = kind !== 'post-broadcast ARC lag';
    let switchProfile = kind === 'profile switch during spendability';
    let local = true;
    const localCheck = async () => local;
    const guard = {
      held: async () => (held ? [tx.id('hex')] : []),
      released: async (_who, _chain, id) => !held && id === tx.id('hex'),
      release: vi.fn(async (who, network, id) => {
        expect([who, network, id]).toEqual([sender, 'ttn', tx.id('hex')]);
        if (denyRelease) throw Error('Interrupted before release');
        held = false;
        if (kind === 'Studio, lost release response') throw Error('Lost release response');
      }),
    };
    const lookup = async () => ({
      type: 'output-list' as const,
      outputs: accepted ? [{ outputIndex: 0, beef: available }] : [],
    });
    const submit = vi.fn(async (topics, beef) => {
      expect(topics).toEqual(['tm_color']);
      const original = Transaction.fromAtomicBEEF(beef);
      expect(original.toHex()).toBe(tx.toHex());
      expect(original.merklePath).toBeUndefined();
      expect(original.inputs[0].sourceTransaction?.merklePath?.blockHeight).toBe(44100);
      expect(Beef.fromBinaryStrict(beef).isValid(false)).toBe(true);
      if (!accepted && !available.length) {
        available = beef;
        throw Error('offline');
      }
      expect(beef).toEqual(available);
      accepted = true;
      return {};
    });
    const provider = issuanceProvider(
      sender,
      { admission: lookup, spendability: async () => {
        if (held || !spendable) return { type: 'output-list', outputs: [] };
        if (switchProfile) local = false;
        return lookup();
      }, submit },
      localCheck,
    );
    const pendingSignActions = {};
    const wallet = Object.assign(Object.create(proto), {
      pendingSignActions,
      getNetwork: async () => ({ network: 'testnet' }),
      getHeaderForHeight: async () => ({ header }),
      listOutputs: async () => ({
        totalOutputs: filed ? 1 : 0,
        outputs: filed
          ? [
              {
                outpoint: tx.id('hex') + '.0',
                satoshis: 1,
                spendable: true,
                lockingScript: tx.outputs[0].lockingScript.toHex(),
                customInstructions: filed,
              },
            ]
          : [],
      }),
      listActions: async () => ({ actions: [], totalActions: 0 }),
      internalizeAction: vi.fn(async (args) => {
        expect(held).toBe(false);
        expect(spendable).toBe(true);
        filed = args.outputs[0].insertionRemittance.customInstructions;
        if (kind === 'interrupted after credit') throw Error('Lost credit reply');
        return { accepted: true };
      }),
      createAction: vi.fn(async (args) => {
        custody = args.outputs[0].customInstructions;
        tx.addInput({
          sourceTransaction: funding,
          sourceOutputIndex: 0,
          unlockingScript: new UnlockingScript(),
          unlockingScriptTemplate: coin.unlock(key),
        });
        tx.addOutput({
          satoshis: 1,
          lockingScript: LockingScript.fromHex(args.outputs[0].lockingScript),
        });
        tx.addOutput({ satoshis: 10, lockingScript: coin.lock(key.toAddress()) });
        Object.assign(pendingSignActions, {
          [reference]: {
            reference,
            tx,
            amount: 12,
            dcr: {
              reference,
              inputBeef: funding.toBEEF(),
              outputs: [
                {
                  providedBy: 'storage',
                  purpose: 'storage-commission',
                  satoshis: 10,
                  vout: 1,
                  lockingScript: tx.outputs[1].lockingScript.toHex(),
                },
              ],
            },
          },
        });
        return { signableTransaction: { reference, tx: tx.toAtomicBEEF() } };
      }),
      signAction: vi.fn(async () => {
        tx.inputs[0].unlockingScript = await tx.inputs[0].unlockingScriptTemplate!.sign(tx, 0);
        const signed = Transaction.fromBinary(tx.toBinary());
        if (mined) signed.merklePath = MerklePath.fromBinary(proven(tx).merklePath);
        return { txid: signed.id('hex'), tx: signed.toAtomicBEEF(true) };
      }),
    }) as WalletInterface;
    const approvals: string[] = [];
    function open() {
      const mod = createColorModule({
        wallet,
        provider,
        store: openStore(),
        requestTokenAccess: (app, msg) =>
          host.confirm(app, msg, async (_app, review) => {
            expect(app).toBe(studio ? 'studio.example' : 'color.local');
            approvals.push(review);
            if (kind === 'changed charges') pendingSignActions[reference].amount++;
            return true;
          }),
      });
      const host = bindIssuances(wallet, sender, mod, provider, localCheck, guard);
      const manager = new WalletPermissionsManager(wallet, 'admin.example', {
        encryptWalletMetadata: false,
        permissionModules: { color: host.decorate(mod) },
      });
      vi.spyOn(manager, 'ensureSpendingAuthorization').mockResolvedValue(true);
      vi.spyOn(manager, 'ensureProtocolPermission').mockResolvedValue(true);
      // The Studio adapter passes its pinned origin to the same permission manager.
      const client = !studio
        ? manager
        : new Proxy(manager, {
            get(target, property) {
              if (property === 'getPublicKey')
                return (args: Parameters<typeof target.getPublicKey>[0]) => target.getPublicKey(args, 'studio.example');
              if (property === 'createAction')
                return (args: Parameters<typeof target.createAction>[0]) => target.createAction(args, 'studio.example');
              const original = Reflect.get(target, property);
              return typeof original === 'function' ? original.bind(target) : original;
            },
          });
      return {
        manager: client,
        recovery: issuanceRecovery(wallet)!,
        close() {
          host.dispose();
          mod.dispose();
        },
      };
    }
    const before = open();
    try {
      if (kind === 'changed charges') {
        await expect(issueOrSend(before.manager, sender, '100')).rejects.toThrow();
        expect(approvals).toHaveLength(1);
        expect(wallet.signAction).not.toHaveBeenCalled();
        expect(submit).not.toHaveBeenCalled();
        return;
      }
      await expect(issueOrSend(before.manager, sender, '100')).rejects.toThrow('Issuance signed');
      expect(submit).toHaveBeenCalledOnce();
      expect(available.length).toBeGreaterThan(0);
      const id = tx.id('hex');
      expect(await before.recovery.pending()).toEqual([id]);
      const sealed = await openStore().get('color.v1.issuance.' + sender + '.' + id);
      expect(sealed).toBeTruthy();
      expect(sealed).not.toContain(reference);
      before.close();
      const reopened = open();
      try {
        await expect(before.recovery.finish(id)).rejects.toThrow();
        await expect(issueOrSend(reopened.manager, sender, '100')).rejects.toThrow(
          'Issuance signed',
        );
        expect(await reopened.recovery.pending()).toEqual([id]);
        await expect(reopened.recovery.finish('ac'.repeat(32))).rejects.toThrow();
        local = false;
        await expect(reopened.recovery.finish(id)).rejects.toThrow();
        local = true;
        corrupt = true;
        await expect(reopened.recovery.finish(id)).rejects.toThrow();
        corrupt = false;
        foreign = true;
        await expect(reopened.recovery.finish(id)).rejects.toThrow();
        foreign = false;
        expect(guard.release).not.toHaveBeenCalled();
        expect(wallet.internalizeAction).not.toHaveBeenCalled();
        const finish = reopened.recovery.finish(id);
        await expect(reopened.recovery.finish(id)).rejects.toThrow();
        if (studio || !spendable || switchProfile || kind === 'interrupted after credit') {
          await expect(finish).rejects.toThrow();
          if (switchProfile) {
            expect(local).toBe(false);
            await expect(reopened.recovery.pending()).rejects.toThrow();
            switchProfile = false;
            local = true;
          }
          expect(await reopened.recovery.pending()).toEqual([id]);
          expect(held).toBe(denyRelease);
          if (kind !== 'interrupted after credit') expect(wallet.internalizeAction).not.toHaveBeenCalled();
          reopened.close();
          denyRelease = false;
          spendable = true;
          const third = open();
          try {
            await expect(issueOrSend(third.manager, sender, '100')).rejects.toThrow('Issuance signed');
            const inventory = [{ id: id + '_0', units: 100n, points: [id + '.0'] }];
            expect(await third.recovery.pending(inventory)).toEqual([id]);
            await expect(third.recovery.finish(id)).resolves.toMatchObject({
              txid: id,
              units: 100n,
            });
            expect(await third.recovery.pending(inventory)).toEqual([]);
          } finally {
            third.close();
          }
        } else {
          await expect(finish).resolves.toMatchObject({ txid: id, units: 100n });
          expect(await reopened.recovery.pending()).toEqual([]);
        }
        await expect(reopened.recovery.finish(id)).rejects.toThrow();
        expect(approvals).toHaveLength(1);
        expect(buildColorConsentView(approvals[0]).issuanceCost).toEqual({
          storage: 10,
          debit: 12,
        });
        const changed = JSON.parse(approvals[0]);
        changed.issuanceCost.debit--;
        expect(() => buildColorConsentView(JSON.stringify(changed))).toThrow();
        expect(wallet.createAction).toHaveBeenCalledOnce();
        expect(wallet.signAction).toHaveBeenCalledOnce();
        expect(submit).toHaveBeenCalledTimes(2);
        expect(wallet.internalizeAction).toHaveBeenCalledOnce();
        expect(guard.release).toHaveBeenCalledTimes(kind === 'Studio, interrupted release' ? 2 : 1);
      } finally {
        reopened.close();
      }
    } finally {
      before.close();
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  });
});
