/**
 * What the Apps screen shows, kept apart from the screen so it can be tested: the directory's
 * cards and categories, connected apps in the order people reach for them (pinned, then the
 * most recently used), search, and the few keys a focused app card answers.
 */
import type { PublishedApp } from 'metanet-apps/src/types'
import type { RecentApp } from './getApps'

export type AppsTab = 'connected' | 'discover'
export const APPS_TABS = ['connected', 'discover'] as const

export interface AppCard {
  name: string
  description: string
  domain: string
  url?: string
  icon?: string
  category?: string
  tags?: string[]
  /** directory listings: the publisher's identity key */
  publisher?: string
  /** directory listings: when it was published (ms), if the listing says */
  releasedAt?: number
  /** directory listings: a wide picture and screenshots, if the publisher gave them */
  banner?: string
  screenshots?: string[]
  changelog?: string
  /** connected apps only */
  isPinned?: boolean
  /** connected apps only: when it last used the wallet (ms) */
  lastUsed?: number
}

/** For comparing names, domains and descriptions: no protocol, case or trailing slash. */
export const bare = (value = '') => value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

/** The address an app opens at: its listed website, or its domain. */
export const appAddress = (app: { url?: string; domain: string }) => app.url || `https://${bare(app.domain)}`

/** The address to open, only when it is a web address (http or https); anything else is refused. */
export function launchableUrl(app: { url?: string; domain: string }): string | null {
  try {
    const url = new URL(appAddress(app))
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null
  } catch { return null }
}

/** Whether the card's description says more than its title and domain (without a manifest it is just the domain). */
export const describes = (app: AppCard) => !!bare(app.description) && bare(app.description) !== bare(app.name) && bare(app.description) !== bare(app.domain)

/** The directory's listings as cards, with blank categories dropped. */
export function catalogCards(catalog: PublishedApp[]): AppCard[] {
  return catalog.map(({ metadata }) => ({
    name: metadata.name || metadata.domain,
    description: metadata.description,
    domain: metadata.domain,
    url: metadata.httpURL,
    icon: metadata.icon,
    category: metadata.category?.trim() || undefined,
    tags: metadata.tags,
    publisher: metadata.publisher || undefined,
    releasedAt: Number.isFinite(Date.parse(metadata.release_date)) ? Date.parse(metadata.release_date) : undefined,
    banner: safeImage(metadata.banner_image_url),
    screenshots: (metadata.screenshot_urls ?? []).map(safeImage).filter((url): url is string => !!url).slice(0, 8),
    changelog: metadata.changelog?.trim() || undefined,
  }))
}

/** Connected apps, pinned first, then the most recently used. */
export function connectedCards(apps: RecentApp[]): AppCard[] {
  return [...apps]
    .sort((a, b) => Number(!!b.isPinned) - Number(!!a.isPinned) || (b.timestamp || 0) - (a.timestamp || 0))
    .map(app => ({ name: app.name || app.domain, description: app.domain, domain: app.domain, icon: app.iconImageUrl, isPinned: !!app.isPinned, lastUsed: app.timestamp }))
}

/** The domains of connected apps, compared without protocol or case. */
export function connectedDomains(apps: { domain: string }[]): Set<string> {
  return new Set(apps.map(app => bare(app.domain)))
}

/** Every word typed appears in the app's name, domain, description, category or tags. */
export function matchesSearch(app: AppCard, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const haystack = [app.name, app.domain, app.description, app.category, ...(app.tags ?? [])].filter(Boolean).join(' ').toLowerCase()
  return words.every(word => haystack.includes(word))
}

export interface AppCategory { key: string; label: string; count: number }

/**
 * A category as people read it: spaces tidied, and a word written all in lower case given its
 * capital ("news" → "News"); "AI" and "Books & Publishing" stay as they are.
 */
export function categoryLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').split(' ').map(word => /^[a-z]/.test(word) && word === word.toLowerCase() ? word[0].toUpperCase() + word.slice(1) : word).join(' ')
}

