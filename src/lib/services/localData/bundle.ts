/**
 * A bundle: this computer's own data for one wallet (registry.ts), collected to carry to another
 * computer, and brought in there without wiping anything.
 *
 *   { format: 'bsv-browser-local-data', version: 1, createdAt, identityKey, chain, profileId?,
 *     items: { <item id>: { <slot>: <stored text> } } }
 *
 * Bringing in merges, never wipes: lists (contacts, notes, blocked apps, apps) are joined by id
 * and the newer entry wins; a setting is only filled in where this computer has none, unless the
 * person chose to replace them. Items from a newer version that this one doesn't know are skipped.
 *
 * Pure: storage is passed in (localStorage by default), so it runs in tests.
 */
import { LOCAL_DATA_ITEMS, localDataItem, PERSONAL_ITEM_IDS, type LocalDataGroup, type LocalDataScope, type LocalDataStorage, type MergeMode } from './registry'

export const LOCAL_DATA_FORMAT = 'bsv-browser-local-data'
export const LOCAL_DATA_VERSION = 1
/** Largest bundle read back, in characters of JSON. */
export const MAX_BUNDLE_CHARS = 48 * 1024 * 1024

export interface LocalDataBundle {
  format: typeof LOCAL_DATA_FORMAT
  version: number
  /** ms since epoch */
  createdAt: number
  identityKey: string
  chain: string
  profileId?: string
  items: Record<string, Record<string, string>>
  /** Messages' history for this profile: gzipped parts (messaging/history.ts), base64 */
  messages?: LocalDataMessages
}

export interface LocalDataMessages { w: string; chats: number; parts: string[] }

/** The id the Messages history row uses in a summary and in a choice of items. */
export const MESSAGES_ITEM = 'messages'

export interface LocalDataSummaryRow {
  id: string
  /** translation key */
  label: string
  group: LocalDataGroup
  count: number
}

export interface ApplyResult {
  /** item id → slots written */
  applied: Record<string, number>
  /** item id → why it was left out */
  skipped: Record<string, 'other-wallet' | 'unknown' | 'not-chosen' | 'no-profile'>
  /** a setting read only at start-up changed (language, theme…): worth a restart */
  needsRestart: boolean
}

export function browserLocalData (): LocalDataStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** Everything worth carrying for this wallet, from this computer. */
export function collectLocalData (
  identityKey: string, chain: string,
  { profileId, storage = browserLocalData(), now = Date.now(), only }: { profileId?: string; storage?: LocalDataStorage | null; now?: number; only?: string[] } = {}
): LocalDataBundle {
  const scope: LocalDataScope = { identityKey, chain, profileId }
  const items: LocalDataBundle['items'] = {}
  for (const item of LOCAL_DATA_ITEMS) {
    if (only && !only.includes(item.id)) continue
    const slots: Record<string, string> = {}
    for (const [slot, key] of Object.entries(item.slots(scope, storage))) {
      let raw: string | null = null
      try { raw = storage?.getItem(key) ?? null } catch { /* unreadable: left out */ }
      const clean = raw === null ? null : item.clean(raw, slot)
      if (clean !== null) slots[slot] = clean
    }
    if (Object.keys(slots).length) items[item.id] = slots
  }
  return { format: LOCAL_DATA_FORMAT, version: LOCAL_DATA_VERSION, createdAt: now, identityKey, chain, ...(profileId ? { profileId } : {}), items }
}

/** What a bundle holds, item by item, for the sheet ("Address contacts 12"). Empty items are left out. */
export function summarizeLocalData (bundle: LocalDataBundle): LocalDataSummaryRow[] {
  return LOCAL_DATA_ITEMS.flatMap(item => {
    const slots = bundle.items[item.id]
    if (!slots) return []
    const count = Object.entries(slots).reduce((sum, [slot, raw]) => sum + item.count(raw, slot), 0)
    return count > 0 ? [{ id: item.id, label: item.label, group: item.group, count }] : []
  }).concat(bundle.messages && bundle.messages.parts.length ? [{ id: MESSAGES_ITEM, label: 'localdata_item_messages', group: 'people' as LocalDataGroup, count: bundle.messages.chats }] : [])
}

/** Reads a bundle back (after decryption); throws on anything that isn't one. Unknown items are kept, and skipped when applied. */
export function parseLocalDataBundle (text: string): LocalDataBundle {
  if (typeof text !== 'string' || text.length > MAX_BUNDLE_CHARS) throw new Error('Not a settings bundle')
  const value = JSON.parse(text)
  if (!value || value.format !== LOCAL_DATA_FORMAT || !Number.isSafeInteger(value.version) || value.version < 1) throw new Error('Not a settings bundle')
  if (typeof value.identityKey !== 'string' || typeof value.chain !== 'string' || !value.items || typeof value.items !== 'object' || Array.isArray(value.items)) throw new Error('Not a settings bundle')
  const items: LocalDataBundle['items'] = {}
  for (const [id, slots] of Object.entries(value.items as Record<string, unknown>)) {
    if (!slots || typeof slots !== 'object' || Array.isArray(slots)) continue
    const kept = Object.fromEntries(Object.entries(slots as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0].length <= 200))
    if (Object.keys(kept).length) items[id] = kept
  }
  return {
    format: LOCAL_DATA_FORMAT,
    version: value.version,
    createdAt: Number.isFinite(value.createdAt) ? value.createdAt : 0,
    identityKey: value.identityKey,
    chain: value.chain,
    ...(typeof value.profileId === 'string' && value.profileId ? { profileId: value.profileId } : {}),
    items,
    ...(parseMessages(value.messages) ? { messages: parseMessages(value.messages)! } : {}),
  }
}

