/**
 * Collectibles, as the page shows them: the wallet's 1Sat Ordinals and Twetch tokens, each with a name, a number,
 * a picture source and traits, grouped into collections. Pure, so it can be tested.
 *
 * Names come only from the chain (the inscription's MAP metadata), never from an outside service.
 *
 * A collection is, first match wins:
 *   - MAP subTypeData.collectionId (1Sat's collection items), or MAP `collection`;
 *   - MAP `app` (the advent cards: "seasons greetings calendar");
 *   - the wallet basket it sits in.
 * Its cover is the first item (by number) that has a picture.
 */
import { parseTwetch, validContract, rarestFirst, type TwetchDetails } from './twetch'
import { bLinkTxid, parseOrdinal, parseUnlockParams, type UnlockParams } from './ordinals'

/** Where a collectible's picture comes from. */
export type Picture =
  | { kind: 'inline'; contentType: string; bytes: number[] }
  | { kind: 'b'; txid: string }
  | { kind: 'text'; contentType: string; text: string }
  | { kind: 'none'; contentType: string }

export interface Collectible {
  contract?: string
  twetch?: TwetchDetails
  /** txid.vout */
  outpoint: string
  txid: string
  vout: number
  basket: string
  satoshis: number
  lockingScript: string
  name: string
  /** the edition / item number, when the metadata or the name gives one */
  number?: number
  collectionId: string
  collectionName: string
  picture: Picture
  /** MAP metadata, everything except what is shown elsewhere */
  traits: Array<[string, string]>
  map: Record<string, string>
  tags: string[]
  /** how the wallet signs it; null when the wallet doesn't know (it can't be sent or burned from here) */
  unlock: UnlockParams | null
}

export interface Collection {
  id: string
  name: string
  items: Collectible[]
  cover?: Collectible
}

/** The wallet output shape listOutputs returns (with locking scripts, tags and custom instructions). */
export interface ListedOutput {
  outpoint: string
  satoshis: number
  lockingScript?: string
  spendable?: boolean
  customInstructions?: string
  tags?: string[]
}

/** MAP keys that are shown elsewhere (or say nothing to a person) and aren't listed as traits. */
const HIDDEN_TRAITS = new Set(['app', 'type', 'name', 'cmd', 'subtype', 'subtypedata', 'collection', 'collectionid'])
/** Text shown for a text inscription, at most. */
const SNIPPET = 280

/** URL-safe id for a collection: a short readable slug plus a hash of the whole key, so different keys never collide. */
export function collectionSlug(key: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) { hash ^= key.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0 }
  const slug = key.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `${slug || 'collection'}-${hash.toString(36)}`
}

function subTypeData(map: Record<string, string>): Record<string, unknown> {
  const raw = map.subTypeData ?? map.subtypedata
  if (!raw) return {}
  try { const value = JSON.parse(raw); return value && typeof value === 'object' ? value : {} } catch { return {} }
}

/** Which collection an item belongs to: its id key and the name to show. */
export function collectionOf(map: Record<string, string>, basket: string): { key: string; name: string } {
  const sub = subTypeData(map)
  const collectionId = typeof sub.collectionId === 'string' ? sub.collectionId : ''
  if (collectionId) return { key: `collection:${collectionId}`, name: map.collection || map.collectionName || `Collection ${collectionId.slice(0, 8)}` }
  if (map.collection) return { key: `collection:${map.collection}`, name: map.collection }
  if (map.app) return { key: `app:${map.app}`, name: map.app }
  return { key: `basket:${basket}`, name: basket }
}

/** The item number: MAP edition (or number / subTypeData.mintNumber), else "#N" in the name. */
export function itemNumber(map: Record<string, string>, name: string): number | undefined {
  const sub = subTypeData(map)
  for (const value of [map.edition, map.number, sub.mintNumber, sub.edition]) {
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,9}$/.test(value.trim()) ? Number(value) : NaN
    if (Number.isSafeInteger(n) && n >= 0) return n
  }
  const match = /#\s*(\d{1,9})\b/.exec(name)
  return match ? Number(match[1]) : undefined
}

/** Where the picture is: an image inscribed directly, a b:// link, text, or nothing showable. */
export function pictureOf(contentType: string, content: number[]): Picture {
  const type = contentType.split(';')[0].trim().toLowerCase()
  if (type.startsWith('image/')) return { kind: 'inline', contentType: type, bytes: content }
  if (type.startsWith('text/') || type === 'application/json' || !type) {
    let text = ''
    try { text = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(content)) } catch { text = '' }
    const linked = bLinkTxid(text)
    if (linked) return { kind: 'b', txid: linked }
    if (text.trim()) return { kind: 'text', contentType: type || 'text/plain', text: text.trim().slice(0, SNIPPET) }
  }
  return { kind: 'none', contentType: type || 'unknown' }
}

