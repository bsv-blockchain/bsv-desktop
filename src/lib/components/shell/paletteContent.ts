import { groupedIdentifier, identonym, isIdentifier, personLabel } from '../sigil/identityDisplay'
/**
 * What the palette finds besides commands, after 1Password and Raycast: your contacts, apps and
 * recent activity, in sections under the commands (CommandPalette.tsx). Pure, so ranking,
 * grouping and the links can be tested without a DOM; the data is read by PaletteContentLoader.
 *
 *   Contacts  by name, certified name or badge, and by the start of their key or address
 *             → the contact on Contacts; ⌘↵ (Ctrl+Enter) pays them (the Payments form, filled in)
 *   Apps      connected apps, then the directory, by name, domain or category
 *             → opens the app as Apps does; ⌘↵ Manage access (connected) or its listing (directory)
 *   Activity  recent actions by who, description, amount in satoshis or the start of a txid
 *             → that transaction on Activity
 *
 * Content is searched only once something is typed, ranked with the commands' scoring
 * (paletteSearch.ts), at most SECTION_LIMIT per section, with a "Show all in …" row after.
 * Titles and keywords are scored as commands are; subtitles are only shown. Fuzzy matching
 * (letters in order) only counts on a title: in descriptions, keys and amounts it
 * would match nearly everything. Keys, addresses, txids and amounts match only from their start.
 *
 * Safety: nothing here pays or grants anything. Pay opens the Payments form, which is still reviewed.
 */
import { fieldScore, scoreCommand } from './paletteSearch'

export type ContentSection = 'contacts' | 'appResults' | 'activity'
/** Display order, after the commands. */
export const CONTENT_SECTIONS: readonly ContentSection[] = ['contacts', 'appResults', 'activity']
/** Rows shown per section before "Show all in …". */
export const SECTION_LIMIT = 5
/** Keys, addresses and txids match from this many characters (fewer would match most of them); amounts from two digits. */
export const MIN_PREFIX = 4

export type ContentAction = { type: 'route'; path: string } | { type: 'url'; url: string }

/** What the row's icon tile shows. */
export type ContentFace =
  | { kind: 'contact'; recipient: string; contactKind: 'identity' | 'address'; name: string; avatarURL?: string }
  | { kind: 'app'; name: string; icon?: string; domain: string }
  | { kind: 'activity'; direction: 'in' | 'out' | 'neutral' }
  | { kind: 'more'; section: ContentSection }

export interface ContentItem {
  /** unique: 'contact:<recipient>', 'app:<domain>', 'activity:<txid>', 'more:<section>' */
  id: string
  section: ContentSection
  title: string
  subtitle?: string
  /** words matched like a command's keywords (full scoring) */
  keywords?: string[]
  /** matched only from their start, and only from MIN_PREFIX characters: keys, addresses, txids, amounts */
  prefixes?: string[]
  /** breaks ties between equal matches, higher first (favourites, connected apps, newer activity) */
  rank?: number
  action: ContentAction
  /** a second action on ⌘↵ / Ctrl+Enter */
  secondary?: { title: string; action: ContentAction }
  face?: ContentFace
  /** a "Show all in …" row */
  more?: boolean
}

export interface ContentGroup<T extends ContentItem = ContentItem> {
  id: ContentSection
  /** the rows shown: at most `limit` results, then the "Show all" row when there are more */
  items: T[]
  /** how many matched in all */
  total: number
}

