/**
 * Look-alike addresses (address poisoning), as Rabby and MetaMask warn about them.
 *
 * A scammer sends a tiny payment from an address made to share the first and last characters of
 * one you use, hoping you copy theirs from your history next time. Wallets show addresses cut in
 * the middle, so the two look the same. Before paying an address, Payments compares it with the
 * addresses this wallet already knows (recent recipients, saved address contacts, and the
 * to-address / from-address labels of the activity it already has loaded): one that is not among
 * them but shares the first 4 and last 4 characters with one of them is called out, with the
 * differing middle of both marked. Base58 is case-sensitive, so the comparison is too.
 */
import { addressFromLabel } from '../../../components/sigil/sigilModel'

/** How many characters at each end must match for two addresses to look alike. */
export const LOOK_ALIKE_EDGE = 4
const ADDRESS = /^[1mn][1-9A-HJ-NP-Za-km-z]{24,40}$/
/** Labels carrying an address as hex (version byte + hash160). Older ones hold a lower-cased address, useless here. */
const HEX_ADDRESS_LABEL = /^(to|from)-address:[0-9a-f]{42}$/i

/**
 * The addresses in a wallet action's labels, decoded back to base58 (see toAddressLabel).
 * Lower-cased legacy labels are skipped: base58 can't be recovered from them.
 */
export function addressesFromLabels(actions: ReadonlyArray<{ labels?: string[] }>): string[] {
  const found: string[] = []
  for (const action of actions) {
    for (const label of action.labels ?? []) {
      if (!HEX_ADDRESS_LABEL.test(label)) continue
      try { const address = addressFromLabel(label.toLowerCase()); if (address && ADDRESS.test(address)) found.push(address) } catch { /* not an address */ }
    }
  }
  return found
}

/** Every distinct, well-formed address from the given sources, in order. */
export function knownAddresses(...sources: ReadonlyArray<ReadonlyArray<string | null | undefined>>): string[] {
  const seen = new Set<string>()
  for (const list of sources) for (const value of list) if (value && ADDRESS.test(value)) seen.add(value)
  return [...seen]
}

/**
 * The known address that `address` imitates, or null. Null when `address` is itself trusted
 * (exactly, case and all), or nothing known shares both its first and last
 * {@link LOOK_ALIKE_EDGE} characters.
 *
 * @param known every address to compare with
 * @param trusted the addresses that are fine to pay as they are (by default, all of `known`).
 *   Addresses that only ever paid this wallet belong in `known` but not here: a poisoner's dust
 *   payment is exactly how a look-alike gets into a wallet's history.
 */
export function findLookAlike(address: string, known: Iterable<string>, trusted: Iterable<string> = known): string | null {
  const value = address.trim()
  if (!ADDRESS.test(value)) return null
  const list = [...known]
  if ([...trusted].includes(value)) return null
  const head = value.slice(0, LOOK_ALIKE_EDGE), tail = value.slice(-LOOK_ALIKE_EDGE)
  return list.find(other => other !== value && ADDRESS.test(other) && other.slice(0, LOOK_ALIKE_EDGE) === head && other.slice(-LOOK_ALIKE_EDGE) === tail) ?? null
}

/** An address split for display: the shared start and end, and the middle that differs. */
export type AddressParts = { start: string; middle: string; end: string }

/**
 * Both addresses cut into the start they share, the middle where they differ, and the end they
 * share (the longest common start and end, never overlapping), so the middle can be marked.
 */
export function splitDifference(a: string, b: string): [AddressParts, AddressParts] {
  const limit = Math.min(a.length, b.length)
  let start = 0
  while (start < limit && a[start] === b[start]) start++
  let end = 0
  while (end < limit - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const parts = (value: string): AddressParts => ({ start: value.slice(0, start), middle: value.slice(start, value.length - end), end: value.slice(value.length - end) })
  return [parts(a), parts(b)]
}
