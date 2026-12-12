/**
 * Wallet profiles for modern recovery-phrase wallets: one phrase, many wallets.
 *
 * Profile n is the wallet whose primary key is m/0'/n' and whose privileged key
 * is m/1'/n' (see `profilePaths`), the same scheme as BSV Wallet. Profile 0 is
 * the wallet every modern desktop wallet already has, so nothing changes for it.
 * Each profile has its own identity key, and so its own database file, monitor
 * and app permissions; the phrase and its backups are shared.
 *
 * The records follow the phone apps' profile store (`@bsv/expo-wallet-toolbox`,
 * core/profiles/profileStore.ts), so a phrase means the same profiles on every platform:
 *  - `name` is optional and private. An unnamed profile shows "Profile n+1" in the app's
 *    language (`profileLabel`); a label is never saved or sent as a name.
 *  - `network`: each profile runs on its own network. WalletService switches networks when
 *    a profile on another network opens.
 *  - `deleted`: a profile removed (on a phone, then copied here) stays as a marker. Its index
 *    is the derivation path, so it is never used again; profile 0 is never removed.
 *  - `restorePending`: the networks where a profile found by discovery still has a remote
 *    backup to bring in (services/profileDiscovery.ts).
 *
 * The manager exposes the same `listProfiles` / `addProfile` / `switchProfile`
 * surface as `CWIStyleWalletManager`, so the existing profile dialog drives it,
 * plus `renameProfile` (any profile, including the default one).
 * The profile list is not secret (indices, names, identity keys) and is saved in
 * the snapshot config by WalletService.
 *
 * Desktop also hides profiles (`hidden`) and orders them (`order`); both are display only
 * (services/profileOrder.ts) and stay on this device.
 */
import { SimpleWalletManager, PrivilegedKeyManager } from '@bsv/wallet-toolbox-client'
import { Utils } from '@bsv/sdk'
import { deriveMnemonicWallet } from '../utils/mnemonicRecovery'
import { isWalletNetwork, type WalletNetwork } from '../networkConfig'
import { profileLabel } from './profileLabel'
import type { WalletProfile } from '../types/WalletProfile'
import type { ProfileLayout } from './profileOrder'

export type MnemonicProfileRecord = {
  index: number
  /** Private name. Absent: the default label, "Profile n+1" (profileLabel). */
  name?: string
  /** Public. Recorded once derived so listing never repeats the seed derivation. */
  identityKey?: string
  /** The network this profile runs on. */
  network: WalletNetwork
  /** Networks whose remote backup still has to be restored here (set by discovery). */
  restorePending?: WalletNetwork[]
  /** Removed: kept as a marker so the index is never used again. Never profile 0. */
  deleted?: true
}

export type MnemonicProfilesState = {
  active: number
  profiles: MnemonicProfileRecord[]
  /** Display order, by index; profiles not in it follow by index. Optional (older snapshots have none). */
  order?: number[]
  /** Hidden profiles, by index: left out of the switcher, never the open one. Optional. */
  hidden?: number[]
}

export type MnemonicProfileMaterial = ReturnType<typeof deriveMnemonicWallet>

/** A profile as wallet copy and the profile sheet see it: `name` is the saved name ('' when unnamed). */
export type MnemonicProfileSummary = { index: number, name: string, label: string, identityKey: string, network: WalletNetwork, active: boolean }

/** A sanity bound, not a product limit (as on the phone). */
export const MAX_MNEMONIC_PROFILES = 100
/** Longest name for a new or renamed profile, in characters (as on the phone). */
export const MAX_PROFILE_NAME_LENGTH = 24
/** Longest saved name read back: names saved before the 24-character limit stay as they were. */
const MAX_SAVED_NAME_LENGTH = 60
const DEFAULT_NETWORK: WalletNetwork = 'main'

/** Trim and cap a name by character (an emoji is never split); undefined when nothing is left. */
export function normalizeProfileName(raw: unknown, max = MAX_PROFILE_NAME_LENGTH): string | undefined {
  if (typeof raw !== 'string') return undefined
  const name = Array.from(raw.trim()).slice(0, max).join('').trim()
  return name === '' ? undefined : name
}

/** The names older desktop versions saved for unnamed profiles: now the default label instead. */
function isOldDefaultName(name: string, index: number): boolean {
  return (index === 0 && name === 'Default') || name === `Profile ${index + 1}`
}

export function defaultMnemonicProfiles(network: WalletNetwork = DEFAULT_NETWORK): MnemonicProfilesState {
  return { active: 0, profiles: [{ index: 0, network }] }
}

