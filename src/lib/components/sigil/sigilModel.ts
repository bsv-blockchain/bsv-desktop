/**
 * Generative faces for the other side of a transaction, after BitcoinSV Wallet
 * (@bsv/expo-wallet-toolbox core/pay/counterparty.ts and core/theme/sigilPalette.ts, Apache-2.0):
 * a counterparty's bytes give a 32-bit seed, the seed an Urbit @p name, and sigil-js draws that
 * name's glyph; four other bytes give the tile a hue. The same key or address always gets the
 * same face, so two payments to one person look alike at a glance, without showing hex.
 *
 * Who the counterparty is comes from the labels this app writes (see Payments):
 *   <identity key>          an identity payment (peerpay)
 *   to-address:<address>    a payment to a BSV address
 *   admin originator <app>  an app's action (drawn with the app's icon instead, see TxFace)
 * and otherwise the transaction itself (its txid), drawn as a square tile, not a round face,
 * so it never passes for a person.
 */
import { Hash, PublicKey, Utils, type Transaction } from '@bsv/sdk'
import { patp } from './patp'

export type Counterparty = { kind: 'identityKey' | 'address' | 'app' | 'txid'; value: string }

const PUBKEY = /^(02|03)[0-9a-f]{64}$/i
const TO_ADDRESS = 'to-address:'

/**
 * The label for a payment to an address. The wallet stores labels in lower case, which spoils a
 * base58 address, so the address goes in as hex (its version byte and hash160): hex survives
 * lower-casing and decodes back to exactly the address paid (as BitcoinSV Wallet does).
 */
export function toAddressLabel(address: string, prefix: string = TO_ADDRESS): string {
  const { prefix: version, data } = Utils.fromBase58Check(address)
  const bytes = (part: number[] | string) => typeof part === 'string' ? Utils.toArray(part, 'hex') : part
  return prefix + Utils.toHex([...bytes(version), ...bytes(data)])
}

/** The label naming who paid an address payment (the payer's first input), in the same hex form. */
export const FROM_ADDRESS = 'from-address:'
export const fromAddressLabel = (address: string) => toAddressLabel(address, FROM_ADDRESS)

/**
 * The address that paid a transaction: its first input's P2PKH public key (the unlocking script
 * is <signature> <public key>). Null for anything else; it names who to save, never who to trust.
 */
export function payerAddressOf(tx: Pick<Transaction, 'inputs'>, chain: string): string | null {
  try {
    const chunks = tx.inputs[0]?.unlockingScript?.chunks ?? []
    const key = chunks.length === 2 ? chunks[1].data : undefined
    if (!key || key.length !== 33) return null
    return PublicKey.fromString(Utils.toHex(key)).toAddress(chain === 'main' ? 'mainnet' : 'testnet')
  } catch { return null }
}

/** The address in a to-address or from-address label: decoded from hex, or (older payments) as stored, lower-cased. */
export function addressFromLabel(label: string): string | null {
  const prefix = [TO_ADDRESS, FROM_ADDRESS].find(start => label.startsWith(start))
  if (!prefix || label.length === prefix.length) return null
  const payload = label.slice(prefix.length)
  if (!/^[0-9a-f]{42}$/i.test(payload)) return payload
  const bytes = Utils.toArray(payload, 'hex')
  return Utils.toBase58Check(bytes.slice(1), bytes.slice(0, 1))
}
const APP = 'admin originator '

export function counterpartyOf(action: { labels?: string[]; txid?: string }): Counterparty | null {
  const labels = action.labels ?? []
  const key = labels.find(label => PUBKEY.test(label))
  if (key) return { kind: 'identityKey', value: key.toLowerCase() }
  const to = labels.map(addressFromLabel).find(Boolean)
  if (to) return { kind: 'address', value: to }
  const app = labels.find(label => label.startsWith(APP))
  if (app) {
    const domain = app.slice(APP.length).trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '')
    if (domain) return { kind: 'app', value: domain }
  }
  return action.txid ? { kind: 'txid', value: action.txid } : null
}

/**
 * The counterparty's bytes: a key or txid is its hex; an address its version byte and hash160 (so
 * a key's mainnet and testnet addresses share a face). Anything else: a hash of the string.
 * The wallet stores labels in lower case, which spoils a base58 address; that also lands here and
 * still gets a stable face.
 */
export function counterpartyBytes(cp: Counterparty): number[] {
  try {
    if (cp.kind === 'address') {
      const { prefix, data } = Utils.fromBase58Check(cp.value)
      const bytes = (part: number[] | string) => typeof part === 'string' ? Utils.toArray(part, 'hex') : part
      return [...bytes(prefix), ...bytes(data)]
    }
    if (cp.kind !== 'app' && /^(?:[0-9a-f]{2})+$/i.test(cp.value)) return Utils.toArray(cp.value, 'hex')
  } catch { /* falls through to the hash */ }
  return Hash.sha256(Utils.toArray(cp.value, 'utf8'))
}

const u32At = (bytes: number[], start: number) => (((bytes[start] << 24) | (bytes[start + 1] << 16) | (bytes[start + 2] << 8) | bytes[start + 3]) >>> 0)

/** The glyph's seed: the last four bytes. */
export function counterpartySeed(cp: Counterparty): number {
  const bytes = counterpartyBytes(cp)
  const src = bytes.length >= 4 ? bytes : Hash.sha256(bytes)
  return u32At(src, src.length - 4)
}

/** The tile's hue: the four bytes before the seed, so a shared shape still gets its own colour. */
export function counterpartyHue(cp: Counterparty): number {
  const bytes = counterpartyBytes(cp)
  const src = bytes.length >= 8 ? bytes : Hash.sha256(bytes)
  return u32At(src, src.length - 8) % 360
}

export const sigilPointOf = (cp: Counterparty) => patp(counterpartySeed(cp))

/**
 * A person's name when nobody has given them one: their sigil's @p name, from the same seed, as
 * two capitalised words ("~haczod-sitlet" is "Haczod Sitlet"). The phone app makes the same name
 * from the same identity key, so a person reads alike on both. About 4 billion names, so two
 * people can share one; Messages adds the start of their identifiers when they do.
 */
export function generatedName(identityKey: string): string {
  return sigilPointOf({ kind: 'identityKey', value: identityKey.toLowerCase() })
    .replace(/^~/, '')
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Symbol and tile colours for a hue. Saturation and lightness are fixed per theme so the tiles
 * read as one family; the values keep 4.5:1 between symbol and tile at every hue (tested).
 */
const TONES = {
  light: { background: { s: 45, l: 92 }, foreground: { s: 55, l: 28 } },
  dark: { background: { s: 35, l: 24 }, foreground: { s: 65, l: 78 } },
}

export function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100, l = lightness / 100
  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const sector = hue / 60
  const x = chroma * (1 - Math.abs((sector % 2) - 1))
  const [r, g, b] = sector < 1 ? [chroma, x, 0] : sector < 2 ? [x, chroma, 0] : sector < 3 ? [0, chroma, x] : sector < 4 ? [0, x, chroma] : sector < 5 ? [x, 0, chroma] : [chroma, 0, x]
  const m = l - chroma / 2
  const channel = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0')
  return `#${channel(r)}${channel(g)}${channel(b)}`
}

export function sigilPalette(hue: number, dark: boolean): { foreground: string; background: string } {
  const h = Number.isFinite(hue) ? ((hue % 360) + 360) % 360 : 0
  const tone = dark ? TONES.dark : TONES.light
  return { foreground: hslToHex(h, tone.foreground.s, tone.foreground.l), background: hslToHex(h, tone.background.s, tone.background.l) }
}
