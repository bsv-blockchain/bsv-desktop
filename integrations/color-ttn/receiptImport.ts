import {
  Beef,
  Hash,
  P2PKH,
  PrivateKey,
  PublicKey,
  Transaction,
  Utils,
  type WalletInterface,
} from '@bsv/sdk';
import type { Wallet } from '@bsv/wallet-toolbox-client';
import { isLocalStoreActive } from '../../src/lib/services/localStoreActive';
import { defaultNetworkSettings } from '../../src/lib/networkConfig';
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

// Toolbox's normalized UTXO response does not distinguish an omitted pending
// spend flag from an explicit negative. Read the same /unspent/all service
// directly, pinned to the TTN default, without accepting that ambiguity.
const unavailable =
  'TTN couldn’t confirm this deposit is still available. Nothing was added. Check Activity or reopen the receipt later.';
async function currentOutput(
  wallet: WalletInterface,
  coin: { txid: string; index: number; amount: number; script: string; height: number },
) {
  const start = Date.now();
  const signal = AbortSignal.timeout(15_000);
  const read = async (path: string) => {
    const sent = Date.now();
    const response = await fetch(defaultNetworkSettings('ttn').whatsOnChainUrl + path, {
      signal,
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
    });
    const time = Date.parse(response.headers.get('date') ?? '');
    check(
      response.status === 200 &&
        !response.redirected &&
        time >= sent - 1000 &&
        time <= Date.now() + 1000 &&
        (response.headers.get('age') ?? '0') === '0',
    );
    return response.json();
  };
  const { height } = await wallet.getHeight({});
  check(Number.isSafeInteger(height) && height >= coin.height);
  const { header } = await wallet.getHeaderForHeight({ height });
  check(/^[a-fA-F0-9]{160}$/.test(header));
  const raw = Utils.toArray(header, 'hex');
  const seconds = new DataView(new Uint8Array(raw).buffer).getUint32(68, true);
  check(Math.abs(Date.now() / 1000 - seconds) < 7200);
  const hash = Utils.toHex(Hash.hash256(raw).reverse());
  const tip = async () => {
    const info = await read('/chain/info');
    check(info.chain === 'teratestnet' && info.blocks === height && info.bestblockhash === hash);
  };
  await tip();
  const script = Utils.toHex(Hash.sha256(Utils.toArray(coin.script, 'hex')).reverse());
  const data = await read('/script/' + script + '/unspent/all');
  check(data.script === script && Array.isArray(data.result));
  const rows = data.result.filter(
    (r: { tx_hash: string; tx_pos: number }) =>
      r.tx_hash.toLowerCase() === coin.txid && Number(r.tx_pos) === coin.index,
  );
  const [out] = rows;
  check(
    rows.length === 1 &&
      out.tx_hash === coin.txid &&
      out.tx_pos === coin.index &&
      out.status === 'confirmed' &&
      out.height === coin.height &&
      out.value === coin.amount &&
      (out.hex === undefined || out.hex === coin.script) &&
      out.isSpentInMempoolTx === false,
  );
  await tip();
  check(!signal.aborted && Date.now() >= start && Date.now() - start <= 15_000);
  return { hash, start };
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
    async available() {
      return currentOutput(wallet, { txid, index: outputIndex, amount, script, height }).catch(
        () => {
          throw Error(unavailable);
        },
      );
    },
    async record(reviewed: { hash: string; start: number }) {
      const current = await this.available();
      check(
        raw.chain === 'ttn' &&
          isTtnColorBridgeEnabled('ttn') &&
          isLocalStoreActive(raw.storage) &&
          (await checkedIdentity(wallet)) === identity,
      );
      if (await output()) throw Error(checkActivity);
      const now = Date.now();
      if (
        current.hash !== reviewed.hash ||
        current.start < reviewed.start ||
        now < current.start ||
        now - current.start > 15_000 ||
        now - reviewed.start > 60_000
      ) {
        throw Error(unavailable);
      }
      try {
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
      } catch {
        throw Error(checkActivity);
      }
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
  const initial = await inspect();
  const { view } = initial;
  const reviewed = await initial.available();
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
        await claim.record(reviewed);
      } finally {
        pending.delete(wallet);
      }
    },
  };
}
