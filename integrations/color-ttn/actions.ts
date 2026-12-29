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
  Beef,
  Hash,
  LockingScript,
  PublicKey,
  Transaction,
  Utils,
  type WalletInterface,
  type CreateActionResult,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import { checkSigned, checkPlainTransfer, settleTtn } from './settlement';
import { nativeTransferHost, studioHost } from './bridge';
import { PendingAdmission } from './provider';

// This release publishes SDK types through both CommonJS and ESM. Their
// private Script fields differ by declaration path, even for the same SDK.
function readValue(script: ReturnType<typeof LockingScript.fromHex>, txid: string, vout: number) {
  return readTokenOutput(script as unknown as Parameters<typeof readTokenOutput>[0], {
    txid,
    vout,
  });
}

const originator = 'color.local';
const checkpoint = '0000000091e740059e6b2fa8f44fb2f1c71a05ab16e54ed5d65a139c98c8ec45';
const identity = /^0[23][0-9a-f]{64}$/;
const asset = /^[0-9a-f]{64}_0$/;

export type Holding = { id: string; units: bigint };
export type InventoryHolding = Holding & { points: string[] };
export type Transfer = {
  id: string;
  txid: string;
  units: bigint;
  code?: string;
  pending?: PendingAdmission;
  review?: true;
  alreadyReceived?: true;
};

// Once a signer returns a review result, a second action could pay twice.
// Keep the handoff only if the signed local transaction can be verified.
export class UnverifiedReview extends Error {
  constructor() {
    super('The wallet needs transaction review. Check Activity before taking further action.');
  }
}

function verifyReview(error: unknown, script: string): CreateActionResult {
  const review = error as { name?: string; code?: string; tx?: number[]; txid?: string };
  if (review?.name !== 'WERR_REVIEW_ACTIONS' && review?.code !== 'WERR_REVIEW_ACTIONS') throw error;
  try {
    if (!review.tx || !review.txid) throw new UnverifiedReview();
    const tx = Transaction.fromAtomicBEEF(review.tx);
    if (
      tx.id('hex') !== review.txid ||
      tx.outputs[0]?.lockingScript.toHex() !== script ||
      tx.outputs[0].satoshis !== 1 ||
      !tx.inputs.length
    )
      throw new UnverifiedReview();
    checkSigned(tx);
    return { tx: review.tx, txid: review.txid };
  } catch {
    throw new UnverifiedReview();
  }
}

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

export async function holdings(wallet: WalletInterface): Promise<InventoryHolding[]> {
  const page = await wallet.listOutputs(
    {
      basket: ASSETS_SELECTOR,
      include: 'locking scripts',
      limit: 1000,
    },
    originator
  );
  if (page.totalOutputs !== page.outputs.length) throw Error('Inventory is incomplete.');
  const amounts = new Map<string, InventoryHolding>();
  for (const entry of page.outputs) {
    if (!entry.spendable || !entry.lockingScript) continue;
    const [txid, index] = entry.outpoint.split('.');
    const token = readValue(LockingScript.fromHex(entry.lockingScript), txid, Number(index));
    if (token?.role === 'value' && asset.test(token.assetId)) {
      const current = amounts.get(token.assetId) ?? { id: token.assetId, units: 0n, points: [] };
      current.units += token.amount;
      current.points.push(entry.outpoint);
      amounts.set(token.assetId, current);
    }
  }
  return Array.from(amounts.values());
}

function nonce() {
  return Utils.toHex(Array.from(crypto.getRandomValues(new Uint8Array(16))));
}

export function formatUnits(amount: bigint | string, test = false) {
  const units = BigInt(amount);
  return units.toLocaleString() + (test ? ' test ' : ' ') + (units === 1n ? 'unit' : 'units');
}

export function transferAmountError(text: string, available?: bigint) {
  if (!/^[1-9][0-9]{0,8}$/.test(text)) return 'Enter 1 to 999,999,999 whole units.';
  if (available !== undefined && BigInt(text) > available) {
    return 'You have ' + formatUnits(available) + ' available. Enter a smaller amount.';
  }
}

