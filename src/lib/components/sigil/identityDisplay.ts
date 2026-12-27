// Bitcoin SV Design Guide, Names and avatars v1. Keep this in sync across both wallets.
// These labels are local display hints. Only the original key identifies a recipient.
import { Hash, Utils } from '@bsv/sdk'
import { isPatpPair, patp } from './patp'

export const isIdentifier = (value: string) => /^(02|03)[0-9a-f]{64}$/i.test(value)
const names = new Map<string, string>()

export function identonym(value: string): string {
  if (!isIdentifier(value)) return ''
  const key = value.toLowerCase()
  const cached = names.get(key)
  if (cached) return cached
  const digest = Hash.sha256(Utils.toArray(key, 'hex'))
  const n = new DataView(Uint8Array.from(digest).buffer).getUint32(0, false)
  const name = patp(n < 65536 ? n + 65536 : n)
  if (names.size >= 2048) names.clear()
  names.set(key, name)
  return name
}

export function groupedIdentifier(key: string) {
  if (key.length <= 16) return key
  return `${key.slice(0, 4)} ${key.slice(4, 8)} … ${key.slice(-8, -4)} ${key.slice(-4)}`
}

// NFKC folds full-width characters. Ignore invisible formatting and tilde lookalikes too.
export function chosenName(raw?: string | null): string {
  const display = (raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim()
  const name = display.normalize('NFKC')
    .replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g, '').trim()
  if (/^[~˜∼〜⁓̃～≃∽]/.test(name) || isPatpPair(name.toLowerCase().replace(/[\s-]/g, ''))) return ''
  return name ? display : ''
}

export function personLabel(key: string, ...candidates: (string | null | undefined)[]): string {
  for (const candidate of candidates) {
    const name = chosenName(candidate)
    if (!name || name.toLowerCase() === key.toLowerCase()) continue
    // Older contacts sometimes stored an abbreviated identifier in the name field.
    if (isIdentifier(key) && /^(?:02|03)[a-f0-9 ]+(?:…|\.{3})[a-f0-9 ]*$/i.test(name)) continue
    return name
  }
  return identonym(key) || (key.length > 16 ? key.slice(0, 8) + '…' + key.slice(-6) : key)
}
