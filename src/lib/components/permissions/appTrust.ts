/**
 * A trust signal for apps: "Verified" when both hold
 *   1. the app's directory listing (metanet-apps) names a publisher identity key, and the
 *      identity overlay holds a certificate for that key from a certifier you trust (Settings →
 *      Trust; the wallet's discoverByIdentityKey already applies your trust threshold), and
 *   2. the site the app runs on is the site its listing names (same host, `www.` aside).
 * Two listings for the same site from different publishers: not verified (we can't tell which).
 *
 * And a warning sign, `nameMismatch`: the app's name contains a web address ("PayPal.com
 * Wallet") whose registrable domain isn't the one the app runs on. Plain names are never flagged.
 *
 * Best effort and never in the way: lookups are cached for the session, capped at 3 s, and
 * anything unknown (slow, failed, unlisted) is simply "not verified" (no badge, no warning).
 */
import { IdentityClient, type IdentityCertificate } from '@bsv/sdk'

export const APP_TRUST_TIMEOUT_MS = 3000

/** What the app directory says about an app (a metanet-apps listing, or an Apps card). */
export interface AppListing {
  domain: string
  url?: string
  publisher?: string
}

export interface NameMismatch {
  /** the web address the name mentions, e.g. "paypal.com" */
  claimed: string
  /** the site the app runs on */
  domain: string
}

export interface AppTrust {
  verified: boolean
  /** the certified name of the publisher, when verified */
  publisherName?: string
}

export const UNKNOWN_TRUST: AppTrust = { verified: false }

/* ──────────────────────────────  Domains  ─────────────────────────────── */

