/**
 * Wallet profiles for modern recovery-phrase wallets: one phrase, many wallets.
 *
 * Profile n is the wallet whose primary key is m/0'/n' and whose privileged key
 * is m/1'/n' (see `profilePaths`), the same scheme as BSV Wallet. Profile 0 is
 * the wallet every modern desktop wallet already has, so nothing changes for it.
 * Each profile has its own identity key, and so its own database file, monitor
 * and app permissions; the phrase and its backups are shared.
 *
 * The manager exposes the same `listProfiles` / `addProfile` / `switchProfile`
 * surface as `CWIStyleWalletManager`, so the existing profile dialog drives it,
 * plus `renameProfile` (any profile, including the default one).
 * The profile list is not secret (indices, names, identity keys) and is saved in
 * the snapshot config by WalletService.
 *
 * Indices are append-only and never reused: a profile's index is its derivation
 * path. On a new device, adding profiles in the same order brings back the same
 * identities. So a profile is never deleted, only hidden (`hidden`), and the
 * order it is listed in (`order`) is display only (services/profileOrder.ts).
 *
 * A wallet first opened with a private key keeps that wallet when it gets a recovery phrase
 * ("Add a recovery phrase"): it becomes an imported profile (`imported`), listed first, opened with
 * its own key (kept in the vault, `getImportedKey`), never derived from the phrase. While one is
 * open, `openImported` names it and `active` keeps the last phrase profile. Until a phrase profile
 * is added, profile 0 is held back (`firstUnused`): the phrase anchors the wallet, and the first
 * "Add profile" brings profile 0 in under the name given.
 */
import { SimpleWalletManager, PrivilegedKeyManager } from '@bsv/wallet-toolbox-client'
import { PrivateKey, Utils } from '@bsv/sdk'
import { deriveMnemonicWallet } from '../utils/mnemonicRecovery'
import type { WalletProfile } from '../types/WalletProfile'
import type { ProfileLayout } from './profileOrder'

export type MnemonicProfileRecord = {
  index: number
  name: string
  /** Public. Recorded once derived so listing never repeats the seed derivation. */
  identityKey?: string
}

/** A wallet opened with its own private key, kept beside the phrase's profiles. */
export type ImportedProfileRecord = {
  identityKey: string
  name: string
}

export type MnemonicProfilesState = {
  active: number
  profiles: MnemonicProfileRecord[]
  /** Wallets opened with their own key (never derived), by identity key. Optional. */
  imported?: ImportedProfileRecord[]
  /** The imported wallet that is open, if one is. Optional. */
  openImported?: string
  /** Profile 0 not brought in yet (a wallet upgraded from a private key). Optional. */
  firstUnused?: true
  /** Display order, by index; profiles not in it follow by index. Optional (older snapshots have none). */
  order?: number[]
  /** Hidden profiles, by index: left out of the switcher, never the open one. Optional. */
  hidden?: number[]
}

export type MnemonicProfileMaterial = ReturnType<typeof deriveMnemonicWallet>

/** A sanity bound, not a product limit. */
export const MAX_MNEMONIC_PROFILES = 100
export const MAX_PROFILE_NAME_LENGTH = 60
const DEFAULT_PROFILE_NAME = 'Default'

const defaultName = (index: number) => index === 0 ? DEFAULT_PROFILE_NAME : `Profile ${index + 1}`

export function defaultMnemonicProfiles(): MnemonicProfilesState {
  return { active: 0, profiles: [{ index: 0, name: DEFAULT_PROFILE_NAME }] }
}

/**
 * Tolerant parse of the saved profile list. Anything unreadable becomes profile
 * 0 alone; the list is kept dense from 0 so every index names one record.
 */