/** The categories in the directory, largest first (then by name), ignoring case and spacing. */
export function appCategories(cards: AppCard[]): AppCategory[] {
  const found = new Map<string, AppCategory>()
  for (const card of cards) {
    if (!card.category?.trim()) continue
    const label = categoryLabel(card.category)
    const key = label.toLowerCase()
    const entry = found.get(key)
    if (entry) entry.count++
    else found.set(key, { key, label, count: 1 })
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export const ALL_CATEGORIES = 'all'

/** The category chosen, while the directory still has it; otherwise all. */
export function effectiveCategory(chosen: string, categories: AppCategory[]): string {
  return categories.some(category => category.key === chosen) ? chosen : ALL_CATEGORIES
}

export function inCategory(app: AppCard, category: string): boolean {
  return category === ALL_CATEGORIES || (!!app.category && categoryLabel(app.category).toLowerCase() === category)
}

/** Connected apps split for display: pinned, then the rest. */
export function splitPinned(cards: AppCard[]): { pinned: AppCard[]; recent: AppCard[] } {
  return { pinned: cards.filter(card => card.isPinned), recent: cards.filter(card => !card.isPinned) }
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600_000],
  ['month', 30 * 24 * 3600_000],
  ['week', 7 * 24 * 3600_000],
  ['day', 24 * 3600_000],
  ['hour', 3600_000],
  ['minute', 60_000],
]

/** "2 days ago", "yesterday", "now", in the reader's language; empty when there is no time. */
export function relativeTime(timestamp: number | undefined, now: number, locale = 'en'): string {
  if (!timestamp || !Number.isFinite(timestamp)) return ''
  const elapsed = Math.max(0, now - timestamp)
  let format: Intl.RelativeTimeFormat
  try { format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }) }
  catch { format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) }
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return format.format(-Math.floor(elapsed / size), unit)
  }
  return format.format(0, 'second')
}

export type AppCardShortcut = 'manage' | 'pin'

/**
 * The keys a focused app card answers, after Raycast's secondary actions:
 * mod+Enter manages access, mod+Shift+P pins or unpins. (Enter opens, through the roving list.)
 */
export function appCardShortcut(event: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): AppCardShortcut | null {
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!modifier || event.altKey) return null
  if (event.key === 'Enter' && !event.shiftKey) return 'manage'
  if (event.shiftKey && (event.key.toLowerCase() === 'p' || event.code === 'KeyP')) return 'pin'
  return null
}

/** The categories shown as chips (at least `min` apps, at most `max`), and the rest for the More menu. */
export function splitCategories(categories: AppCategory[], min = 3, max = 6): { shown: AppCategory[]; more: AppCategory[] } {
  const shown = categories.filter(category => category.count >= min).slice(0, max)
  return { shown, more: categories.filter(category => !shown.includes(category)) }
}

/** A picture from a listing, only over https (a listing can't point the app at local files or other schemes). */
export function safeImage(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  try { return new URL(url).protocol === 'https:' ? url : undefined } catch { return undefined }
}

/** A listing's one-line subtitle: its description's first sentence, as the stores show under a name. */
export function subtitleOf(app: Pick<AppCard, 'description'>): string {
  const text = (app.description || '').replace(/\s+/g, ' ').trim()
  const end = text.search(/[.!?](\s|$)/)
  return end > 0 && end < 140 ? text.slice(0, end + 1) : text
}

export const NEW_DAYS = 30
/** Published in the last month. */
export const isNew = (app: Pick<AppCard, 'releasedAt'>, now = Date.now()) => !!app.releasedAt && app.releasedAt <= now && now - app.releasedAt < NEW_DAYS * 86_400_000

/** The latest listings, newest first, for the New shelf. */
export function newestApps(cards: AppCard[], count = 8, now = Date.now()): AppCard[] {
  return cards.filter(card => isNew(card, now)).sort((a, b) => (b.releasedAt ?? 0) - (a.releasedAt ?? 0)).slice(0, count)
}

/* ----------------------------- Discover: order and "hide used" ----------------------------- */

export type DiscoverSort = 'featured' | 'newest' | 'name'
export const DISCOVER_SORTS: readonly DiscoverSort[] = ['featured', 'newest', 'name']

/** The directory in the chosen order: as listed, newest first, or A–Z. */
export function sortDiscover(cards: AppCard[], sort: DiscoverSort, locale?: string): AppCard[] {
  if (sort === 'newest') return [...cards].sort((a, b) => (b.releasedAt ?? 0) - (a.releasedAt ?? 0))
  if (sort === 'name') { const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true }); return [...cards].sort((a, b) => collator.compare(a.name, b.name)) }
  return cards
}

/* ------------------------------ Connected: what each app may do ----------------------------- */

