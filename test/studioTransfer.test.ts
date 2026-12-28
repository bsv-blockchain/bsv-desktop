import { describe, expect, it, vi } from 'vitest';
import {
  Beef,
  UnlockingScript,
  Hash,
  P2PKH,
  PrivateKey,
  ProtoWallet,
  Transaction,
  Utils,
  type WalletInterface,
} from '@bsv/sdk';
import { COLOR_KEY_ID, ColorPlan, colorProtocolID } from '@bsv/color-permission-module';
import { OneColor } from '@bsv/templates';
import { studioTransfers } from '../integrations/color-ttn/studioTransfer';
import { receiptStore, recoverTransfers } from '../integrations/color-ttn/receipt';
import { buildColorConsentView } from '../src/lib/permissionModules/color/consentView';

const origin = 'studio.example';
const reference = 'local-test-ref';
const prefix = 'db'.repeat(16);
const suffix = 'cc'.repeat(16);
const key = PrivateKey.fromRandom();
const proto = new ProtoWallet(key);
const sender = key.toPublicKey().toString();
const recipient = PrivateKey.fromRandom().toPublicKey().toString();

async function fixture() {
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
    pendingSignActions: { [reference]: { tx: unsigned, dcr: { reference, inputBeef } } },
    createAction: vi.fn(),
    signAction: vi.fn(),
  }) as WalletInterface;
  const data = new Map<string, string>();
  const store = {
    keys: async () => [...data.keys()],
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
    createArgs: { labels, description: 'send tokens' },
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
  const recover = () =>
    recoverTransfers(
      wallet,
      sender,
      origin,
      { admission, submit } as any,
      receiptStore(wallet, sender, origin, store),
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
  it.each(['signed', 'lost before response', 'overlay failure'])(
    'exports the exact original private file without signing again · %s',
    async (scenario) => {
      const f = await fixture();
      await f.observe();
      await f.approve();
      const approved = buildColorConsentView(f.prompt.mock.calls[0][1]);
      expect(approved.studioTransfer).toEqual({ recipient, units: '29' });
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
    if (reason !== 'missing') await f.observe(reason === 'wrong app' ? 'other.example' : origin);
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

  it('retries a hold with the identical proof bytes without a second debit', async () => {
    const f = await fixture();
    await f.observe();
    await f.approve();
    await f.reply();
    const [key] = f.data.keys();
    const release = vi.fn();
    f.held.mockResolvedValue([f.txid]);
    const header = Buffer.concat([
      Buffer.from('00000020', 'hex'),
      Buffer.from(
        '00000000671dfd660d887ae81a8bf85971bc511eda0b5e3a40c184680e01e722',
        'hex'
      ).reverse(),
      Buffer.from(
        '37e21a32b9664950143ef9bbf42f0592e52ddcfe10323ca2c7507c4d01c50010',
        'hex'
      ).reverse(),
      ...[1796494210, 486604799, 84727686].map((n) => {
        const buf = Buffer.alloc(4);
        buf.writeUInt32LE(n);
        return buf;
      }),
    ]).toString('hex');
    Object.assign(f.wallet, {
      getNetwork: async () => ({ network: 'testnet' }),
      getHeaderForHeight: async () => ({ header }),
    });
    vi.stubGlobal('window', { electronAPI: { colorGuard: { held: f.held, release } } });
    try {
      await f.recover().retry(key);
      expect(f.submit).toHaveBeenCalledWith(expect.any(Array), f.bytes);
      expect(release).toHaveBeenCalledWith(sender, 'ttn', f.txid);
      expect(f.wallet.signAction).not.toHaveBeenCalled();
      expect(f.wallet.createAction).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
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
