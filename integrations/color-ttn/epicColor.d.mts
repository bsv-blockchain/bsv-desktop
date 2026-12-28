import type { Transaction, WalletInterface } from '@bsv/sdk';
import type { ColorOverlayProvider } from '@bsv/color-permission-module';
export interface Host {
  role: 'issuer' | 'payer';
  wallet: WalletInterface;
  colorWallet: WalletInterface;
  originator: string;
  epicFetch: typeof fetch;
  overlayUrl: string;
  fetcher: typeof fetch;
  beginOperation?(): () => void;
  confirmIssuance?(): Promise<boolean>;
  settlePayment?(key: string, asset: string, tx: Transaction): Promise<void>;
}
export interface Summary {
  asset: string;
  id: string;
  stage: string;
  code?: string;
  peer?: string;
  marker?: string;
  indexPending?: boolean;
  txid?: string;
  expires?: number;
  until?: number;
  fee?: number;
}
export type Command =
  'introduce' | 'request' | 'issue' | 'collect' | 'review' | 'pay' | 'finish' | 'deliver';
export type Session = { summary(): Summary } & Record<Command, (key?: string) => Promise<void>>;
export function connectInvoice(
  host: Host,
  provider: ColorOverlayProvider,
  asset: string
): Promise<Session>;
