/**
 * The last balance and recent activity read for a wallet, kept in localStorage so Home and
 * Activity open on it (Phantom, 1Password) while the fresh read runs (hooks/useWalletOverview.ts).
 *
 * One entry per identity key and network. Only what the lists and the balance card show:
 * amounts, statuses, descriptions and labels of the most recent actions. No keys, no inputs or
 * outputs, nothing that could sign or spend. Not in WalletService's kept prefixes, so logging out
 * or removing the wallet clears it with the rest of the wallet's local state; locking keeps it.
 */
import type { WalletAction } from '@bsv/sdk'

export const OVERVIEW_CACHE_PREFIX = 'walletOverview-v1:'
/** Newest first, at most this many: Home shows 6, Activity's first page 30. */
export const CACHED_ACTIONS_LIMIT = 30
const MAX_LABELS = 20

export type CachedAction = Pick<WalletAction, 'txid' | 'satoshis' | 'status' | 'isOutgoing' | 'description' | 'labels' | 'version' | 'lockTime'>

export interface WalletOverviewCache {
  balance: number
  actions: CachedAction[]
  totalActions: number
  /** When the fresh read this came from finished (ms since the epoch). */
  savedAt: number
}

type ReadStorage = Pick<Storage, 'getItem'>
type WriteStorage = Pick<Storage, 'setItem'>

const browserStorage = (): Storage | undefined => {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined }
}

export function overviewCacheKey(identityKey: string, chain: string): string {
  return `${OVERVIEW_CACHE_PREFIX}${identityKey}:${chain}`
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)

/** Just the fields the UI reads; anything else the wallet returned is dropped. */
export function trimAction(action: WalletAction | CachedAction): CachedAction {
  const trimmed: CachedAction = {
    txid: String(action.txid),
    satoshis: action.satoshis,
    status: action.status,
    isOutgoing: !!action.isOutgoing,
    description: typeof action.description === 'string' ? action.description : '',
    version: action.version,
    lockTime: action.lockTime,
  }
  if (Array.isArray(action.labels)) trimmed.labels = action.labels.filter(label => typeof label === 'string').slice(0, MAX_LABELS)
  return trimmed
}

function validAction(value: unknown): value is CachedAction {
  if (!value || typeof value !== 'object') return false
  const action = value as Record<string, unknown>
  return typeof action.txid === 'string' && /^[0-9a-f]{64}$/i.test(action.txid)
    && isAmount(action.satoshis)
    && typeof action.status === 'string'
    && typeof action.isOutgoing === 'boolean'
    && typeof action.description === 'string'
    && isCount(action.version) && isCount(action.lockTime)
    && (action.labels === undefined || (Array.isArray(action.labels) && action.labels.every(label => typeof label === 'string')))
}

/** The saved overview, or null when there is none or it isn't one we wrote. */
export function readOverviewCache(identityKey: string | null | undefined, chain: string | null | undefined, storage: ReadStorage | undefined = browserStorage()): WalletOverviewCache | null {
  if (!identityKey || !chain) return null
  try {
    const raw = storage?.getItem(overviewCacheKey(identityKey, chain))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    const { balance, actions, totalActions, savedAt } = parsed
    if (!isAmount(balance) || !isCount(totalActions) || !isCount(savedAt) || !Array.isArray(actions)) return null
    if (actions.length > CACHED_ACTIONS_LIMIT || !actions.every(validAction)) return null
    return { balance, actions: actions.map(trimAction), totalActions: Math.max(totalActions, actions.length), savedAt }
  } catch { return null }
}

/** Saves a fresh read: the balance, the newest actions trimmed, and when. */
export function writeOverviewCache(
  identityKey: string | null | undefined,
  chain: string | null | undefined,
  overview: { balance: number | null; actions: ReadonlyArray<WalletAction | CachedAction>; totalActions: number },
  storage: WriteStorage | undefined = browserStorage(),
  now: () => number = Date.now,
): void {
  if (!identityKey || !chain || !isAmount(overview.balance)) return
  const actions = overview.actions.slice(0, CACHED_ACTIONS_LIMIT).map(trimAction).filter(validAction)
  const entry: WalletOverviewCache = { balance: overview.balance, actions, totalActions: Math.max(isCount(overview.totalActions) ? overview.totalActions : 0, actions.length), savedAt: now() }
  try { storage?.setItem(overviewCacheKey(identityKey, chain), JSON.stringify(entry)) } catch { /* storage full or unavailable: the next start reads fresh */ }
}