export function parseMnemonicProfiles(raw: unknown): MnemonicProfilesState {
  const obj = raw as Partial<MnemonicProfilesState> | null | undefined
  if (!obj || !Array.isArray(obj.profiles)) return defaultMnemonicProfiles()
  const byIndex = new Map<number, MnemonicProfileRecord>()
  for (const entry of obj.profiles as unknown[]) {
    const r = entry as Partial<MnemonicProfileRecord> | null
    if (!r || !Number.isInteger(r.index) || r.index! < 0 || r.index! >= MAX_MNEMONIC_PROFILES || byIndex.has(r.index!)) continue
    const name = typeof r.name === 'string' ? r.name.trim().slice(0, MAX_PROFILE_NAME_LENGTH) : ''
    byIndex.set(r.index!, {
      index: r.index!,
      name: name || defaultName(r.index!),
      ...(typeof r.identityKey === 'string' && /^0[23][0-9a-f]{64}$/.test(r.identityKey) ? { identityKey: r.identityKey } : {}),
    })
  }
  const profiles: MnemonicProfileRecord[] = []
  for (let i = 0; byIndex.has(i); i++) profiles.push(byIndex.get(i)!)
  if (profiles.length === 0) return defaultMnemonicProfiles()
  const active = Number.isInteger(obj.active) && obj.active! >= 0 && obj.active! < profiles.length ? obj.active! : 0
  const imported = parseImported(obj.imported)
  const openImported = typeof obj.openImported === 'string' && imported.some(p => p.identityKey === obj.openImported) ? obj.openImported : undefined
  return withLayout({
    active, profiles,
    ...(imported.length ? { imported } : {}),
    ...(openImported ? { openImported } : {}),
    ...(obj.firstUnused === true && imported.length ? { firstUnused: true as const } : {}),
  }, indexList(obj.order, profiles.length), indexList(obj.hidden, profiles.length))
}

function parseImported(raw: unknown): ImportedProfileRecord[] {
  if (!Array.isArray(raw)) return []
  const out: ImportedProfileRecord[] = []
  for (const entry of raw) {
    const r = entry as Partial<ImportedProfileRecord> | null
    if (!r || typeof r.identityKey !== 'string' || !/^0[23][0-9a-f]{64}$/.test(r.identityKey) || out.some(p => p.identityKey === r.identityKey)) continue
    const name = typeof r.name === 'string' ? r.name.trim().slice(0, MAX_PROFILE_NAME_LENGTH) : ''
    out.push({ identityKey: r.identityKey, name: name || DEFAULT_PROFILE_NAME })
  }
  return out
}

/** Distinct whole numbers below `count`, in the order given; anything else is dropped. */
function indexList(raw: unknown, count: number): number[] {
  if (!Array.isArray(raw)) return []
  const out: number[] = []
  for (const value of raw) if (Number.isInteger(value) && value >= 0 && value < count && !out.includes(value)) out.push(value)
  return out
}

/** The state with `order` and `hidden` set (left out when empty). The open profile is never hidden. */
function withLayout(state: MnemonicProfilesState, order: number[], hidden: number[]): MnemonicProfilesState {
  const { order: _o, hidden: _h, ...base } = state
  const shown = hidden.filter(index => state.openImported || index !== state.active)
  return { ...base, ...(order.length ? { order } : {}), ...(shown.length ? { hidden: shown } : {}) }
}

export class MnemonicProfileWalletManager extends SimpleWalletManager {
  private _profiles: MnemonicProfilesState

  constructor(
    adminOriginator: string,
    walletBuilder: (primaryKey: number[], privilegedKeyManager: PrivilegedKeyManager) => Promise<any>,
    private readonly getMnemonic: () => string | null | undefined,
    profiles: MnemonicProfilesState = defaultMnemonicProfiles(),
    /** An imported wallet's private key (hex), from the vault. */
    private readonly getImportedKey: (identityKey: string) => string | null | undefined = () => null
  ) {
    super(adminOriginator, walletBuilder as any)
    this._profiles = parseMnemonicProfiles(profiles)
  }

