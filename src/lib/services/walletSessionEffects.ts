import type { WalletInterface } from '@bsv/sdk'

/** Recheck the concrete wallet below permissions before each raw operation. */
export function guardWalletSessionEffects(wallet: WalletInterface, assertCurrent: () => void): WalletInterface {
  return new Proxy(wallet, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        assertCurrent()
        return value.apply(target, args)
      }
    },
  })
}
