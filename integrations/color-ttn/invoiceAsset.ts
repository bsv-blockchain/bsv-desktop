import type { ColorOverlayProvider } from '@bsv/color-permission-module';
import type { WalletInterface } from '@bsv/sdk';
import { checkedIdentity, holdings, type Holding } from './actions';

// An inventory refresh can reorder or remove entries while a user is deciding.
// Never substitute the first available asset for a selection that disappeared.
export function invoiceAsset(assets: Holding[], selected: string) {
  if (!assets.length) throw Error('Receive the shared TTN asset before connecting.');
  if (!selected && assets.length === 1) return assets[0].id;
  if (!selected) return undefined;
  if (!assets.some(({ id }) => id === selected))
    throw Error('The selected asset is no longer available. Choose again.');
  return selected;
}

// The second click confirms a choice from the one approved read. It must
// never grant a second inventory read or replace the chosen asset silently.
export async function invoiceInventory(wallet: WalletInterface) {
  const identity = await checkedIdentity(wallet);
  const assets = await holdings(wallet);
  if (!assets.length) throw Error('Receive the shared TTN asset before connecting.');
  return { wallet, identity, assets, expires: Date.now() + 120_000 };
}

export type InvoiceInventory = Awaited<ReturnType<typeof invoiceInventory>>;

export async function confirmInvoiceAsset(
  snapshot: InvoiceInventory,
  wallet: WalletInterface,
  selected: string,
  provider: Pick<ColorOverlayProvider, 'spendability'>
) {
  if (snapshot.wallet !== wallet || Date.now() >= snapshot.expires)
    throw Error('The wallet changed or the selection expired. Connect again.');
  const holding = snapshot.assets.find(({ id }) => id === selected);
  if (!holding?.points.length) throw Error('Choose an asset from this wallet.');
  // The provider binds each result to the requested outpoint and transaction.
  // Require every previously displayed output to still be spendable.
  const result = await provider.spendability(selected, holding.points);
  const expected = new Set(holding.points);
  if (
    expected.size !== holding.points.length ||
    !result.outputs.every(({ txid, outputIndex }) => expected.delete(txid + '.' + outputIndex)) ||
    expected.size !== 0 ||
    Date.now() >= snapshot.expires
  )
    throw Error('The selected balance changed or expired. Connect again.');
}
