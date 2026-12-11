/**
 * A wallet profile's colour, so it's always clear which profile is open (as 1Password colours its
 * accounts). Each profile gets one of eight colours, picked from its identity key unless the person
 * chose another in Wallet settings; the choice is kept on this computer, by identity key, like
 * walletLabels.ts keeps names. WalletAvatar paints the profile's marble in it.
 *
 * Every colour has at least 3:1 contrast against the light and dark page backgrounds (WCAG 1.4.11,
 * for the swatches and avatar edges) and either white or black text on it reaches 4.5:1
 * (`textOnProfileColor`), so it can carry a checkmark or a label. test/profileColors.test.ts checks both.
 */

export const PROFILE_COLOR_IDS = ['blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'purple'] as const
export type ProfileColorId = (typeof PROFILE_COLOR_IDS)[number]

export const PROFILE_COLORS: Record<ProfileColorId, string> = {
  blue: '#2F6FDB',
  teal: '#0E8A7E',
  green: '#3A8F3E',
  amber: '#B7791F',
  orange: '#D9622B',
  red: '#D23F5E',
  pink: '#B0479E',
  purple: '#7356D9',
}

/** Fired on window when a profile's colour changes, so every avatar on screen follows. */
export const WALLET_COLOR_CHANGED_EVENT = 'wallet-color-changed'

const key = (identityKey: string) => `walletColor:${identityKey.toLowerCase()}`
/** The colour of the profile that was open last, by its name, for screens that only know the name (the lock screen). */
const LAST_OPEN_KEY = 'walletColor:lastOpen'

type Reader = Pick<Storage, 'getItem'> | undefined
type Writer = Pick<Storage, 'setItem' | 'removeItem'> | undefined
const defaultStorage = (): Storage | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined } }

export const isProfileColorId = (value: unknown): value is ProfileColorId => typeof value === 'string' && (PROFILE_COLOR_IDS as readonly string[]).includes(value)

/** FNV-1a over the key's text: the same key always lands on the same colour, on every computer. */
export function defaultProfileColor(identityKey: string | null | undefined): ProfileColorId {
  const text = (identityKey || '').toLowerCase()
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0 }
  return PROFILE_COLOR_IDS[hash % PROFILE_COLOR_IDS.length]
}

/** The colour chosen for this profile, or '' when none was (it then uses its default). */
export function readChosenProfileColor(identityKey: string | null | undefined, storage: Reader = defaultStorage()): ProfileColorId | '' {
  if (!identityKey) return ''
  try { const value = storage?.getItem(key(identityKey)); return isProfileColorId(value) ? value : '' } catch { return '' }
}

export function readProfileColor(identityKey: string | null | undefined, storage: Reader = defaultStorage()): ProfileColorId {
  return readChosenProfileColor(identityKey, storage) || defaultProfileColor(identityKey)
}

/** Choosing the profile's default colour forgets the choice, so it stays in step with its key. */
export function writeProfileColor(identityKey: string, color: ProfileColorId, storage: Writer = defaultStorage()): void {
  try {
    if (color === defaultProfileColor(identityKey)) storage?.removeItem(key(identityKey))
    else storage?.setItem(key(identityKey), color)
  } catch { /* kept for this session */ }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(WALLET_COLOR_CHANGED_EVENT, { detail: { identityKey, color } }))
  }
}

/** Remembers the open profile's name and colour (never its key) for the lock screen's avatar. */
export function rememberLastOpenProfileColor(name: string | null | undefined, color: ProfileColorId, storage: Writer = defaultStorage()): void {
  try { if (name) storage?.setItem(LAST_OPEN_KEY, JSON.stringify({ name, color })) } catch { /* not needed to work */ }
}

/** The last open profile's colour, when `name` is that profile's name. */
export function readLastOpenProfileColor(name: string | null | undefined, storage: Reader = defaultStorage()): ProfileColorId | '' {
  if (!name) return ''
  try {
    const saved = JSON.parse(storage?.getItem(LAST_OPEN_KEY) || 'null')
    return saved && saved.name === name && isProfileColorId(saved.color) ? saved.color : ''
  } catch { return '' }
}

// ── Colour arithmetic ───────────────────────────────────────────────────────────────────────────

const toRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '')
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}
const toHex = (rgb: number[]) => '#' + rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase()
/** `amount` of the way from `hex` towards `toward`. */
export const mixColor = (hex: string, toward: string, amount: number) => { const a = toRgb(hex), b = toRgb(toward); return toHex(a.map((v, i) => v + (b[i] - v) * amount)) }

/** WCAG 2.x relative luminance. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrastRatio(a: string, b: string): number {
  const x = relativeLuminance(a), y = relativeLuminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** White or black, whichever reads better on the colour. */
export const textOnProfileColor = (color: ProfileColorId): '#FFFFFF' | '#000000' =>
  contrastRatio(PROFILE_COLORS[color], '#FFFFFF') >= contrastRatio(PROFILE_COLORS[color], '#000000') ? '#FFFFFF' : '#000000'

/** The five colours the marble avatar is drawn from: the profile colour, then lighter and darker kin of it. */
export function profileAvatarPalette(color: ProfileColorId): string[] {
  const base = PROFILE_COLORS[color]
  return [base, mixColor(base, '#FFFFFF', 0.55), mixColor(base, '#000000', 0.4), mixColor(base, '#FFFFFF', 0.25), mixColor(base, '#000000', 0.15)]
}
