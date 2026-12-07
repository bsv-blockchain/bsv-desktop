import fs from 'node:fs'
import path from 'node:path'
import * as crypto from 'node:crypto'

/**
 * Settings and notes travel beside a wallet data file, in a file of their own:
 *
 *   wallet-data.brc39        the BRC-39 archive (an open standard other wallets read: unchanged)
 *   wallet-data.bsvsettings  this computer's settings and notes, locked by the wallet itself
 *
 * Putting them inside the archive would break the standard and its digests, so they sit next to
 * it. Saving: only right after the person saved their own wallet file through the native dialog,
 * and only to that file's name with this ending (the renderer never names a path). Opening: when a
 * wallet data file is opened and a settings file of the same name sits beside it, a copy is kept
 * with the opened file (`<id>.settings` in the recovery folder) so it can be brought in after
 * signing in, even once the original folder is gone.
 *
 * The text is opaque here (the wallet encrypts it in the renderer); only its shape is checked.
 */
export const SETTINGS_SIDECAR_EXTENSION = '.bsvsettings'
export const MAX_SIDECAR_BYTES = 16 * 1024 * 1024
/** How long after saving a wallet file its settings may still be written beside it. */
export const SIDECAR_WINDOW_MS = 10 * 60 * 1000

/** "…/wallet-data.brc39" → "…/wallet-data.bsvsettings" */
export function sidecarPathFor (walletFile: string): string {
  const parsed = path.parse(walletFile)
  const base = /^\.(brc39|brc38|json)$/i.test(parsed.ext) ? parsed.name : parsed.base
  return path.join(parsed.dir, `${base}${SETTINGS_SIDECAR_EXTENSION}`)
}

export function looksLikeSettings (text: unknown): text is string {
  if (typeof text !== 'string' || !text || Buffer.byteLength(text, 'utf8') > MAX_SIDECAR_BYTES) return false
  try { const value = JSON.parse(text); return value?.format === 'bsv-browser-settings' && typeof value.ciphertext === 'string' } catch { return false }
}

/** Writes `text` atomically (temporary file, then rename), private to this user. */
function writePrivate (file: string, text: string): void {
  const temporary = `${file}.${crypto.randomBytes(8).toString('hex')}.partial`
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600)
    try { fs.writeSync(fd, text, null, 'utf8'); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    fs.renameSync(temporary, file)
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
}

/** Saves settings beside the wallet file just saved; returns the settings file's name. */
export function writeSidecar (walletFile: string, text: string): string {
  if (!looksLikeSettings(text)) throw new Error('Invalid settings file')
  const target = sidecarPathFor(walletFile)
  writePrivate(target, text)
  return path.basename(target)
}

/** The settings file beside `walletFile`, when there is a readable one. */
export function readSidecarNear (walletFile: string): string | undefined {
  try {
    const target = sidecarPathFor(walletFile)
    const info = fs.lstatSync(target)
    if (!info.isFile() || info.size > MAX_SIDECAR_BYTES) return undefined
    const text = fs.readFileSync(target, 'utf8')
    return looksLikeSettings(text) ? text : undefined
  } catch { return undefined }
}

const safeId = (id: string) => { if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid wallet file request'); return id }
export const retainedSidecarPath = (directory: string, id: string) => path.join(directory, `${safeId(id)}.settings`)

/** Keeps a copy of the settings that came with an opened wallet file. */
export function retainSidecar (directory: string, id: string, text: string): void {
  if (!looksLikeSettings(text)) return
  writePrivate(retainedSidecarPath(directory, id), text)
}

export function readRetainedSidecar (directory: string, id: string): string | null {
  const file = retainedSidecarPath(directory, id)
  try {
    const text = fs.readFileSync(file, 'utf8')
    return looksLikeSettings(text) ? text : null
  } catch { return null }
}

export function hasRetainedSidecar (directory: string | undefined, id: string): boolean {
  try { return !!directory && fs.statSync(retainedSidecarPath(directory, id)).isFile() } catch { return false }
}

/** The wallet file the person last saved through the dialog, for its settings to follow it. */
export class RecentExport {
  private last?: { file: string; at: number }
  constructor (private readonly now: () => number = Date.now) {}
  remember (file: string): void { this.last = { file, at: this.now() } }
  /** The file, once: a settings write is accepted for one export only. */
  take (): string | undefined {
    const last = this.last
    this.last = undefined
    return last && this.now() - last.at <= SIDECAR_WINDOW_MS ? last.file : undefined
  }
}
