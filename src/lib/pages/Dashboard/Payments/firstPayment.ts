/**
 * The first payment a wallet ever sends gets the celebration, once. Kept in localStorage under
 * `firstPaymentSent:<identityKey>`, one flag per wallet. A wallet that already sent something
 * before (someone upgrading from an earlier version, or a restored wallet) is not celebrated:
 * the page checks the activity it already has for an earlier outgoing action, and the flag is
 * then set without a celebration.
 */
export const FIRST_PAYMENT_KEY = 'firstPaymentSent'

type Store = Pick<Storage, 'getItem' | 'setItem'>

const defaultStore = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** The flag's key for one wallet. */
export const firstPaymentKey = (identityKey: string) => `${FIRST_PAYMENT_KEY}:${identityKey}`

/**
 * Call after a payment was sent. True only the first time for `key` (and remembers it); false
 * after that, and false when storage can't be read or written, so a broken store never
 * celebrates every payment.
 */
export function noteFirstPaymentSent(store: Store | null = defaultStore(), key: string = FIRST_PAYMENT_KEY): boolean {
  if (!store) return false
  try {
    if (store.getItem(key)) return false
    store.setItem(key, new Date().toISOString())
    return !!store.getItem(key)
  } catch {
    return false
  }
}

/**
 * Whether the wallet had sent anything before this payment, from the activity the page had
 * loaded before it was sent: true when an outgoing action is there, or when only part of the
 * history was loaded (an established wallet, not worth a slower read to find out); false when
 * the whole history was loaded and none of it is outgoing; null when nothing was loaded yet.
 */
export function earlierOutgoing(overview: { loaded: boolean; actions: ReadonlyArray<{ isOutgoing?: boolean }>; totalActions: number }): boolean | null {
  if (!overview.loaded) return null
  if (overview.actions.some(action => action.isOutgoing)) return true
  return overview.actions.length < overview.totalActions
}

/**
 * Call after `identityKey`'s wallet sent a payment, with {@link earlierOutgoing} as it was
 * before the payment. True only for the wallet's first payment ever. A wallet that sent
 * before is remembered without a celebration; when that is not known yet (null), nothing is
 * remembered, so a later payment decides.
 */
export function noteFirstWalletPayment(
  { identityKey, earlierOutgoing }: { identityKey: string; earlierOutgoing: boolean | null },
  store: Store | null = defaultStore()
): boolean {
  if (!identityKey || earlierOutgoing === null) return false
  const key = firstPaymentKey(identityKey)
  if (earlierOutgoing) {
    noteFirstPaymentSent(store, key)
    return false
  }
  return noteFirstPaymentSent(store, key)
}