/** The networks in `raw` that a wallet runs on, once each; undefined when none. */
function networkList(raw: unknown): WalletNetwork[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out = raw.filter((value, i) => isWalletNetwork(value) && raw.indexOf(value) === i) as WalletNetwork[]
  return out.length ? out : undefined
}

/** The live profile nearest `from` (the lower index on a tie). Profile 0 is always live. */
function nearestLive(profiles: MnemonicProfileRecord[], from: number): number {
  for (let d = 0; d < profiles.length; d++) {
    for (const i of [from - d, from + d]) if (profiles[i] && !profiles[i].deleted) return i
  }
  return 0
}

/**
 * Tolerant parse of the saved profile list. Anything unreadable becomes profile
 * 0 alone; the list is kept dense from 0 so every index names one record.
 * `network` is the wallet's network: records saved before profiles had their own take it.
 */
export function parseMnemonicProfiles(raw: unknown, network: WalletNetwork = DEFAULT_NETWORK): MnemonicProfilesState {
  const obj = raw as Partial<MnemonicProfilesState> | null | undefined
  if (!obj || !Array.isArray(obj.profiles)) return defaultMnemonicProfiles(network)
  const byIndex = new Map<number, MnemonicProfileRecord>()
  for (const entry of obj.profiles as unknown[]) {
    const r = entry as Partial<MnemonicProfileRecord> | null
    if (!r || !Number.isInteger(r.index) || r.index! < 0 || r.index! >= MAX_MNEMONIC_PROFILES || byIndex.has(r.index!)) continue
    const index = r.index!
    const saved = normalizeProfileName(r.name, MAX_SAVED_NAME_LENGTH)
    const name = saved && !isOldDefaultName(saved, index) ? saved : undefined
    const restorePending = networkList(r.restorePending)
    byIndex.set(index, {
      index,
      ...(name ? { name } : {}),
      ...(typeof r.identityKey === 'string' && /^0[23][0-9a-f]{64}$/.test(r.identityKey) ? { identityKey: r.identityKey } : {}),
      network: isWalletNetwork(r.network) ? r.network : network,
      ...(restorePending ? { restorePending } : {}),
      // Profile 0 anchors the phrase: it is never removed.
      ...(r.deleted === true && index !== 0 ? { deleted: true as const } : {}),
    })
  }
  const profiles: MnemonicProfileRecord[] = []
  for (let i = 0; byIndex.has(i); i++) profiles.push(byIndex.get(i)!)
  if (profiles.length === 0) return defaultMnemonicProfiles(network)
  const stored = Number.isInteger(obj.active) && obj.active! >= 0 && obj.active! < profiles.length ? obj.active! : 0
  // Never rest on a removed profile.
  const active = profiles[stored].deleted ? nearestLive(profiles, stored) : stored
  return withLayout({ active, profiles }, indexList(obj.order, profiles.length), indexList(obj.hidden, profiles.length))
}

/** Distinct whole numbers below `count`, in the order given; anything else is dropped. */
function indexList(raw: unknown, count: number): number[] {
  if (!Array.isArray(raw)) return []
  const out: number[] = []
  for (const value of raw) if (Number.isInteger(value) && value >= 0 && value < count && !out.includes(value)) out.push(value)
  return out
}

/** The state with `order` and `hidden` set (left out when empty). The open profile is never hidden; removed ones are in neither. */
function withLayout(state: MnemonicProfilesState, order: number[], hidden: number[]): MnemonicProfilesState {
  const { order: _o, hidden: _h, ...base } = state
  const live = (index: number) => !state.profiles[index]?.deleted
  const ordered = order.filter(live)
  const shown = hidden.filter(index => live(index) && index !== state.active)
  return { ...base, ...(ordered.length ? { order: ordered } : {}), ...(shown.length ? { hidden: shown } : {}) }
}

export class MnemonicProfileWalletManager extends SimpleWalletManager {
  private _profiles: MnemonicProfilesState

  constructor(
    adminOriginator: string,
    walletBuilder: (primaryKey: number[], privilegedKeyManager: PrivilegedKeyManager) => Promise<any>,
    private readonly getMnemonic: () => string | null | undefined,
    profiles: MnemonicProfilesState = defaultMnemonicProfiles(),
    /** The network the wallet is on now: a new profile starts there. */
    private readonly currentNetwork: () => WalletNetwork = () => DEFAULT_NETWORK
  ) {
    super(adminOriginator, walletBuilder as any)
    this._profiles = parseMnemonicProfiles(profiles, currentNetwork())
  }

