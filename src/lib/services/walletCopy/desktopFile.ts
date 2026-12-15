/**
 * Copy to phone with a file (docs/copy-to-phone.md §3.1 "When they can't connect", §5.3): for
 * when the phone can't reach this computer. The file holds the chosen profiles' records and the
 * settings-and-notes, sealed under a new random key; the code shown afterwards carries that key
 * and the recovery phrase (never in the file). Neither alone opens the wallet.
 */
import { webCryptoAead } from './suite'
import { encodeFileInvite, randomBytes, PROTOCOL_VERSION, type ProfileOffer } from './protocol'
import { readAllChunks, sealCopyFile, FILE_EXTENSION } from './copyFile'
import { CopyError } from './session'

/** how long the code (it carries the phrase) stays up before it needs showing again */
export const FILE_CODE_MS = 60_000
/** the receiving storage isn't known yet: the file's chunks are addressed to this placeholder */
const ANY_RECEIVER = 'bsv-copy-file'

export interface MadeCopyFile {
  bytes: Uint8Array
  key: Uint8Array
  profiles: number[]
  /** records in the file, for the screen */
  records: number
}

export async function makeCopyFile (opts: {
  identityKey: string
  chain: string
  profiles: Array<Omit<ProfileOffer, 'settings'>>
  includes: string[]
  localBundle(): unknown
  onProgress?(records: number, total?: number): void
}): Promise<MadeCopyFile> {
  const storage = window.electronAPI?.storage
  if (!storage) throw new CopyError('internal', 'no storage bridge')
  const profiles: ProfileOffer[] = []
  const chunks = new Map<number, unknown[]>()
  let total = 0
  for (const p of opts.profiles) {
    const made = await storage.makeAvailable(p.identityKey, opts.chain as any)
    if (!made.success || !made.settings) throw new CopyError('storage', made.error)
    profiles.push({ ...p, settings: made.settings })
    const before = total
    const list = await readAllChunks(async args => {
      const reply = await storage.callMethod(p.identityKey, opts.chain as any, 'getSyncChunk', [args])
      if (!reply.success) throw new CopyError('storage', reply.error)
      return reply.result
    }, { identityKey: p.identityKey, fromStorageIdentityKey: made.settings.storageIdentityKey, toStorageIdentityKey: ANY_RECEIVER }, {},
    // across profiles: what's done so far, out of what's known so far
    (records, count) => { total = before + records; opts.onProgress?.(total, count === undefined ? undefined : before + count) })
    chunks.set(p.index, list)
  }
  const key = randomBytes(32)
  const bytes = await sealCopyFile(webCryptoAead, key, {
    offer: { t: 'offer', identityKey: opts.identityKey, chain: opts.chain, profiles, includes: opts.includes, createdAt: Date.now() },
    chunks,
    bundle: opts.localBundle(),
  })
  return { bytes, key, profiles: profiles.map(p => p.index), records: total }
}

/** The code for a saved file: its key and the phrase, good for FILE_CODE_MS. */
export function fileCode (file: Pick<MadeCopyFile, 'key' | 'profiles'>, mnemonic: string, deviceName: string, nowMs = Date.now()): { qr: string, expiresAt: number } {
  const expiresAt = Math.floor((nowMs + FILE_CODE_MS) / 1000)
  return { qr: encodeFileInvite({ v: PROTOCOL_VERSION, fileKey: file.key, mnemonic, profiles: file.profiles, expiresAt, deviceName }), expiresAt: expiresAt * 1000 }
}

export const COPY_FILE_NAME = `BSV wallet copy.${FILE_EXTENSION}`