export function unitsFrom(text: string, available?: bigint) {
  const error = transferAmountError(text, available);
  if (error) throw Error(error);
  return BigInt(text);
}

// CPM 0.4.0 can keep the chosen inputs staged after local fee preparation
// fails. Do not clear reservations belonging to other pending payments.
export class TransferFundingError extends Error {}

// The bundled permission manager supplies a denial code. A bridge can retain
// just the message. Never dismiss a review, signed result or transport error.
export function isTransferCancellation(error: unknown): boolean {
  if (!(error instanceof Error) || 'tx' in error || 'txid' in error || 'sendWithResults' in error) return false;
  if ('code' in error && error.code !== 'ERR_PERMISSION_DENIED') return false;
  return error.name === 'ColorConsentDeclinedError' ||
    error.message.startsWith('[ColorConsentDeclinedError] ') ||
    (error.name === 'Error' && (error.message === 'Permission denied.' ||
      error.message === 'The user has denied the request for permission.'));
}

// Only the local createAction funding rejection proves nothing was signed.
// Never infer it from a timeout, review, failed submission or lost receipt.
function fundingShortfall(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return;
  const e = error as {
    message?: unknown; code?: string; name?: string; tx?: unknown; txid?: unknown;
    sendWithResults?: unknown; moreSatoshisNeeded?: unknown;
  };
  if (e.tx !== undefined || e.txid !== undefined || e.sendWithResults !== undefined) return;
  const code = e.code ?? e.name;
  if (code && code !== 'Error' && code !== 'WERR_INSUFFICIENT_FUNDS') return;
  const match = typeof e.message === 'string' && e.message.match(
    /^Storage method createAction failed: Insufficient funds in the available inputs to cover the cost of the required outputs and the transaction fee \(([1-9][0-9]*) more satoshis are needed, for a total of [1-9][0-9]*\)/
  );
  if (code !== 'WERR_INSUFFICIENT_FUNDS' && !match) return;
  const short = match ? Number(match[1]) : e.moreSatoshisNeeded;
  const amount = typeof short === 'number' && Number.isSafeInteger(short) && short > 0
    ? 'at least ' + short.toLocaleString() + ' TTN ' + (short === 1 ? 'sat' : 'sats')
    : undefined;
  return amount
    ? 'Nothing was charged. This profile needed ' + amount + ' more for fees.'
    : 'Nothing was charged. This profile needed more TTN funds for fees.';
}