/** The host an originator or address runs on: lower case, no scheme, path, port, trailing dot. */
export function hostOf(value: string | undefined): string {
  let text = (value || '').trim().toLowerCase()
  if (text.startsWith('babbage_app_')) text = text.slice(12)
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  text = text.replace(/[/?#].*$/, '').replace(/^[^@]*@/, '')
  if (text.startsWith('[')) return text.slice(0, text.indexOf(']') + 1) // IPv6 literal
  return text.replace(/:\d+$/, '').replace(/\.$/, '')
}

/** The host without a leading `www.`: www.example.com and example.com are one site. */
const siteHost = (value: string | undefined) => hostOf(value).replace(/^www\./, '')

const isIp = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')
/** This computer: development servers, never flagged or verified by name. */
export const isLocalHost = (host: string) => host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]'

/**
 * Suffixes under which anyone can register a name, so the registrable domain is one label more:
 * country second levels (example.co.uk) and shared hosts (alice.github.io ≠ mallory.github.io).
 * A short list, not the whole Public Suffix List: a suffix missing here makes two sites on it
 * look like one, which can only hide a name warning, never grant the Verified badge (that needs
 * the exact host).
 */
const MULTI_LABEL_SUFFIXES = new Set([
  // country second levels
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'ac.uk', 'gov.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'org.nz', 'net.nz', 'govt.nz', 'ac.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'gr.jp',
  'co.kr', 'or.kr', 'ac.kr', 'go.kr',
  'com.br', 'net.br', 'org.br', 'gov.br',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.hk', 'org.hk', 'net.hk', 'com.tw', 'org.tw', 'net.tw',
  'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'gov.in', 'ac.in',
  'co.za', 'org.za', 'net.za', 'gov.za',
  'com.mx', 'org.mx', 'gob.mx', 'com.ar', 'gob.ar', 'com.co', 'com.pe', 'com.ve',
  'com.sg', 'edu.sg', 'gov.sg', 'com.my', 'com.ph', 'com.vn', 'co.th', 'in.th', 'co.id', 'or.id', 'ac.id',
  'com.tr', 'gov.tr', 'com.pl', 'net.pl', 'org.pl', 'com.ru', 'org.ru', 'com.ua', 'co.il', 'org.il',
  'com.sa', 'com.eg', 'com.pk', 'com.bd', 'com.ng', 'co.ke',
  // shared hosting: each customer gets a name under these
  'github.io', 'gitlab.io', 'vercel.app', 'now.sh', 'netlify.app', 'netlify.com', 'pages.dev', 'workers.dev',
  'herokuapp.com', 'web.app', 'firebaseapp.com', 'appspot.com', 'onrender.com', 'fly.dev', 'railway.app',
  'up.railway.app', 'glitch.me', 'surge.sh', 'azurewebsites.net', 'azurestaticapps.net', 'cloudfront.net',
  'amplifyapp.com', 'ngrok.io', 'ngrok-free.app', 'ngrok.app', 'replit.app', 'repl.co', 'deno.dev', 'blogspot.com',
  'wordpress.com', 'wixsite.com', 'squarespace.com', 'myshopify.com', 'webflow.io', 'framer.app', 'bubbleapps.io',
  'loca.lt', 'trycloudflare.com', 'koyeb.app', 'render.com', 'pythonanywhere.com', 'codesandbox.io', 'csb.app', 'stackblitz.io',
])

/**
 * The part of a host someone registers: example.com for app.example.com, example.co.uk for
 * shop.example.co.uk, alice.github.io for alice.github.io. IPs, localhost and single labels
 * are their own registrable domain.
 */
export function registrableDomain(value: string): string {
  const host = hostOf(value)
  if (!host || isIp(host) || !host.includes('.')) return host
  const labels = host.split('.')
  for (const take of [3, 2]) {
    if (labels.length > take && MULTI_LABEL_SUFFIXES.has(labels.slice(-take).join('.'))) return labels.slice(-(take + 1)).join('.')
  }
  return labels.slice(-2).join('.')
}

export const sameRegistrableDomain = (a: string, b: string) => !!registrableDomain(a) && registrableDomain(a) === registrableDomain(b)

/**
 * Endings that make a word in an app's name a web address. Deliberately a short list of the
 * common ones: "Hello.World" or "v2.0" in a name is not an address claim.
 */
const ADDRESS_TLDS = new Set([
  'com', 'net', 'org', 'io', 'app', 'dev', 'co', 'ai', 'me', 'info', 'biz', 'xyz', 'site', 'online', 'store', 'shop', 'tech',
  'gov', 'edu', 'money', 'finance', 'bank', 'cash', 'pay', 'exchange', 'wallet', 'network', 'cloud', 'us', 'uk', 'ca', 'au',
  'de', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'br', 'jp', 'cn', 'in', 'ru', 'kr', 'id', 'mx', 'ch', 'se', 'no', 'dk', 'fi',
  'be', 'at', 'ie', 'nz', 'za', 'sg', 'hk', 'tw', 'tv', 'gg', 'ly', 'to', 'sh', 'eu', 'asia',
])
const ADDRESS_IN_TEXT = /(?:^|[^a-z0-9.-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?![a-z0-9-])/gi

/** The web addresses an app's name mentions ("PayPal.com Wallet" → ["paypal.com"]). */
export function addressesInName(name: string | undefined): string[] {
  const found: string[] = []
  for (const match of (name || '').matchAll(ADDRESS_IN_TEXT)) {
    const address = match[1].toLowerCase()
    const tld = address.slice(address.lastIndexOf('.') + 1)
    if (ADDRESS_TLDS.has(tld) && !found.includes(address)) found.push(address)
  }
  return found
}

/**
 * The name claims another site: it mentions a web address whose registrable domain isn't the
 * one the app runs on. Plain names ("PayPal") and apps on this computer are never flagged.
 */
export function findNameMismatch(originator: string, manifestName: string | undefined): NameMismatch | null {
  const host = hostOf(originator)
  if (!host || isLocalHost(host)) return null
  const claimed = addressesInName(manifestName).find(address => !sameRegistrableDomain(address, host))
  return claimed ? { claimed, domain: host } : null
}

/* ─────────────────────────────  Verification  ──────────────────────────── */

/** The listing names the site the app runs on (domain or web address; `www.` aside, port ignored). */
export function listingMatchesSite(originator: string, listing: AppListing): boolean {
  const host = siteHost(originator)
  if (!host) return false
  return siteHost(listing.domain) === host || (!!listing.url && siteHost(listing.url) === host)
}

/**
 * The one publisher the directory names for this site, or undefined when there's none, no
 * listing names a publisher, or listings disagree.
 */
export function publisherForSite(originator: string, listings: AppListing[]): string | undefined {
  const publishers = new Set(listings.filter(listing => listing.publisher && listingMatchesSite(originator, listing)).map(listing => listing.publisher!.toLowerCase()))
  return publishers.size === 1 ? [...publishers][0] : undefined
}

/**
 * A certificate about `subject` signed by a certifier you trust. The wallet answers saved
 * contacts with stand-in certificates (no signature, "certified" by the person themselves):
 * those are your own words, not a certifier's, so they don't count.
 */
export function trustedCertificates(certificates: IdentityCertificate[] | undefined, subject: string, trustedCertifiers: string[]): IdentityCertificate[] {
  const trusted = new Set(trustedCertifiers.map(key => key.toLowerCase()))
  return (certificates ?? []).filter(cert => !!cert?.signature && !!cert.certifier
    && cert.subject?.toLowerCase() === subject.toLowerCase()
    && cert.certifier.toLowerCase() !== cert.subject.toLowerCase()
    && trusted.has(cert.certifier.toLowerCase()))
}

/** The name a certificate gives its subject, if it has a readable one. */
function displayName(cert: IdentityCertificate): string | undefined {
  try {
    const name = IdentityClient.parseIdentity(cert).name?.trim()
    return name && name !== 'Unknown Identity' ? name : undefined
  } catch { return undefined }
}

/** The decision, from what the lookups found. */
export function decideAppTrust({ originator, listings, publisher, certificates, trustedCertifiers }: {
  originator: string
  listings: AppListing[]
  /** the key whose certificates were looked up (from publisherForSite) */
  publisher?: string
  certificates?: IdentityCertificate[]
  trustedCertifiers: string[]
}): AppTrust {
  const listed = publisherForSite(originator, listings)
  if (!listed || !publisher || listed !== publisher.toLowerCase()) return UNKNOWN_TRUST
  const certs = trustedCertificates(certificates, listed, trustedCertifiers)
  if (!certs.length) return UNKNOWN_TRUST
  return { verified: true, publisherName: certs.map(displayName).find(Boolean) }
}

/* ───────────────────────────  Lookups, cached  ─────────────────────────── */

export interface AppTrustLookups {
  /** listings for this site (or the whole directory); [] when the directory doesn't list it */
  findListings: (host: string) => Promise<AppListing[]>
  /** the identity overlay's certificates for a key, as the wallet's discoverByIdentityKey gives them */
  discover: (identityKey: string) => Promise<IdentityCertificate[]>
  trustedCertifiers: string[]
  /** separates wallets and networks in the cache */
  scope: string
}

const trustCache = new Map<string, Promise<AppTrust>>()

/** Forget every answer (tests; or after trust settings change, the scope changes anyway). */
export function clearAppTrustCache() { trustCache.clear() }

const withTimeout = <T>(work: Promise<T>, fallback: T, ms: number) => new Promise<T>(resolve => {
  const timer = setTimeout(() => resolve(fallback), ms)
  void work.then(value => { clearTimeout(timer); resolve(value) }, () => { clearTimeout(timer); resolve(fallback) })
})

/**
 * Whether the app at `originator` is verified. Given `listing` (the Apps page already has it),
 * the directory isn't asked; `null` means "known not to be listed". Answers are cached for the
 * session per scope, site and trusted certifiers; a failed lookup isn't cached, and a slow one
 * gives "unknown" after `timeoutMs` while it carries on into the cache for next time.
 */
export function checkAppTrust(lookups: AppTrustLookups, originator: string, listing?: AppListing | null, timeoutMs = APP_TRUST_TIMEOUT_MS): Promise<AppTrust> {
  const host = siteHost(originator)
  if (!host || listing === null || isLocalHost(host)) return Promise.resolve(UNKNOWN_TRUST)
  const key = JSON.stringify([lookups.scope, host, listing ? [siteHost(listing.domain), listing.url ? siteHost(listing.url) : '', listing.publisher || ''] : '', [...lookups.trustedCertifiers].sort()])
  let pending = trustCache.get(key)
  if (!pending) {
    const started: Promise<AppTrust> = (async () => {
      const listings = listing ? [listing] : await lookups.findListings(host)
      const publisher = publisherForSite(originator, listings)
      if (!publisher) return UNKNOWN_TRUST
      const certificates = await lookups.discover(publisher)
      return decideAppTrust({ originator, listings, publisher, certificates, trustedCertifiers: lookups.trustedCertifiers })
    })()
    started.catch(() => { if (trustCache.get(key) === started) trustCache.delete(key) })
    pending = started
    trustCache.set(key, pending)
  }
  return withTimeout(pending, UNKNOWN_TRUST, timeoutMs)
}

/* ─────────────────────────  The directory, cached  ─────────────────────── */

const listingsByNetwork = new Map<string, Promise<AppListing[]>>()

/**
 * Hand over the directory the Apps page is loading (or has), so badges needn't load it again.
 * A load that fails is forgotten, so the next badge tries for itself.
 */
export function primeAppListings(network: string, listings: AppListing[] | Promise<AppListing[]>) {
  const pending = Promise.resolve(listings)
  pending.catch(() => { if (listingsByNetwork.get(network) === pending) listingsByNetwork.delete(network) })
  listingsByNetwork.set(network, pending)
}

/** The directory for a network, loaded once per session (a failed load is tried again next time). */
export function cachedAppListings(network: string, load: () => Promise<AppListing[]>): Promise<AppListing[]> {
  let pending = listingsByNetwork.get(network)
  if (!pending) {
    const started = load()
    started.catch(() => { if (listingsByNetwork.get(network) === started) listingsByNetwork.delete(network) })
    pending = started
    listingsByNetwork.set(network, pending)
  }
  return pending
}
