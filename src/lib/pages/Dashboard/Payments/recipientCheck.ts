import { groupedIdentifier, isIdentifier } from '../../../components/sigil/identityDisplay'
/**
 * Have I paid this recipient before, and does it only LOOK like someone I have?
 * Ported from BSV Browser (@bsv/expo-wallet-toolbox core/services/recipientCheck.ts).
 *
 * Pay's last line of defence against address poisoning: a scammer sends a dust payment from (or
 * plants in a code) an address or key whose first and last few characters match one the user
 * really pays, betting that the user checks the ends and not the middle; or offers a person
 * whose name is one letter off (or exactly) a saved contact's. Two answers, both pure:
 *
 *  - firstTime: nothing trusted is exactly this recipient. Contacts and past payees are both
 *    trusted, so a saved contact is never "first time" even if it has never been paid.
 *  - lookalikeOf: a DIFFERENT known recipient that shares 4+ leading and 4+ trailing
 *    characters with this one (keys and addresses), or a contact whose name matches or is
 *    within a small edit distance of the name this one was picked by. An exact key or address
 *    match is never a look-alike: it is the recipient itself.
 *
 * Desktop has no handles: a person is picked by the name their identity certificate gives
 * (or that the user typed), and names are not unique, so a contact's exact name on a key that
 * isn't theirs counts too. Names are compared case-folded, accents dropped and Cyrillic/Greek
 * look-alike letters read as Latin.
 *
 * Known recipients can be "seen" without being trusted: an address that only ever paid this
 * wallet is compared against (a poisoner's dust payment is how a look-alike gets into a
 * history) but never counts as paid before.
 */
import { damerauLevenshtein, skeleton } from '../../../utils/lookalikeText'
import { addressFromLabel } from '../../../components/sigil/sigilModel'

export type RecipientKind = 'identity' | 'address' | 'name'

export interface RecipientRef {
  readonly kind: RecipientKind
  readonly value: string
}

export interface KnownRecipient extends RecipientRef {
  /** the user's own name for them (a contact), when there is one */
  readonly label?: string
  /** for a name: the key or address it belongs to */
  readonly of?: string
  /** false: seen only (it paid this wallet), never "paid before". Default true. */
  readonly trusted?: boolean
}

export interface RecipientLookalike {
  /** the kind and value of the known recipient this one imitates */
  readonly kind: 'identity' | 'address'
  readonly value: string
  /** always displayable: the contact's name, else a shortened form of the value */
  readonly label: string
  /** matched by a contact's name rather than by the ends of a key or address */
  readonly byName: boolean
}

export interface RecipientCheck {
  readonly firstTime: boolean
  readonly lookalikeOf?: RecipientLookalike
}

/** Characters at each end that must agree for an address or key to count as a look-alike. */
export const LOOKALIKE_EDGE = 4

const PUBKEY = /^(02|03)[0-9a-f]{64}$/i
const ADDRESS = /^[1mn][1-9A-HJ-NP-Za-km-z]{24,40}$/
/** Labels carrying an address as hex (version byte + hash160). Older ones hold a lower-cased address, useless here. */
const HEX_ADDRESS_LABEL = /^(to|from)-address:[0-9a-f]{42}$/i

/**
 * The addresses in wallet actions' labels, decoded back to base58 (see toAddressLabel).
 * Lower-cased legacy labels are skipped: base58 can't be recovered from them.
 */
export function addressesFromLabels (actions: ReadonlyArray<{ labels?: string[] }>): string[] {
  const found: string[] = []
  for (const action of actions) {
    for (const label of action.labels ?? []) {
      if (!HEX_ADDRESS_LABEL.test(label)) continue
      try { const address = addressFromLabel(label.toLowerCase()); if (address && ADDRESS.test(address)) found.push(address) } catch { /* not an address */ }
    }
  }
  return found
}

/** Short enough to sit in a sentence, long enough to compare by eye. */
export function shortRecipient (value: string): string {
  return value && isIdentifier(value) ? groupedIdentifier(value) : value.length <= 16 ? value : `${value.slice(0, 8)}…${value.slice(-6)}`
}

/** A name as compared: case-folded, spaces collapsed, no leading "@", look-alike letters as Latin. */
export function normalizeName (name: string): string {
  return skeleton(name.normalize('NFKC').toLowerCase().trim().replace(/^@/, '').replace(/\s+/g, ' ').trim())
}

function normalize (ref: RecipientRef): string {
  const v = ref.value.trim()
  switch (ref.kind) {
    case 'identity': return v.toLowerCase() // hex: case carries no meaning
    case 'name': return normalizeName(v)
    case 'address': return v // base58 is case-sensitive: compare as written
  }
}

/**
 * The part of a value an attacker has to grind. A compressed key's 02/03 parity byte is half
 * the alphabet, so it is dropped before comparing ends.
 */
const body = (kind: RecipientKind, v: string) => kind === 'identity' && PUBKEY.test(v) ? v.slice(2) : v

/** Same first and last {@link LOOKALIKE_EDGE} characters, different in between. */
function sharesEdges (kind: RecipientKind, a: string, b: string): boolean {
  if (a === b) return false
  const x = body(kind, a), y = body(kind, b)
  if (x.length < LOOKALIKE_EDGE * 2 || y.length < LOOKALIKE_EDGE * 2) return false
  return x.slice(0, LOOKALIKE_EDGE) === y.slice(0, LOOKALIKE_EDGE) && x.slice(-LOOKALIKE_EDGE) === y.slice(-LOOKALIKE_EDGE)
}

