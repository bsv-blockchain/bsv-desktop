/**
 * The order profiles are listed in, and which are hidden, for every wallet that has profiles.
 *
 * Display only: hiding a profile never deletes it (its money and keys stay), and the order never
 * changes a recovery-phrase profile's index (its derivation path). A layout names profiles by their
 * identity key, so it reads the same for recovery-phrase wallets (kept in the snapshot config by
 * MnemonicProfileWalletManager) and WAB / advanced wallets (kept on this computer, per wallet, in
 * localStorage: see readStoredProfileLayout).
 *
 * Two rules always hold: the open profile is never hidden, and at least one profile stays visible.
 * Pure apart from the default localStorage, so it is tested with an in-memory storage.
 */

export interface ProfileLayout {
  /** Identity keys in display order. Profiles missing from it follow, in the wallet's own order. */
  order: string[]
  /** Identity keys of hidden profiles. */
  hidden: string[]
}

export interface LayoutProfile {
  identityKey?: string
  active?: boolean
}

export const EMPTY_PROFILE_LAYOUT: ProfileLayout = Object.freeze({ order: [], hidden: [] }) as ProfileLayout

const IDENTITY_KEY = /^0[23][0-9a-f]{64}$/
const MAX_ENTRIES = 200

const keyList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const entry of raw) {
    if (typeof entry === 'string' && IDENTITY_KEY.test(entry) && !out.includes(entry)) out.push(entry)
    if (out.length >= MAX_ENTRIES) break
  }
  return out
}

/** Tolerant parse: anything unreadable becomes the empty layout (wallet order, nothing hidden). */
export function parseProfileLayout(raw: unknown): ProfileLayout {
  const obj = raw as Partial<ProfileLayout> | null | undefined
  if (!obj || typeof obj !== 'object') return { order: [], hidden: [] }
  return { order: keyList(obj.order), hidden: keyList(obj.hidden) }
}

const isOpen = (profile: LayoutProfile, activeIdentityKey?: string) =>
  !!profile.active || (!!activeIdentityKey && profile.identityKey === activeIdentityKey)

/** Every profile, in display order (hidden ones included). Stable for profiles the layout doesn't name. */
export function arrangeProfiles<T extends LayoutProfile>(profiles: T[], layout: ProfileLayout = EMPTY_PROFILE_LAYOUT): T[] {
  const rank = new Map(layout.order.map((key, index) => [key, index]))
  return profiles
    .map((profile, index) => ({ profile, index, rank: profile.identityKey !== undefined && rank.has(profile.identityKey) ? rank.get(profile.identityKey)! : Infinity }))
    .sort((a, b) => a.rank === b.rank ? a.index - b.index : a.rank - b.rank)
    .map(entry => entry.profile)
}

/** Whether the layout hides this profile. The open profile never counts as hidden. */
export function isProfileHidden(profile: LayoutProfile, layout: ProfileLayout, activeIdentityKey?: string): boolean {
  return !!profile.identityKey && layout.hidden.includes(profile.identityKey) && !isOpen(profile, activeIdentityKey)
}

/**
 * The profiles to offer in the switcher, the tray and the command palette: in display order,
 * hidden ones left out. The open profile always stays, and so does at least one profile.
 */
export function visibleProfiles<T extends LayoutProfile>(profiles: T[], layout: ProfileLayout = EMPTY_PROFILE_LAYOUT, activeIdentityKey?: string): T[] {
  const arranged = arrangeProfiles(profiles, layout)
  const visible = arranged.filter(profile => !isProfileHidden(profile, layout, activeIdentityKey))
  return visible.length > 0 ? visible : arranged.slice(0, 1)
}

export type HideRefusal = 'active' | 'last' | 'unknown'

/** Why this profile can't be hidden, or null when it can. */
export function hideRefusal(profiles: LayoutProfile[], layout: ProfileLayout, identityKey: string, activeIdentityKey?: string): HideRefusal | null {
  const target = profiles.find(profile => profile.identityKey === identityKey)
  if (!target) return 'unknown'
  if (isOpen(target, activeIdentityKey)) return 'active'
  const othersVisible = profiles.some(profile => profile !== target && !isProfileHidden(profile, layout, activeIdentityKey))
  return othersVisible ? null : 'last'
}

/** Drops keys of profiles that are gone (deleted, or a different wallet's). */
export function pruneProfileLayout(layout: ProfileLayout, profiles: LayoutProfile[]): ProfileLayout {
  const known = new Set(profiles.map(profile => profile.identityKey).filter(Boolean) as string[])
  return { order: layout.order.filter(key => known.has(key)), hidden: layout.hidden.filter(key => known.has(key)) }
}

/** Hides a profile; throws (with the reason as the message) when the rules don't allow it. */
export function hideProfile(layout: ProfileLayout, profiles: LayoutProfile[], identityKey: string, activeIdentityKey?: string): ProfileLayout {
  const refusal = hideRefusal(profiles, layout, identityKey, activeIdentityKey)
  if (refusal) throw new Error(refusal)
  const pruned = pruneProfileLayout(layout, profiles)
  return pruned.hidden.includes(identityKey) ? pruned : { ...pruned, hidden: [...pruned.hidden, identityKey] }
}