export async function issueOrSend(
  wallet: WalletInterface,
  key: string,
  unitsText: string,
  send?: { holding: Holding; recipient: string },
  operator?: ColorOverlayProvider
): Promise<Transfer> {
  const units = unitsFrom(unitsText, send?.holding.units);
  const recipient = send ? send.recipient.trim() : key;
  if (!identity.test(recipient) || !PublicKey.fromString(recipient).validate()) {
    throw Error('Use the receiving wallet’s compressed identity key.');
  }
  if (send && recipient === key) throw Error('Use the other wallet’s receiving key.');
  const selector = send ? send.holding.id : ISSUE;
  const app = send && studioHost ? nativeTransferHost : originator;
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
    app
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
  let review: true | undefined;
  const result = await wallet
    .createAction(
      {
        description: send ? 'Send TTN 1Color units' : 'Issue TTN 1Color units',
        labels,
        outputs: [{ lockingScript: script, satoshis: 1, outputDescription: 'TTN 1Color value' }],
        options: { randomizeOutputs: false, acceptDelayedBroadcast: true, returnTXIDOnly: false },
      },
      app
    )
    .catch((error: unknown) => {
      if (!(error instanceof PendingAdmission)) {
        const shortfall = fundingShortfall(error);
        if (shortfall && send) {
          throw new TransferFundingError(
            shortfall + ' Top up only if needed. Quit and reopen the wallet before reviewing this transfer.'
          );
        }
        if (shortfall) throw Error(shortfall + ' Check your balance before adding funds.');
        if (
          send && error instanceof Error &&
          (error.message === 'BRC-207: insufficient spendable balance of ' + selector ||
            error.message === 'BRC-207: insufficient spendable balance') &&
          !('tx' in error || 'txid' in error || 'sendWithResults' in error) &&
          (error.name === 'Error' && !('code' in error))
        ) {
          throw Error(
            'Your wallet shows ' + formatUnits(send.holding.units) +
            ', but some may be reserved. Check Activity and refresh your balance. ' +
            'If you ran out of TTN funds for fees, quit and reopen the wallet.'
          );
        }
        review = true;
        return verifyReview(error, script);
      }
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
  if (operator && !review) {
    const id = send ? selector : txid + '_0';
    const original = pending;
    const settle = async () => {
      await checkProfile(wallet, key);
      if (original) {
        try {
          await original.retry();
        } catch {
          // A lost response or a duplicate submission can still have a
          // complete admission. Always verify it independently below.
        }
      }
      await settleTtn(key, operator, id, tx, undefined, true);
    };
    if (original) pending = new PendingAdmission(Array.from(result.tx), settle, original);
    else {
      try {
        await settle();
      } catch (cause) {
        pending = new PendingAdmission(Array.from(result.tx), settle, cause);
      }
    }
  }
  if (!send) return { id: txid + '_0', txid, units, pending, review };
  // Private test handoff. Token ownership and amount are verified using the actual transaction.
  const code = ['1color-ttn', '1', selector, txid, key, prefix, suffix, units].join(':');
  return { id: selector, txid, code, units, pending, review };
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

const receiving = new Set<string>();
const checkReceipt = 'Check this transfer in Activity. You can reopen the same code without requesting another payment.';

export async function receive(
  wallet: WalletInterface,
  key: string,
  provider: ColorOverlayProvider,
  code: string,
  settle = false,
  local?: WalletInterface
): Promise<Transfer> {
  const transfer = parseTransfer(code);
  const { id, txid, sender, prefix, suffix, units } = transfer;
  if (!settle) {
    await checkProfile(wallet, key);
    return acceptTransfer(wallet, provider, transfer);
  }

  // The raw wallet supplies authenticated, durable history and the receiving
  // key. Only the permission manager may actually credit a new payment.
  if (!local || sender === key) throw Error('Open the original local TTN receiving wallet.');
  const process = async (): Promise<Transfer> => {
    await checkProfile(wallet, key);
    await checkProfile(local, key);
    const { publicKey } = await local.getPublicKey({
      protocolID: colorProtocolID(id, prefix, suffix), keyID: COLOR_KEY_ID,
      counterparty: sender, forSelf: true,
    });
    const script = new OneColor().lock(id, units, Hash.hash160(Utils.toArray(publicKey, 'hex')));
    const { receiptHistory } = await import('./epicColor.mjs');
    const recorded = await receiptHistory(local, key, txid, assetBasket(id, 'value'), script.toBinary());
    const prior = async (): Promise<Transfer> => {
      // The credit may have committed just before an interrupted release.
      // Finish only the original guard, without another internalization.
      if ((await window.electronAPI.colorGuard.held(key, 'ttn')).includes(txid)) {
        const history = await provider.admission(id, [txid + '.0']);
        if (history.outputs.length !== 1 || history.outputs[0].outputIndex !== 0) {
          throw Error('Already received. Check Activity for the original transfer.');
        }
        const tx = Transaction.fromBEEF(history.outputs[0].beef, txid);
        if (tx.id('hex') !== txid || tx.outputs[0]?.lockingScript.toHex() !== script.toHex()) {
          throw Error('Check the original transfer in Activity.');
        }
        await settleTtn(key, provider, id, tx).catch(() => { throw Error(checkReceipt); });
      }
      return { id, txid, units, alreadyReceived: true };
    };
    if (await recorded()) return prior();
    return acceptTransfer(wallet, provider, transfer, {
      key, script: script.toHex(), recorded, prior,
    });
  };
  // Separate windows can paste the same transfer. Re-read history inside
  // the lock so only one caller reaches internalizeAction.
  const lock = 'ttn-receive:' + key + ':' + txid;
  if (receiving.has(lock)) throw Error('This wallet is checking the transfer.');
  receiving.add(lock);
  try {
    return await (typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request(lock, process)
      : process());
  } finally {
    receiving.delete(lock);
  }
}

async function acceptTransfer(
  wallet: WalletInterface,
  provider: ColorOverlayProvider,
  { id, txid, sender, prefix, suffix, units }: ReturnType<typeof parseTransfer>,
  local?: { key: string; script: string; recorded(): Promise<boolean>; prior(): Promise<Transfer> }
): Promise<Transfer> {
  const found = await provider.spendability(id, [txid + '.0']);
  if (found.outputs.length !== 1 || found.outputs[0].outputIndex !== 0) {
    throw Error('The transfer is spent or unavailable on the TTN overlay.');
  }
  const tx = Transaction.fromBEEF(found.outputs[0].beef, txid);
  const token = readValue(tx.outputs[0].lockingScript, txid, 0);
  if (
    tx.id('hex') !== txid ||
    (local && tx.outputs[0]?.lockingScript.toHex() !== local.script) ||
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
  if (local) {
    await checkProfile(wallet, local.key);
    if (await local.recorded()) return local.prior();
  }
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
  if (local) {
    if (!(await local.recorded())) throw Error('Check the original transfer in Activity.');
    await settleTtn(local.key, provider, id, tx).catch(() => { throw Error(checkReceipt); });
  }
  return { id, txid, units };
}

/** Re-present the exact signed bytes for an interrupted transfer. No createAction. */
export async function resumeHeld(
  wallet: WalletInterface,
  key: string,
  provider: ColorOverlayProvider,
  code: string,
  recipient: string,
  bytes: number[]
): Promise<Transfer> {
  const { id, txid, sender, prefix, suffix, units } = parseTransfer(code);
  if (Beef.fromBinaryStrict(bytes).atomicTxid !== txid) {
    throw Error('The signed proof does not match this transfer.');
  }
  const tx = Transaction.fromAtomicBEEF(bytes);
  await checkProfile(wallet, key);
  if (
    sender !== key ||
    tx.id('hex') !== txid ||
    !identity.test(recipient) ||
    recipient === key ||
    !PublicKey.fromString(recipient).validate()
  ) {
    throw Error('The transfer, recipient or sending wallet does not match.');
  }
  const held = await window.electronAPI.colorGuard.held(key, 'ttn');
  if (!held.includes(txid)) throw Error('This transaction is not held by the selected wallet.');
  const { publicKey } = await wallet.getPublicKey(
    {
      protocolID: colorProtocolID(id, prefix, suffix),
      keyID: COLOR_KEY_ID,
      counterparty: recipient,
      forSelf: false,
    },
    originator
  );
  const lock = new OneColor().lock(id, units, Hash.hash160(Utils.toArray(publicKey, 'hex')));
  if (tx.outputs[0]?.satoshis !== 1 || tx.outputs[0].lockingScript.toHex() !== lock.toHex()) {
    throw Error('The signed output does not match the receiving key and code.');
  }
  checkSigned(tx);
  checkPlainTransfer(tx, id);
  const topic = 'tm_color_' + id;
  // The overlay may already have received the original submission before
  // the wallet lost its response. Its full admission is required either way.
  try {
    const ack = await provider.submit([topic], [...bytes]);
    const admitted = ack[topic]?.outputsToAdmit;
    if (!checkPlainTransfer(tx, id).every((i) => admitted?.includes(i))) {
      throw Error('Incomplete admission receipt.');
    }
  } catch (cause) {
    if (!(cause instanceof PendingAdmission)) throw cause;
  }
  await settleTtn(key, provider, id, tx);
  return { id, txid, units, code };
}
