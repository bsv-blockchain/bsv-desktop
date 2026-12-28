import {
  COLOR_KEY_ID,
  colorProtocolID,
  type ColorOverlayProvider,
} from '@bsv/color-permission-module';
import {
  Beef,
  Hash,
  PublicKey,
  Transaction,
  UnlockingScript,
  Utils,
  type WalletInterface,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import {
  createIpcColorModuleStore,
  type ColorModuleStoreLike,
} from '../../src/lib/permissionModules/color/store';
import { checkPlainTransfer, checkSigned, verifyTtnAdmission } from './settlement';
import { resumeHeld } from './actions';

const prefix = 'color.v1.studio.ttn.';
const walletKey = /^0[23][0-9a-f]{64}$/;
const hex = /^[0-9a-f]{64}$/;
const invalid = 'Missing or inconsistent TTN transfer evidence. Check Activity before proceeding.';

export function requireEvidence(value: unknown): asserts value {
  if (!value) throw Error(invalid);
}

export type Remittance = {
  sender: string;
  recipient: string;
  id: string;
  prefix: string;
  suffix: string;
};
export type Intent = Remittance & {
  origin: string;
  reference: string;
  script: string;
  units: string;
  template: string;
  fee: number;
  time: number;
};
type RecordData = Intent & ({ inputProofs: string } | { beef: string; txid: string });

export function lockingScript(id: string, units: string, publicKey: string) {
  requireEvidence(/^[1-9][0-9]{0,8}$/.test(units) && /^[a-f0-9]{64}_0$/.test(id));
  requireEvidence(walletKey.test(publicKey) && PublicKey.fromString(publicKey).validate());
  return new OneColor()
    .lock(id, BigInt(units), Hash.hash160(Utils.toArray(publicKey, 'hex')))
    .toHex();
}

export async function verifyDestination(
  wallet: WalletInterface,
  intent: Remittance & { script: string; units: string }
) {
  const { id, prefix, suffix, recipient, sender } = intent;
  requireEvidence(
    sender !== recipient && walletKey.test(recipient) && PublicKey.fromString(recipient).validate()
  );
  requireEvidence([prefix, suffix].every((value) => /^[0-9a-f]{32}$/.test(value)));
  const { publicKey } = await wallet.getPublicKey({
    protocolID: colorProtocolID(id, prefix, suffix),
    keyID: COLOR_KEY_ID,
    counterparty: recipient,
    forSelf: false,
  });
  requireEvidence(intent.script === lockingScript(id, intent.units, publicKey));
}

// Bind every input, sequence, output, version and locktime. Only witnesses change at signing.
export function template(tx: Transaction) {
  const copy = Transaction.fromBinary(tx.toBinary());
  for (const input of copy.inputs) input.unlockingScript = new UnlockingScript();
  return copy.id('hex');
}

function key(reference: string) {
  requireEvidence(typeof reference === 'string' && reference.length > 0 && reference.length <= 128);
  return prefix + Utils.toHex(Hash.sha256(Utils.toArray(reference, 'utf8')));
}

function auth(keyID: string) {
  return {
    protocolID: [2, 'ttn token studio receipt'] as [2, string],
    keyID,
    counterparty: 'self' as const,
  };
}

function verifySigned(intent: Intent, bytes: number[], txid: string) {
  requireEvidence(hex.test(txid) && Beef.fromBinaryStrict(bytes).atomicTxid === txid);
  const tx = Transaction.fromAtomicBEEF(bytes);
  requireEvidence(
    tx.id('hex') === txid &&
      template(tx) === intent.template &&
      tx.outputs[0]?.lockingScript.toHex() === intent.script &&
      tx.getFee() === intent.fee
  );
  checkPlainTransfer(tx, intent.id);
  checkSigned(tx);
  return tx;
}

// Data is namespaced and atomically fsynced by the existing main-process color store.
// No origin sees either the journal or the wallet's encryption key.
export function receiptStore(
  wallet: WalletInterface,
  sender: string,
  origin: string,
  store: ColorModuleStoreLike = createIpcColorModuleStore(sender, 'ttn')
) {
  async function read(id: string): Promise<RecordData> {
    const value = await store.get(id);
    requireEvidence(value);
    const { plaintext } = await wallet.decrypt({
      ...auth(id),
      ciphertext: Utils.toArray(value, 'base64'),
    });
    const data: RecordData = JSON.parse(Utils.toUTF8(plaintext));
    requireEvidence(
      data.sender === sender &&
        data.origin === origin &&
        key(data.reference) === id &&
        Number.isSafeInteger(data.time) &&
        Number.isSafeInteger(data.fee) &&
        data.fee >= 0 &&
        hex.test(data.template)
    );
    return data;
  }

  async function save(record: RecordData) {
    const id = key(record.reference);
    requireEvidence(record.sender === sender && record.origin === origin);
    const { ciphertext } = await wallet.encrypt({
      ...auth(id),
      plaintext: Utils.toArray(JSON.stringify(record), 'utf8'),
    });
    const value = Utils.toBase64(ciphertext);
    await store.set(id, value);
    requireEvidence(JSON.stringify(await read(id)) === JSON.stringify(record));
  }

  async function signed(record: RecordData, bytes: number[], txid: string) {
    requireEvidence('inputProofs' in record);
    verifySigned(record, bytes, txid);
    const { inputProofs: _, ...intent } = record;
    const result = { ...intent, beef: Utils.toBase64(bytes), txid };
    await save(result);
    return result;
  }

  return {
    keys: () => store.keys(prefix),
    read,
    async approved(intent: Intent, proofs: number[]) {
      requireEvidence(!(await store.get(key(intent.reference))));
      await save({ ...intent, inputProofs: Utils.toBase64(proofs) });
    },
    async signed(reference: string, bytes: number[], txid: string) {
      return signed(await read(key(reference)), bytes, txid);
    },
    async reconstruct(intent: RecordData, txid: string, rawTx: number[]) {
      requireEvidence('inputProofs' in intent && rawTx.length > 0);
      // The signable BEEF omits ancestry. Reproduce wallet-toolbox's signAction
      // using the signer's original funding BEEF, not a new network proof.
      const proof = Beef.fromBinaryStrict(Utils.toArray(intent.inputProofs, 'base64'));
      const tx = Transaction.fromBinary(rawTx);
      requireEvidence(tx.id('hex') === txid && tx.toHex() === Utils.toHex(rawTx));
      proof.mergeTransaction(tx);
      return signed(intent, proof.toBinaryAtomic(txid), txid);
    },
  };
}

async function row(sender: string, method: string, partial: Record<string, string>) {
  const response = await window.electronAPI.storage.callMethod(sender, 'ttn', method, [
    { partial },
  ]);
  requireEvidence(
    response.success && Array.isArray(response.result) && response.result.length === 1
  );
  return response.result[0];
}

async function readHistory(sender: string, reference: string) {
  const action = await row(sender, 'findTransactions', { reference });
  requireEvidence(
    action.reference === reference &&
      action.isOutgoing &&
      hex.test(action.txid) &&
      ['completed', 'unproven', 'sending', 'unprocessed', 'nosend'].includes(action.status)
  );
  const { txid } = action;
  const confirmed = action.status === 'completed';
  const tx = await row(sender, confirmed ? 'findProvenTxs' : 'findProvenTxReqs', { txid });
  requireEvidence(
    tx.txid === txid && tx.rawTx?.length && !['invalid', 'doubleSpend'].includes(tx.status)
  );
  return {
    txid,
    rawTx: Array.from<number>(tx.rawTx),
    broadcast:
      confirmed ||
      tx.wasBroadcast === true ||
      ['unmined', 'callback', 'completed'].includes(tx.status),
  };
}

export type Receipt = Pick<Intent, 'recipient' | 'units' | 'id' | 'time' | 'fee'> & {
  key: string;
  txid: string;
  status: 'held' | 'waiting' | 'ready';
};

export function recoverTransfers(
  wallet: WalletInterface,
  sender: string,
  origin: string,
  provider: ColorOverlayProvider,
  journal = receiptStore(wallet, sender, origin),
  history = readHistory,
  guard = window.electronAPI.colorGuard
) {
  async function load(key: string) {
    const record = await journal.read(key);
    requireEvidence((await wallet.getPublicKey({ identityKey: true })).publicKey === sender);
    await verifyDestination(wallet, record);
    const action = await history(sender, record.reference);
    const saved =
      'beef' in record ? record : await journal.reconstruct(record, action.txid, action.rawTx);
    requireEvidence(action.txid === saved.txid);
    const bytes = Utils.toArray(saved.beef, 'base64');
    const tx = verifySigned(saved, bytes, saved.txid);
    requireEvidence(Utils.toHex(action.rawTx) === tx.toHex());
    const held = (await guard.held(sender, 'ttn')).includes(saved.txid);
    const status: Receipt['status'] = held ? 'held' : action.broadcast ? 'ready' : 'waiting';
    const { recipient, units, id, time, fee, txid } = saved;
    return { receipt: { key, recipient, units, id, time, fee, txid, status }, saved, bytes, tx };
  }
  return {
    async list() {
      const receipts: Receipt[] = [];
      let unresolved = 0;
      for (const key of await journal.keys()) {
        try {
          receipts.push((await load(key)).receipt);
        } catch {
          unresolved++;
        }
      }
      return { receipts: receipts.sort((a, b) => b.time - a.time), unresolved };
    },
    async file(key: string) {
      const { receipt, saved, tx } = await load(key);
      requireEvidence(receipt.status === 'ready');
      const { id, prefix, suffix, beef } = saved;
      await verifyTtnAdmission(provider, id, tx);
      requireEvidence(!(await guard.held(sender, 'ttn')).includes(saved.txid));
      return JSON.stringify({ format: '1color-ttn-v1', id, prefix, suffix, sender, beef });
    },
    async retry(key: string) {
      const { receipt, saved, bytes } = await load(key);
      requireEvidence(receipt.status === 'held');
      const { id, txid, prefix, suffix, units, recipient } = saved;
      const code = ['1color-ttn', '1', id, txid, sender, prefix, suffix, units].join(':');
      await resumeHeld(wallet, sender, provider, code, recipient, bytes);
    },
  };
}
