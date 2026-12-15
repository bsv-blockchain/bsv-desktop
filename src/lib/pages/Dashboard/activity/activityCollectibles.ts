/**
 * The collectible an action moved, for its row (a thumbnail in place of the face) and its details
 * sheet (the picture, its name and collection). Kept free of React so it can be tested.
 *
 * What a transaction moved is read from what the wallet records about it (listActions):
 *   - sent or burned: the spent INPUT's source locking script is the collectible as it was here;
 *   - received or made here: a 1-sat ordinal OUTPUT of the transaction. It is still this wallet's
 *     while that output is unspent and in a basket, so the Collectibles page shows it.
 * Parsing is the Collectibles page's own (toCollectible / parseOrdinal): the same names, collections
 * and pictures, and nothing is asked of an outside service here.
 *
 * Batched: the actions the Collectibles page makes carry its labels (collectiblesWallet.ts), so one
 * listActions call for those labels (labelQueryMode 'any', with inputs, outputs and their scripts)
 * covers every such row on screen. The wallet lists oldest first, so the read starts at the newest
 * page when the count is known from an earlier read, else at the start (the whole list when it is
 * short), and only reads further pages when an action it was asked about wasn't on that one.
 * Results are kept by txid for the session (per wallet and network), so re-renders, Home and
 * Activity share them and never read the same transaction twice.
 *
 * Actions without those labels (a collectible an app made or delivered) are recognised where the
 * transaction is read anyway: the details sheet reads its one transaction's inputs and outputs
 * (actionFee.ts readActionWithParts) and hands the result to the same store.
 */
import type { WalletAction, WalletActionInput, WalletActionOutput, WalletInterface } from '@bsv/sdk'
import { toCollectible, type Collectible, type Picture } from '../Collectibles/collectiblesModel'
import { BURN_LABEL, RECEIVE_LABEL, SEND_LABEL } from '../Collectibles/collectiblesWallet'

/** The labels the Collectibles page puts on what it sends, burns and takes in. */
export const COLLECTIBLE_LABELS: readonly string[] = [SEND_LABEL, BURN_LABEL, RECEIVE_LABEL]

/** Whether the action carries one of the Collectibles page's labels. */
export function hasCollectibleLabel(action: Pick<WalletAction, 'labels'>): boolean {
  return (action.labels ?? []).some(label => COLLECTIBLE_LABELS.includes(label.trim().toLowerCase()))
}

export interface ActionCollectible {
  /** txid.vout: where it is now (`owned`), or where it was when this transaction moved it */
  outpoint: string
  /** as the Collectibles page names it; empty when the chain gives it no name */
  name: string
  number?: number
  /** the Collectibles page's collection id and name (empty when it can't be known: a spent input's basket isn't recorded) */
  collectionId: string
  collectionName: string
  picture: Picture
  /** 'input': this wallet spent it (sent or burned); 'output': it arrived or was made here */
  source: 'input' | 'output'
  /** still this wallet's: its output is unspent and in a basket the Collectibles page reads */
  owned: boolean
  /** the outpoint of a collectible this transaction spent from here (sent, burned or moved on), if any */
  spent?: string
}

/** A picture the row can show as a thumbnail: an image, inscribed or a b:// upload. */
export const hasThumbnail = (collectible: Pick<ActionCollectible, 'picture'> | null | undefined) =>
  !!collectible && (collectible.picture.kind === 'inline' || collectible.picture.kind === 'b')

function fromCollectible(item: Collectible, source: ActionCollectible['source'], owned: boolean, spent?: string): ActionCollectible {
  // Without a basket or metadata to name its collection, the page's fallback name ("<collection> #3")
  // would start with nothing: say only what the chain says.
  const name = item.collectionName ? item.name : (item.map.name ?? '').trim()
  return {
    outpoint: item.outpoint, name, number: item.number, collectionId: item.collectionName ? item.collectionId : '', collectionName: item.collectionName,
    picture: item.picture, source, owned, ...(spent ? { spent } : {}),
  }
}

/** Baskets the Collectibles page reads ("p …" baskets belong to permission modules and are never scanned). */
const readable = (basket: string | undefined) => !!basket && !basket.startsWith('p ')

/**
 * The collectible this action moved, from its inputs (with `sourceLockingScript`) and outputs
 * (with `lockingScript`), or null when it moved none. One kept here wins (it is still yours, and
 * the page can open it), then one spent from here, then any other ordinal output.
 */
export function collectibleOfAction(action: Pick<WalletAction, 'txid' | 'inputs' | 'outputs'>): ActionCollectible | null {
  const outputs: WalletActionOutput[] = action.outputs ?? []
  const inputs: WalletActionInput[] = action.inputs ?? []
  const fromOutput = (output: WalletActionOutput) => Number(output.satoshis) === 1 && output.lockingScript && action.txid
    ? toCollectible({ outpoint: `${action.txid}.${output.outputIndex}`, satoshis: 1, lockingScript: output.lockingScript, tags: output.tags }, output.basket || '')
    : null
  let spent: Collectible | null = null
  for (const input of inputs) {
    if (Number(input.sourceSatoshis) !== 1 || !input.sourceLockingScript) continue
    spent = toCollectible({ outpoint: input.sourceOutpoint, satoshis: 1, lockingScript: input.sourceLockingScript }, '')
    if (spent) break
  }
  for (const output of outputs) {
    if (!output.spendable || !readable(output.basket)) continue
    const item = fromOutput(output)
    if (item) return fromCollectible(item, 'output', true, spent?.outpoint)
  }
  if (spent) return fromCollectible(spent, 'input', false, spent.outpoint)
  for (const output of outputs) {
    const item = fromOutput(output)
    if (item) return fromCollectible(item, 'output', false)
  }
  return null
}