const normalise = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** How a prefix-only field matches: the query, ignoring case (and, for numbers, separators and a sign). */
export function prefixScore(prefixes: string[] | undefined, query: string): number {
  if (!prefixes?.length) return 0
  const q = normalise(query).replace(/^@/, '')
  const digits = q.replace(/[\s,._'+\-−]/g, '')
  const numeric = /^\d+$/.test(digits)
  return prefixes.some(prefix => {
    const value = normalise(prefix)
    // Amounts from two digits ("50"); keys, addresses and txids from MIN_PREFIX characters.
    if (/^\d+$/.test(value)) return numeric && digits.length >= 2 && value.startsWith(digits)
    return q.length >= MIN_PREFIX && value.startsWith(q)
  }) ? 41 : 0 // as a keyword's word-start match
}

/**
 * The item's score for a query, on the commands' scale (scoreCommand), 0 for no match. A match
 * that is only fuzzy counts on the title alone.
 */
export function scoreContent(item: Pick<ContentItem, 'id' | 'title' | 'subtitle' | 'keywords' | 'prefixes'>, query: string): number {
  if (!normalise(query)) return 0
  const prefix = prefixScore(item.prefixes, query)
  // The subtitle is only shown: what it says is in the keywords and prefixes, matched by their rules.
  const full = scoreCommand({ id: item.id, title: item.title, keywords: item.keywords }, query)
  const best = Math.max(full, prefix)
  if (best >= 20) return best
  // Only fuzzy: keep it when the title is what matched.
  const title = fieldScore(item.title, query)
  return title > 0 && normalise(query).replace(/\s+/g, '').length >= 2 ? title * 10 + 2 : 0
}

/** Matches in one section, best first; equal matches by rank, then in the given order. */
export function searchContent<T extends ContentItem>(items: T[], query: string): T[] {
  return items
    .map((item, index) => ({ item, index, score: scoreContent(item, query) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => (b.score - a.score) || ((b.item.rank ?? 0) - (a.item.rank ?? 0)) || (a.index - b.index))
    .map(entry => entry.item)
}

/**
 * The content sections for a query, in CONTENT_SECTIONS order, empty ones left out. Nothing
 * until something is typed. `more(section, query, total)` makes the "Show all in …" row, added
 * when more than `limit` matched.
 */
export function groupContent<T extends ContentItem>(items: T[], query: string, more?: (section: ContentSection, query: string, total: number) => T, limit = SECTION_LIMIT): ContentGroup<T>[] {
  if (!query.trim()) return []
  // One row per id (a directory listing for an app you use is the connected one).
  const seen = new Set<string>()
  const unique = items.filter(item => (seen.has(item.id) ? false : (seen.add(item.id), true)))
  return CONTENT_SECTIONS.map(id => {
    const matches = searchContent(unique.filter(item => item.section === id), query)
    const rows = matches.slice(0, limit)
    if (matches.length > limit && more) rows.push(more(id, query, matches.length))
    return { id, items: rows, total: matches.length }
  }).filter(group => group.total > 0)
}

/* ------------------------------------------ links ------------------------------------------ */

const q = encodeURIComponent

/** A contact on Contacts, its sheet open (Contacts reads ?open=<recipient>). */
export const contactPath = (recipient: string) => `/dashboard/contacts?open=${q(recipient)}`
/** The Payments form, filled in for them (the same link as Contacts' Pay). */
export const payPath = (recipient: string) => `/dashboard/payments?tab=send&to=${q(recipient)}`
/** Connected app's access page. */
export const manageAppPath = (domain: string) => `/dashboard/manage-app/${q(domain)}`
/** The directory searched for one app (Apps reads ?search=). */
export const appListingPath = (name: string) => `/dashboard/apps?search=${q(name)}`
/** One transaction on Activity: searched by its txid, which finds only it; ?open asks for its details. */
export const activityPath = (txid: string) => `/dashboard/activity?search=${q(txid)}&open=${q(txid)}`

/** Where "Show all in …" goes: the section's page, searched for what was typed. */
export function showAllPath(section: ContentSection, query: string): string {
  const text = q(query.trim())
  if (section === 'contacts') return `/dashboard/contacts?search=${text}`
  if (section === 'appResults') return `/dashboard/apps?search=${text}`
  return `/dashboard/activity?search=${text}`
}

/** The address an app opens at, as Apps opens it (http or https only). */
export function appLaunchUrl(app: { url?: string; domain: string }): string | null {
  const bare = app.domain.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')
  try {
    const url = new URL(app.url || `https://${bare}`)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null
  } catch { return null }
}

/* ----------------------------------------- builders ----------------------------------------- */

export interface ContactLike {
  kind: 'identity' | 'address'
  recipient: string
  name: string
  favourite?: boolean
  certifiedName?: string
  badgeLabel?: string
  avatarURL?: string
}

const shortValue = (value: string) => (value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value)

/** Contacts as rows. `words.pay` labels the secondary action; `words.address` marks an address contact. */
export function contactItems(contacts: ContactLike[], words: { pay: string; address: string }): ContentItem[] {
  return contacts.filter(contact => contact?.recipient).map(contact => {
    const name = contact.name?.trim()
    return {
      id: `contact:${contact.recipient.toLowerCase()}`,
      section: 'contacts',
      title: personLabel(contact.recipient, name, contact.certifiedName),
      subtitle: [contact.badgeLabel, contact.kind === 'address' ? words.address : '', isIdentifier(contact.recipient) ? groupedIdentifier(contact.recipient) : name ? shortValue(contact.recipient) : ''].filter(Boolean).join(' · ') || undefined,
      keywords: [contact.certifiedName, contact.badgeLabel, identonym(contact.recipient)].filter((word): word is string => !!word),
      prefixes: [contact.recipient],
      rank: contact.favourite ? 1 : 0,
      action: { type: 'route', path: contactPath(contact.recipient) },
      secondary: { title: words.pay, action: { type: 'route', path: payPath(contact.recipient) } },
      face: { kind: 'contact', recipient: contact.recipient, contactKind: contact.kind, name: name || '', ...(contact.avatarURL ? { avatarURL: contact.avatarURL } : {}) },
    }
  })
}

export interface AppLike { name?: string; domain: string; url?: string; icon?: string; description?: string; category?: string; tags?: string[] }

const bareDomain = (value = '') => value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

/**
 * Apps as rows: connected ones first (they win a tie, and a directory listing of an app you use
 * is left out), then the directory. Apps that can't be opened (not http or https) are left out.
 */
export function appItems(connected: AppLike[], directory: AppLike[], words: { manage: string; details: string; connected: string }): ContentItem[] {
  const linked = new Set(connected.map(app => bareDomain(app.domain)))
  const rows: ContentItem[] = []
  for (const app of connected) {
    if (!app?.domain) continue
    const url = appLaunchUrl(app)
    if (!url) continue
    rows.push({
      id: `app:${bareDomain(app.domain)}`, section: 'appResults',
      title: app.name?.trim() || bareDomain(app.domain),
      subtitle: [bareDomain(app.domain), words.connected].join(' · '),
      keywords: [bareDomain(app.domain), app.category, ...(app.tags ?? [])].filter((word): word is string => !!word),
      rank: 1,
      action: { type: 'url', url },
      secondary: { title: words.manage, action: { type: 'route', path: manageAppPath(app.domain) } },
      face: { kind: 'app', name: app.name || app.domain, icon: app.icon, domain: app.domain },
    })
  }
  for (const app of directory) {
    if (!app?.domain || linked.has(bareDomain(app.domain))) continue
    const url = appLaunchUrl(app)
    if (!url) continue
    const name = app.name?.trim() || bareDomain(app.domain)
    rows.push({
      id: `app:${bareDomain(app.domain)}`, section: 'appResults',
      title: name,
      subtitle: [bareDomain(app.domain), app.category].filter(Boolean).join(' · '),
      keywords: [bareDomain(app.domain), app.category, ...(app.tags ?? [])].filter((word): word is string => !!word),
      rank: 0,
      action: { type: 'url', url },
      secondary: { title: words.details, action: { type: 'route', path: appListingPath(name) } },
      face: { kind: 'app', name, icon: app.icon, domain: app.domain },
    })
  }
  return rows
}

export interface ActivityLike {
  txid?: string
  satoshis: number
  /** the row's title, as Activity shows it (the contact, else the description) */
  title: string
  /** who, when the title is the description (an app, a short key) */
  who?: string
  /** the description, when the title is who */
  description?: string
  /** the amount as shown, or '' when amounts are hidden */
  amount?: string
}

/**
 * Recent actions as rows, newest first. Amounts are matched only when shown (`amount` given):
 * with "Hide balance" on, typing an amount finds nothing.
 */
export function activityItems(actions: ActivityLike[]): ContentItem[] {
  return actions.filter(action => !!action?.txid).map((action, index) => {
    const direction = action.satoshis > 0 ? 'in' : action.satoshis < 0 ? 'out' : 'neutral'
    const other = [action.who, action.description].find(text => !!text && text !== action.title)
    return {
      id: `activity:${action.txid}`, section: 'activity',
      title: action.title,
      subtitle: [other, action.amount].filter(Boolean).join(' · ') || undefined,
      keywords: [action.who, action.description].filter((word): word is string => !!word && word !== action.title),
      prefixes: [action.txid!, ...(action.amount ? [String(Math.abs(action.satoshis))] : [])],
      rank: -index,
      action: { type: 'route', path: activityPath(action.txid!) },
      face: { kind: 'activity', direction },
    }
  })
}

/** Commands that a content row replaces while searching: "Open <app>" for an app listed under Apps. */
export function supersededCommandIds(groups: ContentGroup[]): Set<string> {
  const ids = new Set<string>()
  for (const group of groups) {
    if (group.id !== 'appResults') continue
    for (const item of group.items) if (item.face?.kind === 'app') ids.add(`apps.open.${item.face.domain}`)
  }
  return ids
}
