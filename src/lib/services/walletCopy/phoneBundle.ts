/**
 * The phone's settings, made into this computer's (Copy from phone, docs/copy-to-phone.md §3.2).
 *
 * The phone sends `{ format: 'bsv-browser-local', v: 1, profiles: { [index]: SettingsBundle },
 * bookmarks: [{ url, title }] }`: per profile, the toolbox's settings backup (txNotes,
 * blockedApps, hideBalance, profileColor), and the browser's bookmarks. Each profile's part
 * becomes a local-data bundle for that wallet (services/localData), which `applyLocalData` merges
 * in (never wiping, this computer's own choice winning):
 *
 *   txNotes      → notes on payments, for the network copied
 *   blockedApps  → blocked apps
 *   hideBalance  → Hide balance (a setting of this computer)
 *   profileColor → the profile's colour
 *   bookmarks    → pinned apps (web addresses only), on every profile copied
 *
 * Pure apart from the default storage; anything malformed is left out.
 */
import { Utils } from '@bsv/sdk'
import { applyLocalData, LOCAL_DATA_FORMAT, LOCAL_DATA_VERSION, type LocalDataBundle } from '../localData'
import { PROFILE_COLOR_IDS } from '../walletColors'

const TXID = /^[0-9a-f]{64}$/i
const MAX_BOOKMARKS = 50

type PhoneProfileBundle = { txNotes?: unknown, blockedApps?: unknown, hideBalance?: unknown, profileColor?: unknown }

/** The profile id this computer keys recent and pinned apps by (base64 of the identity key). */
export const profileIdOf = (identityKey: string): string => Utils.toBase64(Utils.toArray(identityKey, 'hex'))

function bookmarkApps (bookmarks: unknown, now: number): Array<{ domain: string, name?: string, timestamp: number, isPinned: true }> {
  if (!Array.isArray(bookmarks)) return []
  const seen = new Set<string>()
  const apps: Array<{ domain: string, name?: string, timestamp: number, isPinned: true }> = []
  for (const b of bookmarks.slice(0, 500)) {
    let url: URL
    try { url = new URL(String((b as { url?: unknown })?.url ?? '')) } catch { continue }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
    const domain = url.host // as this computer keeps apps: the host, no scheme
    if (seen.has(domain) || domain.length > 255) continue
    seen.add(domain)
    const title = (b as { title?: unknown })?.title
    apps.push({ domain, ...(typeof title === 'string' && title.trim() ? { name: title.trim().slice(0, 200) } : {}), timestamp: now, isPinned: true })
    if (apps.length >= MAX_BOOKMARKS) break
  }
  return apps
}

/** This computer's local-data bundle for one copied profile, or null when there's nothing to bring. */
export function desktopBundleFromPhone (phone: unknown, profile: { index: number, identityKey: string }, chain: string, now = Date.now()): LocalDataBundle | null {
  const all = phone as { format?: unknown, profiles?: Record<string, PhoneProfileBundle>, bookmarks?: unknown } | null
  if (!all || all.format !== 'bsv-browser-local') return null
  const mine = (all.profiles && typeof all.profiles === 'object' ? all.profiles[String(profile.index)] : undefined) ?? {}
  const items: LocalDataBundle['items'] = {}

  if (mine.txNotes && typeof mine.txNotes === 'object' && !Array.isArray(mine.txNotes)) {
    const notes: Record<string, string> = {}
    for (const [txid, note] of Object.entries(mine.txNotes as Record<string, unknown>)) {
      if (TXID.test(txid) && typeof note === 'string' && note.trim()) notes[txid.toLowerCase()] = note.trim().slice(0, 500)
    }
    if (Object.keys(notes).length) items.notes = { [chain]: JSON.stringify(notes) }
  }

  if (Array.isArray(mine.blockedApps)) {
    const apps = mine.blockedApps
      .filter((a: any) => typeof a?.origin === 'string' && a.origin.length <= 255 && Number.isFinite(a?.blockedAt))
      .map((a: any) => ({ origin: a.origin, blockedAt: a.blockedAt }))
    if (apps.length) items.blockedApps = { '': JSON.stringify({ v: 1, apps }) }
  }

  if (mine.hideBalance === true) items.display = { hideBalance: '1' }
  if (typeof mine.profileColor === 'string' && (PROFILE_COLOR_IDS as readonly string[]).includes(mine.profileColor)) items.walletLook = { color: mine.profileColor }

  const pinned = bookmarkApps(all.bookmarks, now)
  if (pinned.length) items.apps = { '': JSON.stringify({ apps: pinned }) }

  if (!Object.keys(items).length) return null
  return { format: LOCAL_DATA_FORMAT, version: LOCAL_DATA_VERSION, createdAt: now, identityKey: profile.identityKey, chain, profileId: profileIdOf(profile.identityKey), items }
}

/** Merge the phone's settings into this computer, for every profile copied. Returns how many items were brought in. */
export function applyPhoneBundle (phone: unknown, profiles: Array<{ index: number, identityKey: string }>, chain: string, storage?: Parameters<typeof applyLocalData>[1]['storage']): number {
  let applied = 0
  for (const profile of profiles) {
    const bundle = desktopBundleFromPhone(phone, profile, chain)
    if (!bundle) continue
    const result = applyLocalData(bundle, { scope: { identityKey: profile.identityKey, chain, profileId: profileIdOf(profile.identityKey) }, mode: 'merge', ...(storage !== undefined ? { storage } : {}) })
    applied += Object.keys(result.applied).length
  }
  return applied
}
