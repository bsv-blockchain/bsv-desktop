import type { WalletInterface } from '@bsv/sdk'

export const paymentAuthVersion: 2

export function mount(
  root: HTMLElement,
  options: {
    wallet: WalletInterface
    originator: string
    expectedIdentity: string
    role: 'issuer' | 'payer'
    beginOperation: () => () => void
    confirmPayment: (request: { satoshis: number }) => Promise<boolean>
    confirmIssuance: () => Promise<boolean>
    onBalanceChange: () => void
    isCurrent: () => boolean
  }
): () => void
