import {
  ASSETS_SELECTOR,
  COLOR_KEY_ID,
  ColorPlan,
  ISSUE,
  assetBasket,
  colorProtocolID,
  readTokenOutput,
  type ColorOverlayProvider,
} from '@bsv/color-permission-module';
import {
  Hash,
  LockingScript,
  PublicKey,
  Transaction,
  Utils,
  type WalletInterface,
  type CreateActionResult,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import { PendingAdmission } from './provider';

// This release publishes SDK types through both CommonJS and ESM. Their
// private Script fields differ by declaration path, even for the same SDK.
function readValue(script: ReturnType<typeof LockingScript.fromHex>, txid: string, vout: number) {
  return readTokenOutput(script as unknown as Parameters<typeof readTokenOutput>[0], { txid, vout });
}

const originator = 'color.local';
const checkpoint = '0000000091e740059e6b2fa8f44fb2f1c71a05ab16e54ed5d65a139c98c8ec45';
const identity = /^0[23][0-9a-f]{64}$/;
const asset = /^[0-9a-f]{64}_0$/;

export type Holding = { id: string; units: bigint };
export type Transfer = {
  id: string;
  txid: string;
  units: bigint;
  code?: string;
  pending?: PendingAdmission;
};

export async function checkedIdentity(wallet: WalletInterface) {
  const { network } = await wallet.getNetwork({}, originator);
  if (network !== 'testnet') throw Error('Switch to a TTN test profile.');
  const { header } = await wallet.getHeaderForHeight({ height: 44000 }, originator);
  if (
    !/^[0-9a-f]{160}$/i.test(header) ||
    Utils.toHex(Hash.hash256(Utils.toArray(header, 'hex')).reverse()) !== checkpoint
  ) {
    throw Error('This profile could not verify the TTN checkpoint.');
  }
  return (await wallet.getPublicKey({ identityKey: true }, originator)).publicKey;
}

async function checkProfile(wallet: WalletInterface, key: string) {
  if ((await checkedIdentity(wallet)) !== key)
    throw Error('Profile changed. Reconnect the test wallet.');
}

export async function holdings(wallet: WalletInterface): Promise<Holding[]> {
  const page = await wallet.listOutputs(
    {
      basket: ASSETS_SELECTOR,
      include: 'locking scripts',
      limit: 1000,
    },
    originator
  );
  if (page.totalOutputs !== page.outputs.length) throw Error('Inventory is incomplete.');
  const amounts = new Map<string, bigint>();
  for (const entry of page.outputs) {
    if (!entry.spendable || !entry.lockingScript) continue;
    const [txid, index] = entry.outpoint.split('.');
    const token = readValue(LockingScript.fromHex(entry.lockingScript), txid, Number(index));
    if (token?.role === 'value' && asset.test(token.assetId)) {
      amounts.set(token.assetId, (amounts.get(token.assetId) ?? 0n) + token.amount);
    }
  }
  return Array.from(amounts, ([id, units]) => ({ id, units }));
}

function nonce() {
  return Utils.toHex(Array.from(crypto.getRandomValues(new Uint8Array(16))));
}

export function unitsFrom(text: string) {
  if (!/^[1-9][0-9]{0,8}$/.test(text)) throw Error('Enter 1 to 999,999,999 whole units.');
  return BigInt(text);
}

export async function issueOrSend(
  wallet: WalletInterface,
  key: string,
  unitsText: string,
  send?: { holding: Holding; recipient: string }
): Promise<Transfer> {
  const units = unitsFrom(unitsText);
  const recipient = send ? send.recipient.trim() : key;
  if (!identity.test(recipient) || !PublicKey.fromString(recipient).validate()) {
    throw Error('Use the receiving wallet’s compressed identity key.');
  }
  if (send && recipient === key) throw Error('Use the other wallet’s receiving key.');
  if (send && units > send.holding.units) throw Error('This amount exceeds the available balance.');
  const selector = send ? send.holding.id : ISSUE;
  await checkProfile(wallet, key);
  const prefix = nonce();
  const suffix = nonce();
  const { publicKey } = await wallet.getPublicKey(
    {
      protocolID: colorProtocolID(selector, prefix, suffix),
      keyID: COLOR_KEY_ID,
      counterparty: recipient,
      forSelf: !send,
    },
    originator
  );
  const hash = Hash.hash160(Utils.toArray(publicKey, 'hex'));
  const script = new OneColor().lock(send ? selector : null, units, hash).toHex();
  const labels = ColorPlan.toLabels({
    version: 1,
    assets: [selector],
    ownedOutputs: send
      ? []
      : [
          {
            outputIndex: 0,
            assetId: ISSUE,
            derivationPrefix: prefix,
            derivationSuffix: suffix,
            senderIdentityKey: key,
          },
        ],
    operations: [{ assetId: selector, operation: send ? 'transfer' : 'deploy-fixed' }],
    inputPositions: [],
    changePositions: [],
    sighashTypes: [],
  });
  let pending: PendingAdmission | undefined;
  const result = await wallet
    .createAction(
      {
        description: send ? 'Send TTN 1Color units' : 'Issue TTN 1Color units',
        labels,
        outputs: [{ lockingScript: script, satoshis: 1, outputDescription: 'TTN 1Color value' }],
        options: { randomizeOutputs: false, acceptDelayedBroadcast: false, returnTXIDOnly: false },
      },
      originator
    )
    .catch((error: unknown) => {
      if (!(error instanceof PendingAdmission)) throw error;
      pending = error;
      return { tx: error.beef } as CreateActionResult;
    });
  if (!result.tx) throw Error('Missing signed transaction. Check Activity before retrying.');
  const tx = Transaction.fromAtomicBEEF(result.tx);
  const txid = tx.id('hex');
  if (
    (result.txid && result.txid !== txid) ||
    tx.outputs[0]?.lockingScript.toHex() !== script ||
    tx.outputs[0].satoshis !== 1
  )
    throw Error('Wallet returned a different transaction. Check Activity.');
  if (!send) return { id: txid + '_0', txid, units, pending };
  // Private test handoff. Token ownership and amount are verified using the actual transaction.
  const code = ['1color-ttn', '1', selector, txid, key, prefix, suffix, units].join(':');
  return { id: selector, txid, code, units, pending };
}

export function parseTransfer(text: string) {
  const fields = text.trim().split(':');
  const [network, version, id, txid, sender, prefix, suffix, amount] = fields;
  if (
    fields.length !== 8 ||
    network !== '1color-ttn' ||
    version !== '1' ||
    !asset.test(id) ||
    !/^[0-9a-f]{64}$/.test(txid) ||
    !identity.test(sender) ||
    ![prefix, suffix].every((n) => /^[0-9a-f]{32}$/.test(n))
  ) {
    throw Error('Paste the full TTN transfer code.');
  }
  return { id, txid, sender, prefix, suffix, units: unitsFrom(amount) };
}

export async function receive(
  wallet: WalletInterface,
  key: string,
  provider: ColorOverlayProvider,
  code: string
): Promise<Transfer> {
  const { id, txid, sender, prefix, suffix, units } = parseTransfer(code);
  await checkProfile(wallet, key);
  const found = await provider.spendability(id, [txid + '.0']);
  if (found.outputs.length !== 1 || found.outputs[0].outputIndex !== 0) {
    throw Error('The transfer is spent or unavailable on the TTN overlay.');
  }
  const tx = Transaction.fromBEEF(found.outputs[0].beef, txid);
  const token = readValue(tx.outputs[0].lockingScript, txid, 0);
  if (
    tx.id('hex') !== txid ||
    token?.assetId !== id ||
    token.deploy ||
    token.role !== 'value' ||
    token.amount !== units
  )
    throw Error('The transfer details do not match.');
  const customInstructions = JSON.stringify({
    version: 1,
    assetId: id,
    derivationPrefix: prefix,
    derivationSuffix: suffix,
    senderIdentityKey: sender,
  });
  const result = await wallet.internalizeAction(
    {
      tx: tx.toAtomicBEEF(),
      description: 'Receive TTN 1Color units',
      outputs: [
        {
          outputIndex: 0,
          protocol: 'basket insertion',
          insertionRemittance: { basket: assetBasket(id, 'value'), customInstructions },
        },
      ],
    },
    originator
  );
  if (!result.accepted) throw Error('The wallet did not accept this transfer.');
  return { id, txid, units };
}