// Twetch outputs are candidates only until loadBasket verifies their outpoint.
export function twetchCandidate(output: ListedOutput, basket: string): Collectible | null {
  if (basket !== RECEIVED_BASKET || output.spendable === false || !output.lockingScript ||
      !Number.isSafeInteger(output.satoshis) || output.satoshis <= 0 || !/^[a-f0-9]{64}\.\d{1,9}$/.test(output.outpoint)) return null
  let contract: string
  try {
    const instructions = JSON.parse(output.customInstructions || '{}')
    contract = instructions.contract ?? instructions.contractId
  } catch { return null }
  const token = parseTwetch(output.lockingScript, contract)
  if (!token) return null
  const [txid, index] = output.outpoint.split('.')
  return {
    contract, txid, vout: Number(index), basket, outpoint: output.outpoint, lockingScript: output.lockingScript,
    satoshis: output.satoshis, name: token.title, number: token.number, collectionId: collectionSlug('twetch:' + contract),
    collectionName: token.title.replace(/\s*#\d+$/, '') || 'Twetch', twetch: token.details,
    traits: rarestFirst(token.details).map(a => [a.name, a.value]),
    picture: { kind: 'b', txid: bLinkTxid(token.image)! }, map: {}, tags: output.tags ?? [],
    unlock: parseUnlockParams(output.customInstructions),
  }
}

export function toCollectible(output: ListedOutput, basket: string): Collectible | null {
  if (output.spendable === false || output.satoshis !== 1 || !output.lockingScript) return null
  const parsed = parseOrdinal(output.lockingScript)
  if (!parsed) return null
  const [txid, voutText] = output.outpoint.split('.')
  const vout = Number(voutText)
  if (!/^[0-9a-f]{64}$/i.test(txid ?? '') || !Number.isSafeInteger(vout)) return null
  const map = parsed.map
  const number = itemNumber(map, map.name ?? '')
  const { key, name: rawCollectionName } = collectionOf(map, basket)
  const collectionName = sentenceCase(rawCollectionName)
  const name = (map.name ?? '').trim() || (number !== undefined ? `${collectionName} #${number}` : `${collectionName} ${txid.slice(0, 8)}`)
  return {
    outpoint: `${txid.toLowerCase()}.${vout}`,
    txid: txid.toLowerCase(),
    vout,
    basket,
    satoshis: output.satoshis,
    lockingScript: output.lockingScript,
    name,
    number,
    collectionId: collectionSlug(key),
    collectionName,
    picture: pictureOf(parsed.contentType, parsed.content),
    traits: Object.entries(map).filter(([k]) => !HIDDEN_TRAITS.has(k.toLowerCase())),
    map,
    tags: output.tags ?? [],
    unlock: parseUnlockParams(output.customInstructions),
  }
}

/** A name as the page shows it: its first letter a capital ("seasons greetings calendar" → "Seasons greetings calendar"). */
export function sentenceCase(text: string): string {
  const value = text.trim()
  const [first = ''] = value
  return first.toLocaleUpperCase() + value.slice(first.length)
}

/**
 * An item's name without the number the page shows on its own: on-chain names often end with it
 * ("Door 2 · 1bbe9ee1 #15", number 15 → "Door 2 · 1bbe9ee1"). The name stays as it is when that
 * would leave nothing, or when the number at its end is a different one.
 */
/**
 * What a trait's value is, so it can be shown usefully: an identifier (a UUID, a transaction, an
 * outpoint, a public key, other long hex) or a web address is a reference, not a description;
 * anything else is ordinary text.
 */
export type TraitValue =
  | { kind: 'text' }
  | { kind: 'uuid' | 'hex' }
  | { kind: 'txid'; txid: string }
  | { kind: 'outpoint'; txid: string; vout: number }
  | { kind: 'pubkey'; key: string }
  | { kind: 'url'; href: string }

export function classifyTraitValue(raw: string): TraitValue {
  const value = raw.trim()
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return { kind: 'uuid' }
  if (/^[0-9a-f]{64}$/i.test(value)) return { kind: 'txid', txid: value.toLowerCase() }
  const outpoint = /^([0-9a-f]{64})[._:]([0-9]{1,6})$/i.exec(value)
  if (outpoint) return { kind: 'outpoint', txid: outpoint[1].toLowerCase(), vout: Number(outpoint[2]) }
  if (/^0[23][0-9a-f]{64}$/i.test(value)) return { kind: 'pubkey', key: value.toLowerCase() }
  if (/^[0-9a-f]{24,}$/i.test(value)) return { kind: 'hex' }
  if (/^https?:\/\/[^\s]+$/i.test(value)) {
    try { const url = new URL(value); return { kind: 'url', href: url.href } } catch { /* not a real address */ }
  }
  return { kind: 'text' }
}

/** The traits that describe the item (for its tiles), and the references (for Details). */
export function splitTraits(traits: Array<[string, string]>): { described: Array<[string, string]>; references: Array<[string, string, TraitValue]> } {
  const described: Array<[string, string]> = []
  const references: Array<[string, string, TraitValue]> = []
  for (const [key, value] of traits) {
    const kind = classifyTraitValue(value)
    if (kind.kind === 'text') described.push([key, value]); else references.push([key, value, kind])
  }
  return { described, references }
}

/** A metadata key as a label: "artworkId" → "Artwork ID", "mint_number" → "Mint number". */
export function traitLabel(key: string): string {
  const words = key.trim()
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/\s+/).filter(Boolean)
    .map((word, index) => {
      if (/^(id|url|uri|uuid|txid|nft|bsv)$/i.test(word)) return word.toUpperCase()
      const lower = /^[A-Z][a-z]/.test(word) || /^[a-z]/.test(word) ? word.toLowerCase() : word
      return index === 0 ? sentenceCase(lower) : lower
    })
  return words.join(' ') || key
}

