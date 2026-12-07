/**
 * What of a person's own data lives only in this computer's localStorage, and how to carry it to
 * another computer ("Save settings and notes to a file" / "Bring settings and notes from a file").
 *
 * Each item names the storage keys it covers as *slots*: a slot is the part of the key that does
 * not depend on the wallet ('' for a key per identity, the network for a key per identity and
 * network, the key itself for a setting of this computer). A file holds slots, never full keys,
 * so when it is brought in the keys are worked out again for the wallet that opens it: a wallet
 * profile whose id differs on the new computer still gets its apps back.
 *
 * Left out on purpose: caches (favicons, manifests, identity lookups, the overview cache),
 * one-shot markers (tour seen, what's new, dismissed hints), anything secret (the snapshot, keys,
 * the recovery phrase), the permissions configuration (read only when the wallet starts, and a
 * security setting the person should choose again), payment outboxes and kept direct payments
 * (in-flight money that belongs to this device), and the muted-until time (it runs out).
 *
 * Pure: every function takes the storage it works on, so it runs in tests.
 */
import { ACTION_NOTES_PREFIX, parseNotes } from '../../pages/Dashboard/activity/actionNotes'
import { addressBookKey, parseAddressBook, serializeAddressBook, type Contact } from '../../pages/Dashboard/Contacts/contactsModel'
import { blockedAppsKey, blockHost, MAX_BLOCKED_APPS, type BlockedApp } from '../../components/permissions/blockedApps'
import { HISTORY_KEY_PREFIX, MAX_SITES } from '../../components/permissions/approvalHistory'
import { DURATION_KEY_PREFIX, durationsFor, type PromptKind } from '../../components/permissions/promptDuration'
import { forgottenStorageKey, parseRecents, RECENT_LIMIT, recentsStorageKey, type RecentRecipient } from '../../pages/Dashboard/Payments/recentRecipients'
import { AUTO_LOCK_KEY, LOCK_ON_SLEEP_KEY } from '../../components/shell/autoLock'
import { NOTIFICATIONS_KEY } from '../../utils/notificationSettings'
import { DIRECT_PAY_SETTINGS_KEY } from '../../utils/directPaySettings'
import { HIDE_BALANCE_KEY } from '../../pages/Dashboard/home/homeState'
import { SIDEBAR_COLLAPSED_KEY } from '../../navigation/sidebarState'
import { isProfileColorId } from '../walletColors'

/** The storage a bundle is read from and written to (localStorage, or a map in tests). */
export interface LocalDataStorage {
  getItem (key: string): string | null
  setItem (key: string, value: string): void
  removeItem? (key: string): void
  /** for finding which networks have data (optional: without it only main and test are looked at) */
  readonly length?: number
  key? (index: number): string | null
}

/** The wallet a bundle is collected for or brought into. */
export interface LocalDataScope {
  identityKey: string
  /** the open network; recorded in the file, and always looked at */
  chain: string
  /** base64 of the open profile's id (recent apps and approval history are kept by it) */
  profileId?: string
}

export type LocalDataGroup = 'people' | 'apps' | 'preferences'
/** How a value already on this computer meets one from a file. */
export type MergeMode = 'merge' | 'replace'

