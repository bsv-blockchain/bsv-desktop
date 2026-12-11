/**
 * The settings file: a bundle (bundle.ts) locked with the wallet itself, so it opens only in the
 * same wallet and needs no extra password. The wallet encrypts it to itself (BRC-100 `encrypt`,
 * counterparty 'self') under its own protocol, with the wallet's admin originator, so no app
 * can ask for that key.
 *
 *   { "format": "bsv-browser-settings", "version": 1, "createdAt": "<ISO>", "ciphertext": "<base64>" }
 *
 * Nothing about the wallet is readable without it: the identity key is inside the ciphertext.
 */
import { Utils } from '@bsv/sdk'
import { parseLocalDataBundle, type LocalDataBundle } from './bundle'

export const SETTINGS_FILE_FORMAT = 'bsv-browser-settings'
export const SETTINGS_FILE_VERSION = 1
/** The file name's ending; electron/wallet-portability/settingsSidecar.ts uses the same one. */
export const SETTINGS_FILE_EXTENSION = '.bsvsettings'
/** Largest file read, in characters. */
export const MAX_SETTINGS_FILE_CHARS = 80 * 1024 * 1024

export const LOCAL_DATA_PROTOCOL: [2, string] = [2, 'bsv browser settings']
export const LOCAL_DATA_KEY_ID = '1'

/** The part of a BRC-100 wallet the file needs. */
export interface LocalDataWallet {
  encrypt (args: { plaintext: number[]; protocolID: [0 | 1 | 2, string]; keyID: string; counterparty?: string }, originator?: string): Promise<{ ciphertext: number[] }>
  decrypt (args: { ciphertext: number[]; protocolID: [0 | 1 | 2, string]; keyID: string; counterparty?: string }, originator?: string): Promise<{ plaintext: number[] }>
}

export type SettingsFileProblem = 'not-settings' | 'other-wallet' | 'damaged' | 'newer'

/** A file that can't be brought in, with a reason the sheet turns into plain words. */
export class SettingsFileError extends Error {
  constructor (readonly problem: SettingsFileProblem) {
    super(problem === 'other-wallet'
      ? 'This file was saved by a different wallet or profile. Open the wallet that saved it, then try again.'
      : problem === 'newer'
        ? 'This file was saved by a newer version of BSV Browser. Update the app, then try again.'
        : problem === 'damaged' ? 'This settings file is damaged and can’t be opened.' : 'This isn’t a BSV Browser settings file.')
    this.name = 'SettingsFileError'
  }
}

/** Locks `bundle` with the wallet: the file's text. */
export async function sealLocalData (bundle: LocalDataBundle, wallet: LocalDataWallet, originator: string, now = new Date()): Promise<string> {
  const plaintext = Utils.toArray(JSON.stringify(bundle), 'utf8')
  const { ciphertext } = await wallet.encrypt({ plaintext, protocolID: LOCAL_DATA_PROTOCOL, keyID: LOCAL_DATA_KEY_ID, counterparty: 'self' }, originator)
  return JSON.stringify({ format: SETTINGS_FILE_FORMAT, version: SETTINGS_FILE_VERSION, createdAt: now.toISOString(), ciphertext: Utils.toBase64(ciphertext) })
}

/** True when `text` is shaped like a settings file (without opening it). */
export function looksLikeSettingsFile (text: string): boolean {
  try { const value = JSON.parse(text); return value?.format === SETTINGS_FILE_FORMAT && typeof value.ciphertext === 'string' } catch { return false }
}

/**
 * Opens a settings file with the wallet. Throws SettingsFileError: 'other-wallet' when this wallet
 * can't open it (another wallet or profile saved it), or when it opens but names another wallet.
 */
export async function openSettingsFile (text: string, wallet: LocalDataWallet, originator: string, identityKey?: string): Promise<LocalDataBundle> {
  if (typeof text !== 'string' || text.length > MAX_SETTINGS_FILE_CHARS) throw new SettingsFileError('not-settings')
  let envelope: any
  try { envelope = JSON.parse(text.replace(/^﻿/, '')) } catch { throw new SettingsFileError('not-settings') }
  if (envelope?.format !== SETTINGS_FILE_FORMAT || typeof envelope.ciphertext !== 'string') throw new SettingsFileError('not-settings')
  if (!Number.isSafeInteger(envelope.version) || envelope.version < 1) throw new SettingsFileError('damaged')
  if (envelope.version > SETTINGS_FILE_VERSION) throw new SettingsFileError('newer')
  let ciphertext: number[]
  try { ciphertext = Utils.toArray(envelope.ciphertext, 'base64') } catch { throw new SettingsFileError('damaged') }
  if (!ciphertext.length) throw new SettingsFileError('damaged')
  let plaintext: number[]
  // The wallet's key for this protocol differs between wallets, so another wallet's file fails
  // its authentication tag here: that is the "different wallet" case.
  try { plaintext = (await wallet.decrypt({ ciphertext, protocolID: LOCAL_DATA_PROTOCOL, keyID: LOCAL_DATA_KEY_ID, counterparty: 'self' }, originator)).plaintext }
  catch { throw new SettingsFileError('other-wallet') }
  let bundle: LocalDataBundle
  try { bundle = parseLocalDataBundle(Utils.toUTF8(plaintext)) } catch { throw new SettingsFileError('damaged') }
  if (identityKey && bundle.identityKey.toLowerCase() !== identityKey.toLowerCase()) throw new SettingsFileError('other-wallet')
  return bundle
}

/** "bsv-browser-settings-2026-12-07.bsvsettings" */
export const settingsFileName = (now = new Date()): string => `bsv-browser-settings-${now.toISOString().slice(0, 10)}${SETTINGS_FILE_EXTENSION}`