/** A long identifier, short enough to read: its start and end. */
export function shortId(value: string, head = 6, tail = 4): string {
  const text = value.trim()
  return text.length > head + tail + 1 ? `${text.slice(0, head)}…${text.slice(-tail)}` : text
}

/**
 * How big a trait's value is shown, by its length (in characters as people see them): a short
 * one like "1" or "15" big and light, so it fills its tile like a figure; a word like "Gold"
 * medium; anything longer at reading size and semibold, as before.
 */
export type TraitSize = 'big' | 'medium' | 'normal'
export function traitSize(value: string): TraitSize {
  const length = Array.from(value.trim()).length
  return length <= 3 ? 'big' : length <= 8 ? 'medium' : 'normal'
}

export function displayName(item: Pick<Collectible, 'name' | 'number'>): string {
  if (item.number === undefined) return item.name
  const stripped = item.name.replace(new RegExp(`[\\s·,:\\-–—]*#\\s*0*${item.number}\\s*$`), '').trim()
  return stripped || item.name
}

const collator = (locale?: string) => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })

/** Items in number order (those without one last, by name). */
export function byNumber(a: Collectible, b: Collectible, locale?: string): number {
  if (a.number !== undefined && b.number !== undefined && a.number !== b.number) return a.number - b.number
  if (a.number !== undefined && b.number === undefined) return -1
  if (a.number === undefined && b.number !== undefined) return 1
  return collator(locale).compare(a.name, b.name) || a.outpoint.localeCompare(b.outpoint)
}

export type ItemSort = 'number' | 'name'
export type CollectionSort = 'name' | 'count'
export const ITEM_SORTS: ItemSort[] = ['number', 'name']
export const COLLECTION_SORTS: CollectionSort[] = ['name', 'count']

export function sortItems(items: Collectible[], sort: ItemSort, locale?: string): Collectible[] {
  const compare = collator(locale)
  return [...items].sort(sort === 'name' ? (a, b) => compare.compare(a.name, b.name) || byNumber(a, b, locale) : (a, b) => byNumber(a, b, locale))
}

/** One collectible per outpoint (the same output can't be listed twice, but baskets are read separately). */
export function dedupe(items: Collectible[]): Collectible[] {
  const seen = new Set<string>()
  return items.filter(item => !seen.has(item.outpoint) && !!seen.add(item.outpoint))
}

/** Groups items into collections; items in number order, the cover the first with a picture. */
export function groupCollections(items: Collectible[], locale?: string): Collection[] {
  const groups = new Map<string, Collection>()
  for (const item of dedupe(items)) {
    let group = groups.get(item.collectionId)
    if (!group) { group = { id: item.collectionId, name: item.collectionName, items: [] }; groups.set(item.collectionId, group) }
    group.items.push(item)
  }
  return [...groups.values()].map(group => {
    const sorted = sortItems(group.items, 'number', locale)
    return { ...group, items: sorted, cover: sorted.find(item => item.picture.kind === 'inline' || item.picture.kind === 'b') ?? sorted[0] }
  })
}

export function sortCollections(collections: Collection[], sort: CollectionSort, locale?: string): Collection[] {
  const compare = collator(locale)
  return [...collections].sort(sort === 'count'
    ? (a, b) => b.items.length - a.items.length || compare.compare(a.name, b.name)
    : (a, b) => compare.compare(a.name, b.name) || b.items.length - a.items.length)
}

const fold = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')