function parseMessages (value: any): LocalDataMessages | undefined {
  if (!value || typeof value.w !== 'string' || !/^0[23][0-9a-f]{64}$/i.test(value.w) || !Array.isArray(value.parts)) return undefined
  const parts = value.parts.filter((p: unknown): p is string => typeof p === 'string' && /^[A-Za-z0-9+/=]+$/.test(p)).slice(0, 100_000)
  return parts.length ? { w: value.w, chats: Number.isSafeInteger(value.chats) && value.chats >= 0 ? value.chats : 0, parts } : undefined
}

const RESTART_KEYS = new Set(['userTheme', 'bsv-desktop-language', 'bsv-desktop-currency', 'autoLockMinutes', 'lockOnSystemSleep', 'bsv-desktop-direct-pay-v3'])

/**
 * Brings a bundle into this computer for `scope`'s wallet. Merge never removes anything here.
 * Items kept for one wallet are only brought into that same wallet (its identity key); their
 * keys are worked out again for it, so a profile with another id here still gets its apps.
 */
export function applyLocalData (
  bundle: LocalDataBundle,
  { scope, mode = 'merge', only, storage = browserLocalData() }: { scope: LocalDataScope; mode?: MergeMode; only?: string[]; storage?: LocalDataStorage | null }
): ApplyResult {
  const result: ApplyResult = { applied: {}, skipped: {}, needsRestart: false }
  if (!storage) return result
  const sameWallet = !!scope.identityKey && bundle.identityKey.toLowerCase() === scope.identityKey.toLowerCase()
  for (const [id, slots] of Object.entries(bundle.items)) {
    const item = localDataItem(id)
    if (!item) { result.skipped[id] = 'unknown'; continue }
    if (only && !only.includes(id)) { result.skipped[id] = 'not-chosen'; continue }
    if (item.scope === 'identity' && !sameWallet) { result.skipped[id] = 'other-wallet'; continue }
    const targets = item.slots(scope, storage, Object.keys(slots))
    if (!Object.keys(targets).length) { result.skipped[id] = 'no-profile'; continue }
    let written = 0
    for (const [slot, incomingRaw] of Object.entries(slots)) {
      const key = targets[slot]
      if (!key) continue
      const incoming = item.clean(incomingRaw, slot)
      if (incoming === null) continue
      let existing: string | null = null
      try { existing = storage.getItem(key) } catch { /* treated as none */ }
      const cleanExisting = existing === null ? null : item.clean(existing, slot)
      const next = item.merge(cleanExisting, incoming, mode, slot)
      if (next === existing) continue
      try { storage.setItem(key, next); written++ } catch { continue }
      if (RESTART_KEYS.has(key)) result.needsRestart = true
    }
    if (written) result.applied[id] = written
  }
  return result
}

/**
 * True when this computer already has some of the person's own data for the wallet (contacts,
 * notes, people paid, blocked apps). False on a computer the wallet was just restored on.
 */
export function hasLocalDataFor (identityKey: string, chain: string, storage: LocalDataStorage | null = browserLocalData()): boolean {
  const bundle = collectLocalData(identityKey, chain, { storage, only: [...PERSONAL_ITEM_IDS] })
  return summarizeLocalData(bundle).length > 0
}

/** Only the chosen items of a bundle (for saving part of it). */
export function pickLocalData (bundle: LocalDataBundle, ids: string[]): LocalDataBundle {
  const { messages, ...rest } = bundle
  return { ...rest, items: Object.fromEntries(Object.entries(bundle.items).filter(([id]) => ids.includes(id))), ...(messages && ids.includes(MESSAGES_ITEM) ? { messages } : {}) }
}

/** Window events that make open screens read their lists again after a bundle is brought in. */
export const LOCAL_DATA_REFRESH_EVENTS = ['blocked-apps-changed', 'recentAppsUpdated', 'wallet-color-changed', 'local-data-imported'] as const

/** Tells open screens to read again; `recentsKeys` are the "Pay again" lists that changed (their event names its list). */
export function announceLocalDataChange (recentsKeys: string[] = [], target: Pick<EventTarget, 'dispatchEvent'> | undefined = typeof window === 'undefined' ? undefined : window): void {
  if (!target || typeof CustomEvent !== 'function') return
  const send = (name: string, detail: Record<string, unknown>) => { try { target.dispatchEvent(new CustomEvent(name, { detail })) } catch { /* a listener failed; the rest still hear */ } }
  for (const name of LOCAL_DATA_REFRESH_EVENTS) send(name, {})
  for (const key of recentsKeys) send('payments-recents-changed', { key })
}