export function showProfile(layout: ProfileLayout, profiles: LayoutProfile[], identityKey: string): ProfileLayout {
  const pruned = pruneProfileLayout(layout, profiles)
  return { ...pruned, hidden: pruned.hidden.filter(key => key !== identityKey) }
}

/**
 * Moves a profile `delta` places (−1 up, +1 down) in the full list, hidden ones included (that is
 * the list Manage profiles shows). Out of range: the layout is returned unchanged.
 */
export function moveProfile(layout: ProfileLayout, profiles: LayoutProfile[], identityKey: string, delta: number): ProfileLayout {
  const keys = arrangeProfiles(profiles, layout).map(profile => profile.identityKey).filter(Boolean) as string[]
  const from = keys.indexOf(identityKey)
  const to = from + Math.trunc(delta)
  if (from < 0 || to < 0 || to >= keys.length || to === from) return layout
  const order = [...keys]
  order.splice(from, 1)
  order.splice(to, 0, identityKey)
  return { ...pruneProfileLayout(layout, profiles), order }
}

/** Delete profile's confirmation: the typed text names the profile (case and outer spaces aside). */
export const typedProfileName = (typed: string, name: string) => !!name.trim() && typed.trim().toLowerCase() === name.trim().toLowerCase()

// ---- Where a wallet's layout lives ----------------------------------------------------------------

/** localStorage, for wallets whose profiles aren't in the snapshot config (WAB / advanced): one entry per wallet. */
export const PROFILE_LAYOUT_PREFIX = 'bsv-desktop-profile-layout-v1:'

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const browserStorage = (): StorageLike | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/**
 * The wallet a profile list belongs to, for the storage key: its default profile's identity key
 * (the all-zero id in CWIStyleWalletManager), else the first profile's.
 */
export function profileLayoutWalletKey(profiles: Array<LayoutProfile & { id?: number[] }>): string | null {
  const root = profiles.find(profile => Array.isArray(profile.id) && profile.id.length > 0 && profile.id.every(x => x === 0)) ?? profiles[0]
  return root?.identityKey && IDENTITY_KEY.test(root.identityKey) ? root.identityKey : null
}

export function readStoredProfileLayout(walletKey: string | null, store: StorageLike | null = browserStorage()): ProfileLayout {
  if (!walletKey) return { order: [], hidden: [] }
  try {
    const raw = store?.getItem(PROFILE_LAYOUT_PREFIX + walletKey)
    return raw ? parseProfileLayout(JSON.parse(raw)) : { order: [], hidden: [] }
  } catch { return { order: [], hidden: [] } }
}

export function writeStoredProfileLayout(walletKey: string | null, layout: ProfileLayout, store: StorageLike | null = browserStorage()): void {
  if (!walletKey) return
  const clean = parseProfileLayout(layout)
  try {
    if (clean.order.length === 0 && clean.hidden.length === 0) store?.removeItem(PROFILE_LAYOUT_PREFIX + walletKey)
    else store?.setItem(PROFILE_LAYOUT_PREFIX + walletKey, JSON.stringify(clean))
  } catch { /* blocked storage: the order lasts until the app reloads */ }
}

/** A manager that keeps the layout itself (MnemonicProfileWalletManager, in the snapshot config). */
export interface LayoutKeepingManager {
  getProfileLayout: () => ProfileLayout
  setProfileLayout: (layout: ProfileLayout) => void
}

export function keepsProfileLayout(manager: unknown): manager is LayoutKeepingManager {
  const m = manager as Partial<LayoutKeepingManager> | null | undefined
  return !!m && typeof m.getProfileLayout === 'function' && typeof m.setProfileLayout === 'function'
}

/** The layout for this wallet: the manager's own, or the one kept on this computer. */
export function readProfileLayout(manager: unknown, profiles: Array<LayoutProfile & { id?: number[] }>, store: StorageLike | null = browserStorage()): ProfileLayout {
  if (keepsProfileLayout(manager)) {
    try { return parseProfileLayout(manager.getProfileLayout()) } catch { return { order: [], hidden: [] } }
  }
  return readStoredProfileLayout(profileLayoutWalletKey(profiles), store)
}

/**
 * Saves the layout where this wallet keeps it. Returns true when it went into the manager, so the
 * caller saves the snapshot (where recovery-phrase profiles are kept).
 */
export function saveProfileLayout(manager: unknown, profiles: Array<LayoutProfile & { id?: number[] }>, layout: ProfileLayout, store: StorageLike | null = browserStorage()): boolean {
  if (keepsProfileLayout(manager)) { manager.setProfileLayout(layout); return true }
  writeStoredProfileLayout(profileLayoutWalletKey(profiles), pruneProfileLayout(layout, profiles), store)
  return false
}