/**
 * How far apart two names may be and still count as the same: very short names are each
 * other's neighbours by accident ("bob"/"rob"), so they must match exactly; short ones may be
 * one edit apart, longer ones two.
 */
function nameTolerance (a: string, b: string): number {
  const len = Math.min(a.length, b.length)
  if (len < 4) return 0
  return len <= 5 ? 1 : 2
}

function namesLookAlike (a: string, b: string): boolean {
  if (!a || !b) return false
  const max = nameTolerance(a, b)
  return damerauLevenshtein(a, b, max) <= max
}

/**
 * `candidate` may be one ref or several naming the same recipient (a key and the name it was
 * picked by). An exact hit on a trusted key or address decides it: the recipient is known, so
 * nothing it resembles is a warning.
 */
export function checkRecipient (candidate: RecipientRef | readonly RecipientRef[], known: readonly KnownRecipient[]): RecipientCheck {
  const refs = (Array.isArray(candidate) ? candidate : [candidate]) as readonly RecipientRef[]
  const mine = refs.filter(r => r.value.trim() !== '').map(r => ({ kind: r.kind, v: normalize(r) }))
  const payees = mine.filter(m => m.kind !== 'name')
  if (payees.length === 0) return { firstTime: false }
  const theirs = known.filter(k => k.value.trim() !== '').map(k => ({ k, v: normalize(k) }))

  const exact = theirs.some(({ k, v }) => k.trusted !== false && k.kind !== 'name' && payees.some(m => m.kind === k.kind && m.v === v))
  if (exact) return { firstTime: false }

  // A contact (labelled) is the more convincing thing to imitate, and the more useful thing to
  // name, so it wins over a bare past payee; something only seen comes last.
  const rank = (k: KnownRecipient) => k.label ? 0 : k.trusted === false ? 2 : 1
  const ordered = [...theirs].sort((a, b) => rank(a.k) - rank(b.k))
  for (const { k, v } of ordered) {
    if (k.kind === 'name') {
      const target = k.of?.trim()
      if (!target || payees.some(m => m.v === normalize({ kind: PUBKEY.test(target) ? 'identity' : 'address', value: target }))) continue
      if (mine.some(m => m.kind === 'name' && namesLookAlike(m.v, v))) {
        return { firstTime: true, lookalikeOf: { kind: PUBKEY.test(target) ? 'identity' : 'address', value: target, label: k.label || shortRecipient(target), byName: true } }
      }
      continue
    }
    if (payees.some(m => m.kind === k.kind && sharesEdges(m.kind, m.v, v))) {
      return { firstTime: true, lookalikeOf: { kind: k.kind, value: k.value.trim(), label: k.label || shortRecipient(k.value.trim()), byName: false } }
    }
  }
  return { firstTime: true }
}

// ── the known list ─────────────────────────────────────────────────────────

/**
 * Everyone this wallet knows as a recipient, from what the page already has:
 *  - contacts: their key or address (trusted, with the contact's name), and for a person the
 *    name they were saved by and their certified name, as names to compare against;
 *  - recents: people paid from this device (trusted);
 *  - activity: keys and addresses this wallet sent to (outgoing actions: trusted), and
 *    addresses in any action's labels (seen only).
 */
export function knownRecipients ({ contacts = [], recents = [], actions = [] }: {
  contacts?: ReadonlyArray<{ kind: 'identity' | 'address'; recipient: string; name?: string; certifiedName?: string }>
  recents?: ReadonlyArray<{ kind: 'identity' | 'address'; recipient: string }>
  actions?: ReadonlyArray<{ labels?: string[]; satoshis?: number }>
}): KnownRecipient[] {
  const out: KnownRecipient[] = []
  for (const c of contacts) {
    const label = c.name?.trim() || undefined
    out.push({ kind: c.kind, value: c.recipient, label })
    for (const name of new Set([c.name, c.certifiedName].map(n => n?.trim()).filter(Boolean) as string[])) {
      out.push({ kind: 'name', value: name, of: c.recipient, label: label || name })
    }
  }
  for (const r of recents) out.push({ kind: r.kind, value: r.recipient })
  const outgoing = actions.filter(a => (a.satoshis ?? 0) < 0)
  for (const a of outgoing) {
    const key = (a.labels ?? []).find(label => PUBKEY.test(label))
    if (key) out.push({ kind: 'identity', value: key })
  }
  const trustedAddresses = new Set(addressesFromLabels(outgoing))
  for (const address of trustedAddresses) out.push({ kind: 'address', value: address })
  for (const address of new Set(addressesFromLabels(actions))) {
    if (!trustedAddresses.has(address)) out.push({ kind: 'address', value: address, trusted: false })
  }
  return out
}

/** The refs for a recipient on Pay: its key or address, and the name it was picked by (people only). */
export function recipientRefs (target: { kind: 'identity' | 'address'; recipient: string } | null | undefined, pickedName?: string): RecipientRef[] {
  if (!target) return []
  const refs: RecipientRef[] = [{ kind: target.kind, value: target.recipient }]
  const name = pickedName?.trim()
  // A name made from the key itself ("02abcdef…123456") is no name.
  if (target.kind === 'identity' && name && !name.includes('…') && !PUBKEY.test(name)) refs.push({ kind: 'name', value: name })
  return refs
}
