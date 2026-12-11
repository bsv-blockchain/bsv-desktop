/**
 * Does the address of the site asking look like one the user already trusts?
 * Ported from BSV Browser (utils/lookalike.ts and utils/siteSecurity.ts).
 *
 * Pure host-name checks, no network or storage, so a permission prompt can warn before anything
 * is allowed. A host is a look-alike of a known host when:
 *
 *  - it is a near-miss spelling of it: Damerau-Levenshtein distance 1–2 of the whole host
 *    (paypa1.com, gogle.com, paypal.co), short hosts excepted;
 *  - it borrows the known site's name on a different registrable domain
 *    (paypal.com.evil.io, paypal-login.evil.io, paypal.io);
 *  - it is an internationalised (xn--) host that renders like the known one
 *    (xn--pypal-4ve.com shows as "pаypal.com" with a Cyrillic "а").
 *
 * An xn-- host that mixes scripts in one label, or is spelt entirely in Latin-lookalike
 * letters, is flagged even with no known host to point at; the answer is then the Latin text
 * it imitates. A single-script IDN (a Japanese or Chinese name) is not, so real IDN sites
 * don't get a false alarm.
 *
 * "www." is ignored on both sides; a subdomain of a known site (or the same registrable
 * domain) is never its look-alike; this computer and IP addresses are never checked.
 *
 * Known hosts, on desktop: sites the user has approved before (approvalHistory.ts) and the
 * apps in the directory (metanet-apps), as mobile uses granted and featured sites.
 */
import { CONFUSABLES, damerauLevenshtein, skeleton } from '../../utils/lookalikeText'
import { hostOf, isLocalHost, registrableDomain } from './appTrust'

/** Lower-case host, no scheme, port, path, trailing dot or leading "www.". */
export function normalizeHost (input: string | undefined | null): string {
  const h = hostOf(input ?? '')
  if (h.startsWith('www.') && h.split('.').length > 2) return h.slice(4)
  return h
}

const isIp = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')

/** The name part of the registrable domain: "paypal" for "www.paypal.co.uk". */
const siteName = (host: string) => registrableDomain(host).split('.')[0] ?? ''

// ---------------------------------------------------------------------------
// Punycode (RFC 3492) decoding and script checks
// ---------------------------------------------------------------------------

const PUNY_BASE = 36
const PUNY_TMIN = 1
const PUNY_TMAX = 26

function punyAdapt (delta: number, numPoints: number, firstTime: boolean): number {
  let d = firstTime ? Math.floor(delta / 700) : delta >> 1
  d += Math.floor(d / numPoints)
  let k = 0
  while (d > ((PUNY_BASE - PUNY_TMIN) * PUNY_TMAX) >> 1) {
    d = Math.floor(d / (PUNY_BASE - PUNY_TMIN))
    k += PUNY_BASE
  }
  return Math.floor(k + ((PUNY_BASE - PUNY_TMIN + 1) * d) / (d + 38))
}

function punyDigit (cp: number): number {
  if (cp >= 48 && cp <= 57) return cp - 22
  if (cp >= 65 && cp <= 90) return cp - 65
  if (cp >= 97 && cp <= 122) return cp - 97
  return PUNY_BASE
}

/** Decodes one punycode label (without "xn--"); null if it is malformed. */
export function decodePunycodeLabel (input: string): string | null {
  const output: number[] = []
  const basic = Math.max(0, input.lastIndexOf('-'))
  for (let j = 0; j < basic; j++) {
    const c = input.charCodeAt(j)
    if (c >= 0x80) return null
    output.push(c)
  }
  let i = 0
  let n = 128
  let bias = 72
  for (let index = basic > 0 ? basic + 1 : 0; index < input.length;) {
    const oldi = i
    for (let w = 1, k = PUNY_BASE; ; k += PUNY_BASE) {
      if (index >= input.length) return null
      const digit = punyDigit(input.charCodeAt(index++))
      if (digit >= PUNY_BASE) return null
      i += digit * w
      const t = k <= bias ? PUNY_TMIN : k >= bias + PUNY_TMAX ? PUNY_TMAX : k - bias
      if (digit < t) break
      w *= PUNY_BASE - t
      if (!Number.isSafeInteger(i) || !Number.isSafeInteger(w)) return null
    }
    const out = output.length + 1
    bias = punyAdapt(i - oldi, out, oldi === 0)
    n += Math.floor(i / out)
    i %= out
    if (n > 0x10ffff) return null
    output.splice(i++, 0, n)
  }
  try {
    return String.fromCodePoint(...output)
  } catch {
    return null
  }
}

/** The host as it would be displayed: every xn-- label decoded. */
export function decodeHost (host: string): string {
  return normalizeHost(host)
    .split('.')
    .map(label => (label.startsWith('xn--') ? (decodePunycodeLabel(label.slice(4)) ?? label) : label))
    .join('.')
}

type Script = 'latin' | 'cyrillic' | 'greek' | 'cjk' | 'other' | null

