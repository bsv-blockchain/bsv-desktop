import { describe, expect, it, vi } from 'vitest';
import { ColorPlan, assetBasket, colorProtocolID } from '@bsv/color-permission-module';
import {
  Hash,
  LockingScript,
  PrivateKey,
  ProtoWallet,
  Transaction,
  Utils,
  type CreateActionArgs,
  type InternalizeActionArgs,
  type WalletInterface,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import { checkedIdentity, issueOrSend, parseTransfer, receive, unitsFrom } from '../integrations/color-ttn/actions';
import { createColorProvider } from '../integrations/color-ttn/provider';
import { isTtnColorBridgeEnabled } from '../integrations/color-ttn/bridge';

const bridge = 'http://127.0.0.1:33281';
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
      for (const chain of ['main', 'test', 'tstn'] as const) expect(isTtnColorBridgeEnabled(chain)).toBe(false);
      vi.stubEnv('DEV', false);
      expect(isTtnColorBridgeEnabled('ttn')).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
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

  it('rejects invalid amounts, self-payment, and insufficient balance before funding', async () => {
    for (const invalid of ['0', '-5', '03', '1.2', '1e3', '1000000000']) {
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