  get profileState(): MnemonicProfilesState {
    const { order, hidden, imported, openImported, firstUnused } = this._profiles
    return {
      active: this._profiles.active,
      profiles: this._profiles.profiles.map(p => ({ ...p })),
      ...(order?.length ? { order: [...order] } : {}),
      ...(hidden?.length ? { hidden: [...hidden] } : {}),
      ...(imported?.length ? { imported: imported.map(p => ({ ...p })) } : {}),
      ...(openImported ? { openImported } : {}),
      ...(firstUnused ? { firstUnused } : {}),
    }
  }

  /** The display order and hidden profiles, by identity key (services/profileOrder.ts). */
  getProfileLayout(): ProfileLayout {
    const keyOf = (index: number) => { const record = this._profiles.profiles[index]; return record ? this.identityKeyOf(record) : null }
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
    const indexOf = new Map(this._profiles.profiles.map(record => [this.identityKeyOf(record), record.index]))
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

  /** The identity key of the imported wallet that is open, if one is. */
  get openImportedKey(): string | undefined {
    return this._profiles.openImported
  }

  /** The open profile's name and identity key (an imported wallet's index is -1). */
  get activeProfileRecord(): MnemonicProfileRecord {
    const imported = this.openImportedRecord
    if (imported) return { index: -1, name: imported.name, identityKey: imported.identityKey }
    return { ...this._profiles.profiles[this._profiles.active] }
  }

  private get openImportedRecord(): ImportedProfileRecord | undefined {
    const key = this._profiles.openImported
    return key ? this._profiles.imported?.find(p => p.identityKey === key) : undefined
  }

  /** Keep a wallet opened with its own key beside the phrase's profiles (its key is in the vault). */
  addImportedProfile(identityKey: string, name: string): void {
    if (this._profiles.imported?.some(p => p.identityKey === identityKey)) return
    const trimmed = (name || '').trim().slice(0, MAX_PROFILE_NAME_LENGTH) || DEFAULT_PROFILE_NAME
    let unique = trimmed
    for (let n = 2; this.nameTaken(unique); n++) unique = `${trimmed.slice(0, MAX_PROFILE_NAME_LENGTH - 5)} (${n})`
    this._profiles = { ...this._profiles, imported: [...(this._profiles.imported ?? []), { identityKey, name: unique }] }
  }

  /** Keys of profile `index` from the saved phrase. */
  deriveProfile(index: number): MnemonicProfileMaterial {
    const mnemonic = this.getMnemonic()?.trim()
    if (!mnemonic) throw new Error("The recovery phrase isn't saved on this device.")
    return deriveMnemonicWallet(mnemonic, index)
  }

  /** Open the active profile, from already-derived material when the caller has it. */
  async unlockActiveProfile(material?: MnemonicProfileMaterial): Promise<void> {
    const imported = this.openImportedRecord
    if (imported) return this.openImported(imported)
    const keys = material ?? this.deriveProfile(this._profiles.active)
    if (keys.profileIndex !== this._profiles.active) throw new Error('These keys belong to a different profile.')
    await this.openProfile(keys)
  }

  /** The profiles' indices, names and identity keys (wallet copy offers them by index). */
  profileRecords(): Array<{ index: number, name: string, identityKey: string, active: boolean }> {
    return this._profiles.profiles.map(record => ({ index: record.index, name: record.name, identityKey: this.identityKeyOf(record), active: record.index === this._profiles.active }))
  }

  listProfiles(): WalletProfile[] {
    const open = this._profiles.openImported
    const imported: WalletProfile[] = (this._profiles.imported ?? []).map(record => ({
      id: Utils.toArray(record.identityKey, 'hex'),
      name: record.name,
      createdAt: null,
      active: record.identityKey === open,
      identityKey: record.identityKey,
    }))
    // Profile 0 is held back until the first phrase profile is added.
    const derived = this._profiles.profiles.filter(record => !(this._profiles.firstUnused && record.index === 0)).map(record => {
      const identityKey = this.identityKeyOf(record)
      return {
        id: Utils.toArray(identityKey, 'hex'),
        name: record.name,
        createdAt: null,
        active: !open && record.index === this._profiles.active,
        identityKey,
      }
    })
    return [...imported, ...derived]
  }

  /**
   * Take on profiles copied from another device (wallet copy): each at its own index, with its
   * name. Indices stay dense from 0, so a gap (profiles 0 and 2 copied) gets a default-named
   * profile 1, as adding them in order would. A name already in use gets " (2)". Profile 0 opens.
   * For a wallet not yet opened: the caller unlocks profile 0 next and saves the snapshot.
   */
  adoptProfiles(copied: Array<{ index: number, name: string }>, { keepNames = false, keepActive = false }: { keepNames?: boolean, keepActive?: boolean } = {}): void {
    const byIndex = new Map(copied.filter(p => Number.isInteger(p.index) && p.index >= 0 && p.index < MAX_MNEMONIC_PROFILES).map(p => [p.index, p.name]))
    const top = Math.max(0, ...byIndex.keys(), this._profiles.profiles.length - 1)
    const profiles: MnemonicProfileRecord[] = []
    const taken = new Set<string>()
    for (let index = 0; index <= top; index++) {
      const existing = this._profiles.profiles[index]
      // Copying again into a wallet here: its own names stay; only new profiles take the phone's.
      const preferred = keepNames && existing ? existing.name : (byIndex.get(index) ?? existing?.name)
      let name = (preferred ?? defaultName(index)).trim().slice(0, MAX_PROFILE_NAME_LENGTH) || defaultName(index)
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${(byIndex.get(index) ?? defaultName(index)).trim().slice(0, MAX_PROFILE_NAME_LENGTH - 5)} (${n})`
      taken.add(name.toLowerCase())
      profiles.push({ index, name, ...(existing?.identityKey ? { identityKey: existing.identityKey } : {}) })
    }
    // Imported wallets stay. Copied profiles bring profile 0 in, and open unless keepActive.
    const { imported, openImported } = this._profiles
    this._profiles = withLayout({
      active: keepActive ? this._profiles.active : 0, profiles,
      ...(imported?.length ? { imported } : {}),
      ...(keepActive && openImported ? { openImported } : {}),
    }, this._profiles.order ?? [], this._profiles.hidden ?? [])
  }

  /** Append the next profile. Does not switch to it, like CWIStyleWalletManager. */
  async addProfile(name: string): Promise<number[]> {
    const trimmed = this.checkName(name)
    // An upgraded wallet's first phrase profile is profile 0, held back until now.
    if (this._profiles.firstUnused) {
      const { identityKey } = this.deriveProfile(0)
      const { firstUnused: _f, ...rest } = this._profiles
      this._profiles = { ...rest, profiles: this._profiles.profiles.map(p => p.index === 0 ? { ...p, name: trimmed, identityKey } : p) }
      return Utils.toArray(identityKey, 'hex')
    }
    const index = this._profiles.profiles.length
    if (index >= MAX_MNEMONIC_PROFILES) throw new Error("You've reached the maximum number of profiles.")
    const { identityKey } = this.deriveProfile(index)
    this._profiles = { ...this._profiles, profiles: [...this._profiles.profiles, { index, name: trimmed, identityKey }] }
    return Utils.toArray(identityKey, 'hex')
  }

  /** Names are display only; the index (derivation path) is what identifies a profile. */
  async renameProfile(profileId: number[], name: string): Promise<void> {
    const targetKey = Utils.toHex(profileId)
    const imported = this._profiles.imported?.find(p => p.identityKey === targetKey)
    if (imported) {
      const trimmed = this.checkName(name, undefined, targetKey)
      this._profiles = { ...this._profiles, imported: this._profiles.imported!.map(p => p.identityKey === targetKey ? { ...p, name: trimmed } : p) }
      return
    }
    const target = this._profiles.profiles.find(record => this.identityKeyOf(record) === targetKey)
    if (!target) throw new Error('Profile not found.')
    const trimmed = this.checkName(name, target.index)
    this._profiles = { ...this._profiles, profiles: this._profiles.profiles.map(p => p.index === target.index ? { ...p, name: trimmed } : p) }
  }

  /** Rebuild the wallet with another profile's keys. A failure reopens the previous profile. */
  async switchProfile(profileId: number[]): Promise<void> {
    const targetKey = Utils.toHex(profileId)
    const before = this._profiles
    const reopenPrevious = async () => {
      this._profiles = before
      try { await this.unlockActiveProfile() } catch (restoreError) {
        console.error('[MnemonicProfileWalletManager] Previous profile could not reopen:', restoreError)
      }
    }
    const imported = before.imported?.find(p => p.identityKey === targetKey)
    if (imported) {
      if (before.openImported === targetKey && this.authenticated && this.hasWallet) return
      this._profiles = { ...before, openImported: targetKey }
      try { await this.openImported(imported) } catch (error) { await reopenPrevious(); throw error }
      return
    }
    const target = before.profiles.find(record => this.identityKeyOf(record) === targetKey)
    if (!target) throw new Error('Profile not found.')
    if (!before.openImported && target.index === before.active && this.authenticated && this.hasWallet) return
    const material = this.deriveProfile(target.index)
    // Active before the build, so the wallet builder already sees the new profile.
    // (Opening a hidden profile shows it again: the open profile is never hidden.)
    const { openImported: _open, ...rest } = before
    this._profiles = withLayout({ ...rest, active: target.index }, before.order ?? [], before.hidden ?? [])
    try {
      await this.openProfile(material)
    } catch (error) {
      await reopenPrevious()
      throw error
    }
  }

  private nameTaken(name: string, exceptIndex?: number, exceptKey?: string): boolean {
    const lower = name.toLowerCase()
    return this._profiles.profiles.some(p => p.index !== exceptIndex && !(this._profiles.firstUnused && p.index === 0) && p.name.toLowerCase() === lower) ||
      (this._profiles.imported ?? []).some(p => p.identityKey !== exceptKey && p.name.toLowerCase() === lower)
  }

  private checkName(name: string, exceptIndex?: number, exceptKey?: string): string {
    const trimmed = (name || '').trim().slice(0, MAX_PROFILE_NAME_LENGTH)
    if (!trimmed) throw new Error('Enter a profile name.')
    if (this.nameTaken(trimmed, exceptIndex, exceptKey)) {
      throw new Error(`Profile name "${trimmed}" is already in use.`)
    }
    return trimmed
  }

  /** Open an imported wallet with its own key. It has no privileged key, as before its upgrade. */
  private async openImported(record: ImportedProfileRecord): Promise<void> {
    const keyHex = this.getImportedKey(record.identityKey)?.trim().toLowerCase()
    if (!keyHex) throw new Error("This wallet's private key isn't saved on this device.")
    const keyBytes = Utils.toArray(keyHex, 'hex')
    if (new PrivateKey(keyBytes).toPublicKey().toString() !== record.identityKey) throw new Error("The saved key doesn't match this wallet.")
    if (this.authenticated) this.destroy()
    await this.providePrimaryKey(keyBytes)
    await this.providePrivilegedKeyManager(new PrivilegedKeyManager(async () => { throw new Error('Privileged operations are not available for a wallet opened with a private key') }))
    if (!this.hasWallet) {
      this.destroy()
      throw new Error("This profile couldn't be opened. Try again.")
    }
  }

  private identityKeyOf(record: MnemonicProfileRecord): string {
    if (!record.identityKey) record.identityKey = this.deriveProfile(record.index).identityKey
    return record.identityKey
  }

  private async openProfile(material: MnemonicProfileMaterial): Promise<void> {
    // Stamped before the build, so the builder can name the profile without deriving again.
    const record = this._profiles.profiles[material.profileIndex]
    if (record && !record.identityKey) record.identityKey = material.identityKey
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