/** Rows read past the ones asked about, so a page also covers what has arrived since the last read. */
const SLACK = 5
const PAGE_MIN = 10
const PAGE_MAX = 100
/** At most this many pages for one batch (an old action asked about from a filtered list). */
const MAX_CALLS = 5

export interface LabelledRead {
  /** every action read, by txid: its collectible, or null when it moved none */
  found: Map<string, ActionCollectible | null>
  /** how many actions carry the labels (for the next read's starting page) */
  total: number
  calls: number
}

/**
 * Reads the labelled actions `want` (txids) in as few listActions calls as the wallet allows: one
 * page sized to `span` (how many labelled actions the screen holds) plus a little slack, starting
 * at the newest when `knownTotal` (the count from an earlier read) says where that is. Further
 * pages, newest first, only while something asked for is still missing.
 */
export async function readLabelledCollectibles(wallet: Pick<WalletInterface, 'listActions'>, originator: string, want: string[], options: { span?: number; knownTotal?: number } = {}): Promise<LabelledRead> {
  const missing = new Set(want)
  const found = new Map<string, ActionCollectible | null>()
  const limit = Math.min(PAGE_MAX, Math.max(PAGE_MIN, Math.max(options.span ?? 0, want.length) + SLACK))
  const ask = (offset: number) => wallet.listActions({
    labels: [...COLLECTIBLE_LABELS], labelQueryMode: 'any',
    includeInputs: true, includeInputSourceLockingScripts: true,
    includeOutputs: true, includeOutputLockingScripts: true,
    limit, offset,
  }, originator)
  const take = (actions: WalletAction[]) => {
    for (const action of actions) {
      if (!action.txid) continue
      found.set(action.txid, collectibleOfAction(action))
      missing.delete(action.txid)
    }
  }
  // The newest page as last counted, reaching SLACK past it for what arrived since.
  const guess = options.knownTotal === undefined ? 0 : Math.max(0, options.knownTotal - (limit - SLACK))
  const first = await ask(guess)
  take(first.actions)
  const total = first.totalActions
  const firstEnd = guess + first.actions.length
  let calls = 1
  // Then newest first (what arrived past the first page, then what is older than it), never
  // reading what the first page held again.
  let end = total
  while (missing.size && calls < MAX_CALLS) {
    if (end > guess && end <= firstEnd) end = guess
    if (end <= 0) break
    const start = Math.max(end > firstEnd ? firstEnd : 0, end - limit)
    const page = await ask(start)
    calls++
    if (!page.actions.length) break
    take(page.actions)
    end = start
  }
  return { found, total, calls }
}

type Listener = () => void

export interface CollectibleStore {
  /** what is known about one action: its collectible, null when it moved none, undefined when not known yet */
  get: (scope: string, txid: string | undefined) => ActionCollectible | null | undefined
  /** what a transaction moved, learnt elsewhere (the details sheet's own read) */
  set: (scope: string, txid: string, value: ActionCollectible | null) => void
  /**
   * Finds the collectibles of the labelled actions among `actions` not known yet: one batch read,
   * none when every one is known (or being read). A failed read is tried again next time.
   */
  resolve: (wallet: Pick<WalletInterface, 'listActions'>, originator: string, scope: string, actions: Array<Pick<WalletAction, 'txid' | 'labels'>>) => Promise<void>
  subscribe: (listener: Listener) => () => void
  /** changes whenever something is learnt (for useSyncExternalStore) */
  version: () => number
}

/** The session's store of what each action moved, per scope (wallet identifier and network). */
export function createCollectibleStore(): CollectibleStore {
  const known = new Map<string, ActionCollectible | null>()
  const reading = new Set<string>()
  const totals = new Map<string, number>()
  const listeners = new Set<Listener>()
  let version = 0
  const keyOf = (scope: string, txid: string) => `${scope}|${txid}`
  const changed = () => { version++; for (const listener of listeners) listener() }
  /** A collectible spent by a later transaction is no longer kept where an earlier one left it. */
  const forget = (scope: string, value: ActionCollectible | null) => {
    if (!value?.spent) return
    for (const [key, entry] of known) {
      if (entry?.owned && entry.outpoint === value.spent && key.startsWith(`${scope}|`)) known.set(key, { ...entry, owned: false })
    }
  }
  const store = (scope: string, txid: string, value: ActionCollectible | null) => {
    known.set(keyOf(scope, txid), value)
    forget(scope, value)
  }
  return {
    get: (scope, txid) => (txid ? known.get(keyOf(scope, txid)) : undefined),
    set: (scope, txid, value) => { store(scope, txid, value); changed() },
    async resolve(wallet, originator, scope, actions) {
      const labelled = actions.filter(action => action.txid && hasCollectibleLabel(action))
      const want = [...new Set(labelled.map(action => action.txid))].filter(txid => !known.has(keyOf(scope, txid)) && !reading.has(keyOf(scope, txid)))
      if (!want.length) return
      want.forEach(txid => reading.add(keyOf(scope, txid)))
      try {
        const { found, total } = await readLabelledCollectibles(wallet, originator, want, { span: labelled.length, knownTotal: totals.get(scope) })
        totals.set(scope, total)
        for (const [txid, value] of found) store(scope, txid, value)
        // Asked about and not among the labelled actions the wallet lists: nothing to show for it.
        for (const txid of want) if (!found.has(txid)) known.set(keyOf(scope, txid), null)
        changed()
      } catch { /* the next load asks again */ } finally {
        want.forEach(txid => reading.delete(keyOf(scope, txid)))
      }
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    version: () => version,
  }
}

/** This session's store, shared by every activity list and details sheet. */
export const actionCollectibles = createCollectibleStore()