/** Does the item match a search: its name, number, collection or a trait value. */
export function matchesItem(item: Collectible, query: string): boolean {
  const q = fold(query.trim()).replace(/^#/, '')
  if (!q) return true
  if (item.number !== undefined && String(item.number) === q) return true
  return [item.name, item.collectionName, ...(item.twetch ? [item.twetch.rarity ?? '', String(item.twetch.rank ?? ''), item.twetch.score ?? '', String(item.twetch.series ?? ''), ...item.twetch.attributes.flatMap(a => [a.name, a.rarity ?? ''])] : []), ...item.traits.map(([, value]) => value)].some(text => fold(text).includes(q))
}

export function matchesCollection(collection: Collection, query: string): boolean {
  const q = fold(query.trim())
  return !q || fold(collection.name).includes(q)
}

/** The previous and next item around `outpoint` in `list` (no wrap), and its position (1-based). */
export function browse(list: Collectible[], outpoint: string | null): { index: number; position: number; previous?: Collectible; next?: Collectible; item?: Collectible } {
  const index = outpoint ? list.findIndex(item => item.outpoint === outpoint) : -1
  if (index < 0) return { index: -1, position: 0 }
  return { index, position: index + 1, item: list[index], previous: list[index - 1], next: list[index + 1] }
}

/** A short txid:vout for the details table. */
export const shortLocation = (item: Pick<Collectible, 'txid' | 'vout'>) => `${item.txid.slice(0, 8)}…${item.txid.slice(-6)}:${item.vout}`

/** The baskets to look in: every basket the wallet has, else the ones collectibles are known to use. */
export const KNOWN_BASKETS = ['advent calendar cards', 'collectibles', '1sat', 'ordinals']
/** Where collectibles received from another wallet go. */
export const RECEIVED_BASKET = 'collectibles'

/**
 * "p …" baskets belong to permission modules (tokens and the like), which answer listOutputs
 * themselves and may ask the user: they are never scanned.
 */
export function basketsToScan(found: Array<{ name?: string; isDeleted?: boolean }> | null): string[] {
  const names = (found ?? []).filter(row => row && !row.isDeleted && typeof row.name === 'string' && row.name && !row.name.startsWith('p ')).map(row => row.name as string)
  return [...new Set(names.length ? names : KNOWN_BASKETS)]
}

/**
 * A rough network fee for moving one collectible: its 1-sat input, one funding input, the new
 * output (`outputBytes` of script, same value even when burnt) and change. The wallet works out the exact
 * fee when it builds the transaction; the 1 sat in the collectible goes toward it.
 */
export function estimateMoveFee(outputBytes: number, rate: number, twetch = false): number {
  const varInt = (n: number) => (n <= 0xfc ? 1 : n <= 0xffff ? 3 : 5)
  const input = 32 + 4 + 1 + 108 + 4
  const output = (bytes: number) => 8 + varInt(bytes) + bytes
  const size = 4 + 1 + 2 * input + (twetch ? 33 : 0) + 1 + output(outputBytes) + output(25) + 4
  return Math.max(1, Math.ceil((size / 1000) * Math.max(0, rate)))
}

/**
 * What a typed burn confirmation must match (any case): one of the item's names (as on chain or as
 * shown), the word "burn", or that word in the page's language (`words`).
 */
export function burnConfirmed(typed: string, names: string | string[], words: string[] = []): boolean {
  const norm = (text: string) => text.trim().normalize('NFC').toLocaleLowerCase()
  const value = norm(typed)
  if (!value) return false
  return ['burn', ...words, ...(Array.isArray(names) ? names : [names])].some(candidate => !!norm(candidate) && norm(candidate) === value)
}

/** The JSON a collectible sent to a wallet identity travels in (message box "collectibles_inbox"). */
export const COLLECTIBLES_INBOX = 'collectibles_inbox'

export interface CollectibleDelivery {
  contract?: string
  type: 'collectible'
  version: 1
  /** AtomicBEEF of the transaction that holds it */
  transaction: number[]
  outputIndex: number
  protocolID: [number, string]
  keyID: string
  name?: string
}

/** A delivery message's body, checked, or null. */
export function parseDelivery(body: unknown): CollectibleDelivery | null {
  let value: any = body
  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { return null } }
  if (!value || typeof value !== 'object' || value.type !== 'collectible' || value.version !== 1) return null
  if (!Array.isArray(value.transaction) || !value.transaction.length || !value.transaction.every((b: unknown) => Number.isInteger(b) && (b as number) >= 0 && (b as number) < 256)) return null
  if (!Number.isSafeInteger(value.outputIndex) || value.outputIndex < 0) return null
  const unlock = parseUnlockParams(JSON.stringify({ protocolID: value.protocolID, keyID: value.keyID, counterparty: 'self' }))
  if (!unlock) return null
  if (value.contract !== undefined && !validContract(value.contract)) return null
  return { contract: value.contract, type: 'collectible', version: 1, transaction: value.transaction, outputIndex: value.outputIndex, protocolID: unlock.protocolID as [number, string], keyID: unlock.keyID, name: typeof value.name === 'string' ? value.name.slice(0, 200) : undefined }
}