  get profileState(): MnemonicProfilesState {
    const { order, hidden } = this._profiles
    return {
      active: this._profiles.active,
      profiles: this._profiles.profiles.map(p => ({ ...p, ...(p.restorePending ? { restorePending: [...p.restorePending] } : {}) })),
      ...(order?.length ? { order: [...order] } : {}),
      ...(hidden?.length ? { hidden: [...hidden] } : {}),
    }
  }

  /** The display order and hidden profiles, by identity key (services/profileOrder.ts). */
  getProfileLayout(): ProfileLayout {
    const keyOf = (index: number) => { const record = this._profiles.profiles[index]; return record && !record.deleted ? this.identityKeyOf(record) : null }
    return {
      order: (this._profiles.order ?? []).map(keyOf).filter((key): key is string => !!key),
      hidden: (this._profiles.hidden ?? []).map(keyOf).filter((key): key is string => !!key),
    }
  }

  /**
   * Saves the display order and hidden profiles (the caller saves the snapshot). Unknown keys are
   * dropped; the open profile stays visible. Indices never change.
   */
  setProfileLayout(layout: ProfileLayout): void {
    const indexOf = new Map(this.liveRecords().map(record => [this.identityKeyOf(record), record.index]))
    const toIndices = (keys: unknown) => Array.isArray(keys) ? keys.map(key => indexOf.get(key)).filter((index): index is number => index !== undefined) : []
    this._profiles = withLayout(this._profiles, indexList(toIndices(layout?.order), this._profiles.profiles.length), indexList(toIndices(layout?.hidden), this._profiles.profiles.length))
  }

  /** The primary key of the wallet that is open, if any. */
  get openPrimaryKey(): number[] | undefined {
    return (this as any).primaryKey
  }

  private get hasWallet(): boolean {
    return !!(this as any).underlying
  }

  get activeProfileIndex(): number {
    return this._profiles.active
  }

  get activeProfileRecord(): MnemonicProfileRecord {
    return { ...this._profiles.profiles[this._profiles.active] }
  }

  /** The network of the profile with this id. Throws when there is no such live profile. */
  networkOf(profileId: number[]): WalletNetwork {
    return this.findLive(Utils.toHex(profileId)).network
  }

  /**
   * Makes the profile with this id the open one without building it, for a switch that
   * reopens the whole wallet on that profile's network (WalletService).
   */
  selectProfile(profileId: number[]): void {
    const target = this.findLive(Utils.toHex(profileId))
    this._profiles = withLayout({ ...this._profiles, active: target.index }, this._profiles.order ?? [], this._profiles.hidden ?? [])
  }

  /** The open profile now runs on `network` (a network change in Settings moves only the open profile). */
  setActiveProfileNetwork(network: WalletNetwork): void {
    const active = this._profiles.active
    this._profiles = { ...this._profiles, profiles: this._profiles.profiles.map(p => p.index === active ? { ...p, network } : p) }
  }

  /** The index of the live profile whose primary key is `keyHex` (derived from the saved phrase), if any. */
  profileIndexOfKey(keyHex: string): number | undefined {
    const hex = keyHex.trim().toLowerCase()
    for (const record of this.liveRecords()) {
      if (this.deriveProfile(record.index).keyHex === hex) return record.index
    }
    return undefined
  }

  /** Keys of profile `index` from the saved phrase. */
  deriveProfile(index: number): MnemonicProfileMaterial {
    const mnemonic = this.getMnemonic()?.trim()
    if (!mnemonic) throw new Error("The recovery phrase isn't saved on this device.")
    return deriveMnemonicWallet(mnemonic, index)
  }

  /** Open the active profile, from already-derived material when the caller has it. */
  async unlockActiveProfile(material?: MnemonicProfileMaterial): Promise<void> {
    const keys = material ?? this.deriveProfile(this._profiles.active)
    if (keys.profileIndex !== this._profiles.active) throw new Error('These keys belong to a different profile.')
    await this.openProfile(keys)
  }

  /** The live profiles, with saved name, label, identity key and network (wallet copy offers them by index). */
  profileRecords(): MnemonicProfileSummary[] {
    return this.liveRecords().map(record => ({
      index: record.index,
      name: record.name ?? '',
      label: profileLabel(record),
      identityKey: this.identityKeyOf(record),
      network: record.network,
      active: record.index === this._profiles.active,
    }))
  }

  /** The indices of removed profiles (wallet copy sends them, so a removal stays a removal). */
  removedIndices(): number[] {
    return this._profiles.profiles.filter(p => p.deleted).map(p => p.index)
  }