/**
 * What a connected app was granted: a spending allowance (sats a month), and identity access.
 * `spent` is what the wallet has counted against that allowance this month (see useAppAccess):
 * undefined when there is no allowance or it couldn't be read.
 */
export interface AppAccessSummary { spend: number; identity: boolean; spent?: number }
export type ConnectedFilter = 'all' | 'spend' | 'stale' | 'identity'
export const CONNECTED_FILTERS: readonly ConnectedFilter[] = ['all', 'spend', 'stale', 'identity']
export const STALE_DAYS = 90

/** Not used for three months (or never recorded): a connection worth reviewing. */
export const isStale = (app: Pick<AppCard, 'lastUsed'>, now = Date.now()) => !app.lastUsed || now - app.lastUsed > STALE_DAYS * 86_400_000

export function matchesConnected(app: AppCard, filter: ConnectedFilter, access: AppAccessSummary | undefined, now = Date.now()): boolean {
  switch (filter) {
    case 'spend': return !!access && access.spend > 0
    case 'identity': return !!access?.identity
    case 'stale': return isStale(app, now)
    default: return true
  }
}

export function countConnected(apps: AppCard[], access: Record<string, AppAccessSummary>, now = Date.now()): Record<ConnectedFilter, number> {
  const counts: Record<ConnectedFilter, number> = { all: apps.length, spend: 0, stale: 0, identity: 0 }
  for (const app of apps) for (const filter of ['spend', 'stale', 'identity'] as const) if (matchesConnected(app, filter, access[bare(app.domain)], now)) counts[filter]++
  return counts
}

/* --------------------------- Connected: spending against the limit --------------------------- */

/** From this share of its monthly limit, a row says the app is almost at it. */
export const NEAR_LIMIT = 0.8
export type SpendLevel = 'ok' | 'near' | 'reached'
export interface SpendUsage { spent: number; limit: number; percent: number; level: SpendLevel }

/**
 * How much of its monthly limit an app has used, for the row's meter: nothing when it has no
 * limit or the month's spending couldn't be read. More received than spent counts as nothing
 * spent. "Reached" is the wallet's own rule: a payment fits only while spent + amount ≤ limit,
 * so at the limit the next payment asks you again.
 */
export function spendUsage(access: AppAccessSummary | undefined): SpendUsage | null {
  const limit = access?.spend ?? 0
  if (!(limit > 0) || access?.spent === undefined || !Number.isFinite(access.spent)) return null
  const spent = Math.max(0, access.spent)
  const ratio = spent / limit
  const level: SpendLevel = ratio >= 1 ? 'reached' : ratio >= NEAR_LIMIT ? 'near' : 'ok'
  // Floor, so 99.6% doesn't read as a full meter before the limit is reached.
  return { spent, limit, percent: level === 'reached' ? 100 : Math.min(99, Math.floor(ratio * 100)), level }
}

/* ------------------------------ Connected: disconnect unused apps ----------------------------- */

/**
 * The apps "Disconnect unused apps" offers: the ones in the stale filter. Pinned ones are listed
 * but left unticked, since pinning says you mean to keep them.
 */
export function disconnectCandidates(apps: AppCard[], now = Date.now()): { apps: AppCard[]; ticked: string[] } {
  const stale = apps.filter(app => isStale(app, now))
  return { apps: stale, ticked: stale.filter(app => !app.isPinned).map(app => app.domain) }
}

/* ------------------------------------- Links into Apps -------------------------------------- */

/**
 * What a link into Apps asks for: `?tab=connected|discover`, and `?filter=stale|spend|identity`
 * (which means the Connected tab). Anything else is ignored.
 */
export function readAppsLink(search: string): { tab?: AppsTab; filter?: ConnectedFilter } {
  const params = new URLSearchParams(search)
  const tab = params.get('tab'), filter = params.get('filter')
  const asked: { tab?: AppsTab; filter?: ConnectedFilter } = {}
  if (APPS_TABS.includes(tab as AppsTab)) asked.tab = tab as AppsTab
  if (CONNECTED_FILTERS.includes(filter as ConnectedFilter) && filter !== 'all') { asked.filter = filter as ConnectedFilter; asked.tab = 'connected' }
  return asked
}

/** The domain in /dashboard/app/<domain>, if the address names one. */
export function appDomainFromPath(pathname: string): string | undefined {
  const match = /^\/dashboard\/app\/([^/]+)/.exec(pathname)
  if (!match) return undefined
  try { return decodeURIComponent(match[1]) } catch { return undefined }
}