function scriptOf (ch: string): Script {
  const cp = ch.codePointAt(0) ?? 0
  if ((cp >= 48 && cp <= 57) || ch === '-') return null // digits and hyphen go with anything
  if ((cp >= 97 && cp <= 122) || (cp >= 65 && cp <= 90)) return 'latin'
  if (cp >= 0x00c0 && cp <= 0x024f) return 'latin'
  if (cp >= 0x1e00 && cp <= 0x1eff) return 'latin'
  if (cp >= 0x0400 && cp <= 0x052f) return 'cyrillic'
  if (cp >= 0x0370 && cp <= 0x03ff) return 'greek'
  if (
    (cp >= 0x3040 && cp <= 0x30ff) || // kana
    (cp >= 0x3400 && cp <= 0x9fff) || // CJK ideographs
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul
    (cp >= 0xf900 && cp <= 0xfaff)
  ) return 'cjk'
  if (cp === 0x0261) return 'latin' // ɡ (Latin small script g)
  return 'other'
}

/** One label mixing alphabets that should never meet (Latin + Cyrillic, ...). Latin with CJK is normal. */
function isMixedScriptLabel (label: string): boolean {
  const scripts = new Set<Script>()
  for (const ch of label) {
    const s = scriptOf(ch)
    if (s) scripts.add(s)
  }
  scripts.delete('cjk')
  return scripts.size > 1
}

/** A non-Latin label spelt only with Latin-lookalike letters ("аррӏе"). */
function isWholeScriptConfusable (label: string): boolean {
  let nonAscii = false
  for (const ch of label) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp < 0x80) continue
    nonAscii = true
    if (!CONFUSABLES[ch]) return false
  }
  return nonAscii
}

/** The host is internationalised (xn--) or contains non-ASCII text. */
export function isInternationalized (host: string): boolean {
  const h = normalizeHost(host)
  return h.split('.').some(l => l.startsWith('xn--')) || /[^\x00-\x7f]/.test(h)
}

/** An xn-- / Unicode host that mixes scripts in a label or imitates Latin text. */
export function isSuspiciousIdn (host: string): boolean {
  if (!isInternationalized(host)) return false
  return decodeHost(host).split('.').some(label => isMixedScriptLabel(label) || isWholeScriptConfusable(label))
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

/** Labels too generic to count as a site's name when seen elsewhere. */
const GENERIC_NAMES = new Set([
  'www', 'app', 'apps', 'api', 'web', 'mail', 'shop', 'store', 'login', 'secure', 'account', 'accounts',
  'pay', 'wallet', 'home', 'blog', 'docs', 'help', 'support', 'static', 'cdn', 'auth', 'test', 'demo', 'mobile',
])

function withinTypoDistance (a: string, b: string): boolean {
  const shorter = Math.min(a.length, b.length)
  const allowed = shorter >= 9 ? 2 : shorter >= 6 ? 1 : 0
  if (allowed === 0) return false
  const d = damerauLevenshtein(a, b, allowed)
  return d >= 1 && d <= allowed
}

function borrowsName (host: string, known: string): boolean {
  const name = siteName(known)
  if (name.length < 4 || GENERIC_NAMES.has(name)) return false
  const tokens = host.split('.').flatMap(label => [label, ...label.split('-')])
  return tokens.includes(name)
}

/**
 * The known host `host` imitates, or undefined. For a suspicious xn-- host with no known
 * match, the Latin text it imitates (e.g. "apple.com").
 */
export function findLookalikeSite (host: string, knownHosts: Iterable<string>): string | undefined {
  const h = normalizeHost(host)
  if (!h || isLocalHost(h) || isIp(h) || !h.includes('.')) return undefined
  const display = decodeHost(h)
  const imitates = skeleton(display)

  const known: string[] = []
  const seen = new Set<string>()
  for (const raw of knownHosts) {
    const k = normalizeHost(raw)
    if (!k || seen.has(k) || isLocalHost(k) || isIp(k)) continue
    seen.add(k)
    known.push(k)
  }
  if (seen.has(h)) return undefined

  const hReg = registrableDomain(h)
  for (const k of known) {
    const kReg = registrableDomain(k)
    if (kReg === hReg) continue // the same site (or one of its subdomains)
    if (imitates !== h && (imitates === k || registrableDomain(imitates) === kReg)) return k
    if (withinTypoDistance(h, k) || (imitates !== h && withinTypoDistance(imitates, k))) return k
    if (borrowsName(h, k) || (imitates !== h && borrowsName(imitates, k))) return k
  }

  if (isSuspiciousIdn(h)) return imitates !== display ? imitates : display
  return undefined
}

/**
 * The hosts a prompt compares against: sites approved before, then the directory's apps
 * (their domain and web address). Anything unreadable is skipped.
 */
export function knownSiteHosts (approved: Iterable<string>, listings: Iterable<{ domain?: string; url?: string }>): string[] {
  const out: string[] = []
  for (const site of approved) if (site) out.push(site)
  for (const listing of listings) {
    if (listing?.domain) out.push(listing.domain)
    if (listing?.url) out.push(listing.url)
  }
  return out
}
