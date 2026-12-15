/**
 * Private notes on transactions ("rent for May"), kept on this computer only, per wallet identity
 * and network, by transaction ID. Kept pure so it can be tested; useActionNotes.ts is the hook.
 *
 * They are the person's own data, like address contacts: a logout or a wallet removal clears them
 * with the rest of this wallet's local storage (services/WalletService.ts clearLocalWalletStorage).
 */

/** Every notes key starts with this (one per identity and network). */
export const ACTION_NOTES_PREFIX = 'activity-notes-v1:'
/** Longest note kept, in characters. */
export const NOTE_MAX = 200

export const actionNotesKey = (identity: string, chain: string) => `${ACTION_NOTES_PREFIX}${identity}:${chain}`

const TXID = /^[0-9a-f]{64}$/i

/** A note to keep: one line, no control characters, trimmed, at most NOTE_MAX characters. Blank means none. */
export function cleanNote(text: string): string {
  return Array.from(String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, NOTE_MAX).join('')
}

/** Notes as stored (txid → note); anything unreadable is dropped rather than shown. */
export function parseNotes(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const notes: Record<string, string> = {}
    for (const [txid, note] of Object.entries(value as Record<string, unknown>)) {
      if (!TXID.test(txid) || typeof note !== 'string') continue
      const clean = cleanNote(note)
      if (clean) notes[txid.toLowerCase()] = clean
    }
    return notes
  } catch { return {} }
}

/** `notes` with `txid`'s note set (or removed, when blank). */
export function withNote(notes: Record<string, string>, txid: string, note: string): Record<string, string> {
  const key = txid.toLowerCase()
  const clean = cleanNote(note)
  const next = { ...notes }
  if (clean) next[key] = clean
  else delete next[key]
  return next
}

export const noteFor = (notes: Record<string, string>, txid: string | undefined | null): string => txid ? notes[txid.toLowerCase()] ?? '' : ''

export function readNotes(storage: Pick<Storage, 'getItem'>, key: string): Record<string, string> {
  try { return parseNotes(storage.getItem(key)) } catch { return {} }
}

/** Saves one note (blank removes it); the key goes away with the last note. */
export function writeNote(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, key: string, txid: string, note: string): Record<string, string> {
  const next = withNote(readNotes(storage, key), txid, note)
  if (Object.keys(next).length) storage.setItem(key, JSON.stringify(next))
  else storage.removeItem(key)
  return next
}
