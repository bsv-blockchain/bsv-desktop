import {
  Beef,
  P2PKH,
  PrivateKey,
  PublicKey,
  Transaction,
  Utils,
  type WalletInterface,
} from '@bsv/sdk';
import type { Wallet } from '@bsv/wallet-toolbox-client';
import { isLocalStoreActive } from '../../src/lib/services/localStoreActive';
import { checkedIdentity } from './actions';
import { isTtnColorBridgeEnabled } from './bridge';

// Read existing Get paid deposits only. This helper neither requests funds
// nor accepts unmined subjects (which internalizeAction can rebroadcast).
const pending = new WeakSet<WalletInterface>();
const badReceipt = 'Choose a confirmed TTN receipt for an address shown by this wallet.';
const checkActivity = 'Check Activity before continuing. This receipt may already be recorded.';
const anyone = new PrivateKey(1).toPublicKey().toString();
const maximum = 2 * 1024 * 1024;
function check(value: unknown): asserts value {
  if (!value) throw Error(badReceipt);
}

async function decode(wallet: WalletInterface, identity: string, text: string) {
  check(text.length > 0 && text.length <= maximum);
  const raw = wallet as unknown as Wallet;
  check(raw.chain === 'ttn' && isTtnColorBridgeEnabled('ttn') && isLocalStoreActive(raw.storage));
  const data = JSON.parse(text);
  const {
    network,
    txid,
    atomicBEEF,
    outputIndex,
    amount,
    senderIdentityKey,
    derivationPrefix,
    derivationSuffix,
  } = data;
  check(
    network === 'ttn' &&
      senderIdentityKey === anyone &&
      typeof txid === 'string' &&
      /^[a-f0-9]{64}$/.test(txid) &&
      Number.isSafeInteger(outputIndex) &&
      outputIndex >= 0 &&
      Number.isSafeInteger(amount) &&
      amount > 0 &&
      typeof atomicBEEF === 'string' &&
      atomicBEEF.length % 2 === 0 &&
      /^[a-fA-F0-9]+$/.test(atomicBEEF) &&
      typeof derivationPrefix === 'string' &&
      derivationPrefix.length === 16 &&
      derivationSuffix === Utils.toBase64(Utils.toArray('legacy', 'utf8')),
  );
  const date = Utils.toUTF8(Utils.toArray(derivationPrefix, 'base64'));
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      new Date(date).toISOString().slice(0, 10) === date &&
      Utils.toBase64(Utils.toArray(date, 'utf8')) === derivationPrefix,
  );
  const shown = JSON.parse(
    localStorage.getItem('payment-address-dates-v1:' + identity + ':ttn') ?? '[]',
  );
  check(Array.isArray(shown) && shown.includes(date));
  const proof = Utils.toArray(atomicBEEF, 'hex');
  const bundle = Beef.fromBinaryStrict(proof);
  check(
    bundle.atomicTxid === txid &&
      bundle.txs.length === 1 &&
      bundle.bumps.length === 1 &&
      bundle.isValid(false) &&
      bundle.findBump(txid),
  );
  const tx = Transaction.fromAtomicBEEF(proof);
  check(
    tx.id('hex') === txid &&
      tx.merklePath &&
      tx.merklePath.blockHeight > 0 &&
      tx.outputs[outputIndex]?.satoshis === amount &&
      (await checkedIdentity(wallet)) === identity,
  );
  const { publicKey } = await wallet.getPublicKey({
    protocolID: [2, '3241645161d8'],
    keyID: derivationPrefix + ' ' + derivationSuffix,
    counterparty: 'anyone',
    forSelf: true,
  });
  const address = PublicKey.fromString(publicKey).toAddress('testnet');
  const script = new P2PKH().lock(address).toHex();
  check(
    tx.outputs[outputIndex].lockingScript.toHex() === script &&
      tx.outputs.filter((output) => output.lockingScript.toHex() === script).length === 1,
  );
  const height = tx.merklePath.blockHeight;
  const { header } = await wallet.getHeaderForHeight({ height });
  check(
    /^[a-fA-F0-9]{160}$/.test(header) &&
      Utils.toHex(Utils.toArray(header, 'hex').slice(36, 68).reverse()) ===
        tx.merklePath.computeRoot(txid),
  );
  check(await bundle.verify(await raw.getServices().getChainTracker(), false));
  const output = async () => {
    const response = await window.electronAPI.storage.callMethod(identity, 'ttn', 'findOutputs', [
      { partial: { txid, vout: outputIndex }, paged: { limit: 2 } },
    ]);
    check(response.success && Array.isArray(response.result) && response.result.length <= 1);
    return response.result[0];
  };
  return {
    view: {
      address,
      date,
      amount: amount as number,
      txid: txid as string,
      outputIndex: outputIndex as number,
    },
    output,
    async record() {
      check(
        raw.chain === 'ttn' &&
          isTtnColorBridgeEnabled('ttn') &&
          isLocalStoreActive(raw.storage) &&
          (await checkedIdentity(wallet)) === identity,
      );
      const result = await wallet.internalizeAction({
        tx: proof,
        description: 'Received BSV at address',
        labels: ['legacy', 'inbound', address, 'ts:' + Date.now()],
        outputs: [
          {
            outputIndex,
            protocol: 'wallet payment',
            paymentRemittance: { senderIdentityKey, derivationPrefix, derivationSuffix },
          },
        ],
      });
      const filed = await output();
      check(
        result.accepted &&
          filed?.spendable &&
          !filed.spentBy &&
          filed.txid === txid &&
          filed.satoshis === amount &&
          filed.vout === outputIndex,
      );
    },
  };
}

export async function reviewDeposit(wallet: WalletInterface, identity: string, text: string) {
  const inspect = async () => {
    const claim = await decode(wallet, identity, text).catch(() => {
      throw Error(badReceipt);
    });
    if (await claim.output()) throw Error(checkActivity);
    return claim;
  };
  const { view } = await inspect();
  let used = false;
  return {
    ...view,
    async importOnce() {
      if (pending.has(wallet) || used) throw Error(checkActivity);
      pending.add(wallet);
      used = true;
      try {
        const claim = await inspect();
        check(claim.view.address === view.address);
        await claim.record().catch(() => {
          throw Error(checkActivity);
        });
      } finally {
        pending.delete(wallet);
      }
    },
  };
}