  listProfiles(): WalletProfile[] {
    return this.liveRecords().map(record => {
      const identityKey = this.identityKeyOf(record)
      return {
        id: Utils.toArray(identityKey, 'hex'),
        name: profileLabel(record),
        createdAt: null,
        active: record.index === this._profiles.active,
        identityKey,
      }
    })
  }

  /**
   * Take on profiles copied from another device (wallet copy): each at its own index, with its
   * name. Indices stay dense from 0. A gap (profiles 0 and 2 copied) gets an unnamed live
   * profile 1, as adding them in order would, unless the other device marks that index removed
   * (`removed`): then it is kept as a removed marker. A name already in use gets " (2)".
   * Profile 0 opens unless `keepActive`. New profiles run on `network` (the copy's network).
   * For a wallet not yet opened: the caller unlocks profile 0 next and saves the snapshot.
   */
  adoptProfiles(
    copied: Array<{ index: number, name?: string }>,
    { keepNames = false, keepActive = false, removed = [], network = this.currentNetwork() }: { keepNames?: boolean, keepActive?: boolean, removed?: number[], network?: WalletNetwork } = {}
  ): void {
    const byIndex = new Map(copied.filter(p => Number.isInteger(p.index) && p.index >= 0 && p.index < MAX_MNEMONIC_PROFILES).map(p => [p.index, normalizeProfileName(p.name)]))
    const removedHere = new Set(removed.filter(index => Number.isInteger(index) && index > 0 && index < MAX_MNEMONIC_PROFILES && !byIndex.has(index)))
    const top = Math.max(0, ...byIndex.keys(), ...removedHere, this._profiles.profiles.length - 1)
    const profiles: MnemonicProfileRecord[] = []
    const taken = new Set<string>()
    for (let index = 0; index <= top; index++) {
      const existing = this._profiles.profiles[index]
      // A profile the other device removed and that this device doesn't have stays removed.
      if (!existing && removedHere.has(index)) {
        profiles.push({ index, network, deleted: true })
        continue
      }
      // Copying again into a wallet here: its own names stay; only new profiles take the other device's.
      const fromCopy = byIndex.get(index)
      const preferred = keepNames && existing && !existing.deleted ? existing.name : (byIndex.has(index) ? fromCopy : existing?.name)
      let name = preferred
      if (name) {
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${Array.from(preferred!).slice(0, MAX_PROFILE_NAME_LENGTH - 5).join('')} (${n})`
        taken.add(name.toLowerCase())
      }
      // A copied profile is live here, even one this device had marked removed.
      const record: MnemonicProfileRecord = existing ? { ...existing } : { index, network }
      delete record.deleted
      if (name) record.name = name
      else delete record.name
      profiles.push(record)
    }
    // Two live profiles never show the same text: a copied name that is another profile's default label gets " (2)".
    const labels = new Set(profiles.filter(p => !p.deleted && !p.name).map(p => profileLabel(p).toLowerCase()))
    for (const record of profiles) {
      if (record.deleted || !record.name || !labels.has(record.name.toLowerCase())) continue
      const base = Array.from(record.name).slice(0, MAX_PROFILE_NAME_LENGTH - 5).join('')
      let n = 2
      while (labels.has(`${base} (${n})`.toLowerCase()) || taken.has(`${base} (${n})`.toLowerCase())) n++
      record.name = `${base} (${n})`
      taken.add(record.name.toLowerCase())
    }
    const active = keepActive && !profiles[this._profiles.active]?.deleted ? this._profiles.active : 0
    this._profiles = withLayout({ active, profiles }, this._profiles.order ?? [], this._profiles.hidden ?? [])
  }

  /** Append the next profile, on the wallet's current network. Does not switch to it, like CWIStyleWalletManager. */
  async addProfile(name: string): Promise<number[]> {
    const trimmed = this.checkName(name)
    const index = this._profiles.profiles.length
    if (index >= MAX_MNEMONIC_PROFILES) throw new Error("You've reached the maximum number of profiles.")
    const { identityKey } = this.deriveProfile(index)
    this._profiles = { ...this._profiles, profiles: [...this._profiles.profiles, { index, ...(trimmed ? { name: trimmed } : {}), identityKey, network: this.currentNetwork() }] }
    return Utils.toArray(identityKey, 'hex')
  }

  /**
   * A profile found by discovery: added only when `index` is the next free slot, so a second
   * discovery of the same phrase adds nothing. It runs on `network` and has a backup to restore
   * on each of `chains`. Returns whether it was added.
   */
  registerDiscoveredProfile(index: number, network: WalletNetwork, chains: WalletNetwork[]): boolean {
    if (index !== this._profiles.profiles.length || index >= MAX_MNEMONIC_PROFILES || !isWalletNetwork(network)) return false
    const restorePending = networkList(chains)
    this._profiles = { ...this._profiles, profiles: [...this._profiles.profiles, { index, network, ...(restorePending ? { restorePending } : {}) }] }
    return true
  }

  /** The backup on `network` for profile `index` is restored (or there was none). */
  clearRestorePending(index: number, network: WalletNetwork): void {
    this._profiles = {
      ...this._profiles,
      profiles: this._profiles.profiles.map(p => {
        if (p.index !== index || !p.restorePending) return p
        const left = p.restorePending.filter(chain => chain !== network)
        const { restorePending: _r, ...rest } = p
        return left.length ? { ...rest, restorePending: left } : rest
      }),
    }
  }

  /** Names are display only; the index (derivation path) is what identifies a profile. An empty name brings back the default label. */
  async renameProfile(profileId: number[], name: string): Promise<void> {
    const target = this.findLive(Utils.toHex(profileId))
    const trimmed = this.checkName(name, target.index)
    this._profiles = {
      ...this._profiles,
      profiles: this._profiles.profiles.map(p => {
        if (p.index !== target.index) return p
        const { name: _n, ...rest } = p
        return trimmed ? { ...rest, name: trimmed } : rest
      }),
    }
  }

  /**
   * Rebuild the wallet with another profile's keys, on the same network. A failure reopens the
   * previous profile. A profile on another network opens through WalletService, which switches
   * the network as well.
   */
  async switchProfile(profileId: number[]): Promise<void> {
    const target = this.findLive(Utils.toHex(profileId))
    const previous = this._profiles.active
    if (target.index === previous && this.authenticated && this.hasWallet) return
    if (target.network !== this.currentNetwork()) throw new Error('This profile runs on another network.')
    const material = this.deriveProfile(target.index)
    // Active before the build, so the wallet builder already sees the new profile.
    // (Opening a hidden profile shows it again: the open profile is never hidden.)
    const before = this._profiles
    this._profiles = withLayout({ ...before, active: target.index }, before.order ?? [], before.hidden ?? [])
    try {
      await this.openProfile(material)
    } catch (error) {
      this._profiles = before
      try {
        await this.openProfile(this.deriveProfile(previous))
      } catch (restoreError) {
        console.error('[MnemonicProfileWalletManager] Previous profile could not reopen:', restoreError)
      }
      throw error
    }
  }

  private liveRecords(): MnemonicProfileRecord[] {
    return this._profiles.profiles.filter(p => !p.deleted)
  }

  private findLive(identityKey: string): MnemonicProfileRecord {
    const target = this.liveRecords().find(record => this.identityKeyOf(record) === identityKey)
    if (!target) throw new Error('Profile not found.')
    return target
  }

  /**
   * A new name, or undefined for the default label. Two live profiles never show the same
   * text: a name may not match another profile's name or default label.
   */
  private checkName(name: string, exceptIndex?: number): string | undefined {
    const trimmed = normalizeProfileName(name)
    if (!trimmed) return undefined
    const lower = trimmed.toLowerCase()
    if (this.liveRecords().some(p => p.index !== exceptIndex && profileLabel(p).toLowerCase() === lower)) {
      throw new Error(`Profile name "${trimmed}" is already in use.`)
    }
    return trimmed
  }

  private identityKeyOf(record: MnemonicProfileRecord): string {
    if (!record.identityKey) record.identityKey = this.deriveProfile(record.index).identityKey
    return record.identityKey
  }

  private async openProfile(material: MnemonicProfileMaterial): Promise<void> {
    // Stamped before the build, so the builder can name the profile without deriving again.
    const record = this._profiles.profiles[material.profileIndex]
    if (record && !record.identityKey) record.identityKey = material.identityKey
    // A profile runs on the network it is opened on (a wallet made on a test network starts there).
    if (record) record.network = this.currentNetwork()
    // SimpleWalletManager refuses to build twice; drop the current wallet first.
    if (this.authenticated) this.destroy()
    await this.providePrimaryKey(material.keyBytes)
    await this.providePrivilegedKeyManager(new PrivilegedKeyManager(async () => material.privilegedKey))
    // WalletService's builder reports failure by returning null rather than throwing.
    if (!this.hasWallet) {
      this.destroy()
      throw new Error("This profile couldn't be opened. Try again.")
    }
  }
}