export interface LocalDataItem {
  id: string
  /** translation key of the plain label shown with its count */
  label: string
  group: LocalDataGroup
  /** what the slots are relative to: decides when a file's slots can be used here */
  scope: 'identity' | 'device'
  /** slot → storage key for this wallet; `known` lists slots seen in a file being brought in */
  slots (scope: LocalDataScope, storage: LocalDataStorage | null, known?: string[]): Record<string, string>
  /** a stored value cleaned for carrying, or null when there is nothing worth carrying */
  clean (raw: string, slot: string): string | null
  /** how many things a slot holds (contacts, notes, apps…); 1 for a setting */
  count (raw: string, slot: string): number
  /** the value to keep when `incoming` meets `existing` (null existing = nothing here yet) */
  merge (existing: string | null, incoming: string, mode: MergeMode, slot: string): string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const json = (raw: string | null): any => { if (!raw) return null; try { return JSON.parse(raw) } catch { return null } }
const NETWORK = /^[a-z]{2,8}$/
const DEFAULT_NETWORKS = ['main', 'test']

/** The networks this identity has data for under `prefix<identity>:<network>`, plus the open one and any a file brings. */
export function networksFor (prefix: string, scope: LocalDataScope, storage: LocalDataStorage | null, known: string[] = []): string[] {
  const found = new Set<string>([...DEFAULT_NETWORKS, scope.chain, ...known].filter(network => NETWORK.test(network)))
  const start = `${prefix}${scope.identityKey}:`
  try {
    const length = storage?.length ?? 0
    for (let i = 0; i < length; i++) {
      const key = storage?.key?.(i)
      if (key && key.startsWith(start) && NETWORK.test(key.slice(start.length))) found.add(key.slice(start.length))
    }
  } catch { /* the defaults are enough */ }
  return [...found]
}

const perNetwork = (prefix: string, keyFor: (identity: string, network: string) => string) =>
  (scope: LocalDataScope, storage: LocalDataStorage | null, known?: string[]): Record<string, string> =>
    scope.identityKey ? Object.fromEntries(networksFor(prefix, scope, storage, known).map(network => [network, keyFor(scope.identityKey, network)])) : {}

/**
 * A list kept as JSON, merged by id: both sides' entries are kept, and where both have one the
 * newer wins (by `timeOf`). With 'replace' the file's entry wins on a tie and on a conflict.
 */
function mergeLists<T> (existing: T[], incoming: T[], idOf: (row: T) => string, timeOf: (row: T) => number, mode: MergeMode): T[] {
  const byId = new Map<string, T>()
  for (const row of existing) byId.set(idOf(row), row)
  for (const row of incoming) {
    const id = idOf(row)
    const here = byId.get(id)
    if (!here || mode === 'replace' || timeOf(row) > timeOf(here)) byId.set(id, row)
  }
  return [...byId.values()]
}

/** A setting: brought in only when this computer has none, or when the person chose to replace. */
const scalarMerge = (existing: string | null, incoming: string, mode: MergeMode) => existing === null || mode === 'replace' ? incoming : existing

const oneOf = (...values: string[]) => (raw: string) => values.includes(raw) ? raw : null

// ---------------------------------------------------------------------------
// The items
// ---------------------------------------------------------------------------

const ADDRESS_BOOK_PREFIX = 'contacts-addresses-v1:'
const RECENTS_PREFIX = 'payments-recent-v1:'
const FORGOTTEN_PREFIX = 'payments-recent-forgotten-v1:'
const RECENT_APPS_PREFIX = 'brc100_recent_apps_'
const PROMPT_KINDS: PromptKind[] = ['protocol', 'basket', 'certificate', 'counterparty', 'group']

const addressContacts: LocalDataItem = {
  id: 'addressContacts',
  label: 'localdata_item_address_contacts',
  group: 'people',
  scope: 'identity',
  slots: perNetwork(ADDRESS_BOOK_PREFIX, addressBookKey),
  clean: raw => { const rows = parseAddressBook(raw); return rows.length ? serializeAddressBook(rows) : null },
  count: raw => parseAddressBook(raw).length,
  merge: (existing, incoming, mode) => serializeAddressBook(mergeLists<Contact>(parseAddressBook(existing), parseAddressBook(incoming), row => row.recipient, row => row.addedAt, mode)),
}

const notes: LocalDataItem = {
  id: 'notes',
  label: 'localdata_item_notes',
  group: 'people',
  scope: 'identity',
  slots: perNetwork(ACTION_NOTES_PREFIX, (identity, network) => `${ACTION_NOTES_PREFIX}${identity}:${network}`),
  clean: raw => { const value = parseNotes(raw); return Object.keys(value).length ? JSON.stringify(value) : null },
  count: raw => Object.keys(parseNotes(raw)).length,
  // Notes carry no time: on a conflict the note on this computer stays, unless replacing.
  merge: (existing, incoming, mode) => {
    const here = parseNotes(existing), there = parseNotes(incoming)
    return JSON.stringify(mode === 'replace' ? { ...here, ...there } : { ...there, ...here })
  },
}

const recentPeople: LocalDataItem = {
  id: 'recentPeople',
  label: 'localdata_item_recent_people',
  group: 'people',
  scope: 'identity',
  slots: (scope, storage, known) => {
    if (!scope.identityKey) return {}
    const networks = networksFor(RECENTS_PREFIX, scope, storage, (known ?? []).map(slot => slot.replace(/^forgotten:/, '')))
    return Object.fromEntries(networks.flatMap(network => [[network, recentsStorageKey(scope.identityKey, network)], [`forgotten:${network}`, forgottenStorageKey(scope.identityKey, network)]]))
  },
  clean: (raw, slot) => {
    if (slot.startsWith('forgotten:')) {
      const rows = json(raw)
      const list = Array.isArray(rows) ? rows.filter((row): row is string => typeof row === 'string' && row.length <= 80).map(row => row.toLowerCase()) : []
      return list.length ? JSON.stringify([...new Set(list)]) : null
    }
    const rows = parseRecents(raw)
    return rows.length ? JSON.stringify(rows) : null
  },
  count: (raw, slot) => slot.startsWith('forgotten:') ? 0 : parseRecents(raw).length,
  merge: (existing, incoming, mode, slot) => {
    if (slot.startsWith('forgotten:')) {
      const read = (value: string | null) => { const rows = json(value); return Array.isArray(rows) ? rows.filter((row): row is string => typeof row === 'string') : [] }
      return JSON.stringify([...new Set([...read(existing), ...read(incoming)].map(row => row.toLowerCase()))])
    }
    const merged = mergeLists<RecentRecipient>(parseRecents(existing), parseRecents(incoming), row => row.recipient.toLowerCase(), row => row.lastPaidAt, mode)
    return JSON.stringify(merged.sort((a, b) => b.lastPaidAt - a.lastPaidAt).slice(0, RECENT_LIMIT))
  },
}

interface StoredRecentApp { name?: string; iconImageUrl?: string; domain: string; timestamp: number; isPinned?: boolean }
const parseRecentApps = (raw: string | null): StoredRecentApp[] => {
  const value = json(raw)
  const apps = Array.isArray(value?.apps) ? value.apps : []
  const seen = new Set<string>()
  return apps.filter((app: any): app is StoredRecentApp => {
    if (!app || typeof app.domain !== 'string' || !app.domain || app.domain.length > 255 || seen.has(app.domain)) return false
    seen.add(app.domain)
    return true
  }).map((app: StoredRecentApp) => ({
    ...(typeof app.name === 'string' ? { name: app.name.slice(0, 200) } : {}),
    // An icon is kept only as a web address: a cached data URL is a cache, not the person's data.
    ...(typeof app.iconImageUrl === 'string' && /^https?:\/\//i.test(app.iconImageUrl) && app.iconImageUrl.length <= 2048 ? { iconImageUrl: app.iconImageUrl } : {}),
    domain: app.domain,
    timestamp: Number.isFinite(app.timestamp) ? app.timestamp : 0,
    ...(app.isPinned === true ? { isPinned: true } : {}),
  }))
}

const recentApps: LocalDataItem = {
  id: 'apps',
  label: 'localdata_item_apps',
  group: 'apps',
  scope: 'identity',
  slots: scope => scope.profileId ? { '': `${RECENT_APPS_PREFIX}${scope.profileId}` } : {},
  clean: raw => { const apps = parseRecentApps(raw); return apps.length ? JSON.stringify({ apps }) : null },
  count: raw => parseRecentApps(raw).length,
  merge: (existing, incoming, mode) => {
    const here = parseRecentApps(existing), there = parseRecentApps(incoming)
    const pinned = new Set([...here, ...there].filter(app => app.isPinned).map(app => app.domain))
    // Pinned on either computer stays pinned (unless replacing, when the file decides).
    const merged = mergeLists(here, there, app => app.domain, app => app.timestamp, mode)
      .map(app => ({ ...app, ...(mode === 'merge' && pinned.has(app.domain) ? { isPinned: true } : {}) }))
    return JSON.stringify({ apps: merged.sort((a, b) => b.timestamp - a.timestamp) })
  },
}

const parseBlocked = (raw: string | null): BlockedApp[] => {
  const value = json(raw)
  return value?.v === 1 && Array.isArray(value.apps)
    ? value.apps.filter((app: any): app is BlockedApp => app && typeof app.origin === 'string' && !!blockHost(app.origin) && Number.isFinite(app.blockedAt))
    : []
}

const blockedApps: LocalDataItem = {
  id: 'blockedApps',
  label: 'localdata_item_blocked_apps',
  group: 'apps',
  scope: 'identity',
  slots: scope => scope.identityKey ? { '': blockedAppsKey(scope.identityKey) } : {},
  clean: raw => { const apps = parseBlocked(raw); return apps.length ? JSON.stringify({ v: 1, apps }) : null },
  count: raw => parseBlocked(raw).length,
  merge: (existing, incoming, mode) => {
    const apps = mergeLists(parseBlocked(existing), parseBlocked(incoming), app => blockHost(app.origin), app => app.blockedAt, mode)
      .sort((a, b) => b.blockedAt - a.blockedAt).slice(0, MAX_BLOCKED_APPS)
    return JSON.stringify({ v: 1, apps })
  },
}

const parseHistory = (raw: string | null): Record<string, any> => {
  const value = json(raw)
  if (!value || typeof value.sites !== 'object' || !value.sites || Array.isArray(value.sites)) return {}
  return Object.fromEntries(Object.entries(value.sites as Record<string, any>).filter(([site, entry]) => site && site.length <= 255 && entry && typeof entry === 'object'))
}

const approvalHistory: LocalDataItem = {
  id: 'approvalHistory',
  label: 'localdata_item_approval_history',
  group: 'apps',
  scope: 'identity',
  slots: scope => scope.profileId ? { '': `${HISTORY_KEY_PREFIX}:${scope.profileId}` } : {},
  clean: raw => { const sites = parseHistory(raw); return Object.keys(sites).length ? JSON.stringify({ v: 1, sites }) : null },
  count: raw => Object.keys(parseHistory(raw)).length,
  merge: (existing, incoming, mode) => {
    const here = parseHistory(existing), there = parseHistory(incoming)
    const time = (entry: any) => Number.isFinite(entry?.updatedAt) ? entry.updatedAt : 0
    const sites: Record<string, any> = { ...here }
    for (const [site, entry] of Object.entries(there)) {
      if (!sites[site] || mode === 'replace' || time(entry) > time(sites[site])) sites[site] = entry
    }
    const kept = Object.entries(sites).sort((a, b) => time(b[1]) - time(a[1])).slice(0, MAX_SITES)
    return JSON.stringify({ v: 1, sites: Object.fromEntries(kept) })
  },
}

/** A setting of this computer: one key per slot, the slot being the key. */
function settings (id: string, label: string, valid: Record<string, (raw: string) => string | null>): LocalDataItem {
  return {
    id,
    label,
    group: 'preferences',
    scope: 'device',
    slots: () => Object.fromEntries(Object.keys(valid).map(key => [key, key])),
    clean: (raw, slot) => valid[slot]?.(raw) ?? null,
    count: (raw, slot) => valid[slot]?.(raw) === null ? 0 : 1,
    merge: (existing, incoming, mode) => scalarMerge(existing, incoming, mode),
  }
}

const display = settings('display', 'localdata_item_display', {
  userTheme: oneOf('light', 'dark', 'system'),
  'bsv-desktop-currency': raw => /^[A-Z]{3,5}$/.test(raw) ? raw : null,
  'bsv-desktop-language': raw => /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(raw) ? raw : null,
  [HIDE_BALANCE_KEY]: oneOf('1'),
  homeTab: oneOf('activity', 'apps'),
  [SIDEBAR_COLLAPSED_KEY]: oneOf('1'),
})

const locking = settings('locking', 'localdata_item_locking', {
  [AUTO_LOCK_KEY]: raw => /^\d{1,4}$/.test(raw) && Number(raw) > 0 ? raw : null,
  [LOCK_ON_SLEEP_KEY]: oneOf('0'),
})

const approvalChoices = settings('approvalChoices', 'localdata_item_approval_choices', Object.fromEntries(
  PROMPT_KINDS.map(kind => [`${DURATION_KEY_PREFIX}:${kind}`, (raw: string) => (durationsFor(kind) as string[]).includes(raw) ? raw : null])
))

const notifications = settings('notifications', 'localdata_item_notifications', {
  [NOTIFICATIONS_KEY]: oneOf('on', 'off'),
})

const directPay = settings('directPay', 'localdata_item_direct_pay', {
  // A TURN login is for testing and belongs to this computer: it is left behind.
  [DIRECT_PAY_SETTINGS_KEY]: raw => {
    const value = json(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const { turn: _turn, ...rest } = value
    return JSON.stringify(rest)
  },
})

const walletLook: LocalDataItem = {
  id: 'walletLook',
  label: 'localdata_item_wallet_look',
  group: 'preferences',
  scope: 'identity',
  slots: scope => scope.identityKey ? { color: `walletColor:${scope.identityKey.toLowerCase()}`, label: `walletLabel:${scope.identityKey.toLowerCase()}` } : {},
  clean: (raw, slot) => slot === 'color' ? (isProfileColorId(raw) ? raw : null) : (raw.trim() && raw.length <= 80 ? raw.trim() : null),
  count: () => 1,
  merge: (existing, incoming, mode) => scalarMerge(existing, incoming, mode),
}

/** Every item that can be carried, in the order the sheet lists them. */
export const LOCAL_DATA_ITEMS: readonly LocalDataItem[] = [
  addressContacts, notes, recentPeople,
  recentApps, blockedApps, approvalHistory, approvalChoices,
  display, locking, notifications, directPay, walletLook,
]

export const localDataItem = (id: string): LocalDataItem | undefined => LOCAL_DATA_ITEMS.find(item => item.id === id)

/** Items whose data was already on this computer for the wallet: the "moving from another computer?" check. */
export const PERSONAL_ITEM_IDS = ['addressContacts', 'notes', 'recentPeople', 'blockedApps'] as const
