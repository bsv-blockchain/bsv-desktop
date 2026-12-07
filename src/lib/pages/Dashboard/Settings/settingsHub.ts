/**
 * The pure parts of the Settings hub: the settings filter (after macOS and Raycast settings
 * search) and the security overview at the top of the page (after 1Password's Watchtower and
 * CleanMyMac: a plain status and one obvious next step).
 *
 * No React and no storage, so it is tested directly (test/settingsHub.test.ts).
 */
import { bare, isStale, type AppAccessSummary } from '../Apps/appsModel'

/** Lowercase, without accents, with runs of spaces collapsed: "Écran  Clair" → "ecran clair". */
export function normalizeSettingsText(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Whether a setting answers the query: every word typed appears somewhere in the setting's text
 * (its title, description and keywords), in any order. An empty query matches everything.
 */
export function settingMatches(query: string, text: readonly string[]): boolean {
  const words = normalizeSettingsText(query).split(' ').filter(Boolean)
  if (words.length === 0) return true
  const haystack = normalizeSettingsText(text.join(' '))
  return words.every(word => haystack.includes(word))
}

export interface SearchableSetting { id: string; text: readonly string[] }

/** The settings that match, in their original order. */
export function filterSettings<T extends SearchableSetting>(settings: readonly T[], query: string): T[] {
  return settings.filter(setting => settingMatches(query, setting.text))
}

/**
 * What the security overview checks, most important first. The first two are always there; the
 * others appear when the page knows enough to judge them (a backup to age, biometrics this computer
 * has, apps that have been connected).
 */
export type SecurityCheckId = 'backup' | 'backup-check' | 'auto-lock' | 'biometrics' | 'stale-spending' | 'identity-apps'

export interface SecurityCheck {
  id: SecurityCheckId
  ok: boolean
  /** apps items: how many apps need a look */
  count?: number
  /** for information: shown, but not counted in done/total and never the next step */
  advisory?: boolean
}

export interface SecurityOverview {
  checks: SecurityCheck[]
  /** how many checks pass */
  done: number
  total: number
  /** the one thing to do next, most important first; null when everything is done */
  next: SecurityCheckId | null
  /** when the recovery phrase was last saved, copied, split or checked, if it was */
  backedUpAt: Date | null
}

/** The choice "Turn on" makes when auto-lock is off: long enough not to get in the way. */
export const RECOMMENDED_AUTO_LOCK_MINUTES = 15

/** A backup older than this is worth checking: paper fades, drawers move, shares get lost. */
export const BACKUP_CHECK_MONTHS = 12

/** A saved ISO timestamp as a date, or null for anything missing or unreadable. */
export function parseBackupTime(value: string | null | undefined): Date | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time)
}

/** Whole calendar months from `from` to `now` (0 when `from` is in the future). */
export function monthsBetween(from: Date, now: Date): number {
  let months = (now.getFullYear() - from.getFullYear()) * 12 + (now.getMonth() - from.getMonth())
  if (now.getDate() < from.getDate()) months--
  return Math.max(0, months)
}

/** Whether a backup made at `backedUpAt` is due its yearly check: more than 12 months old. */
export function backupCheckDue(backedUpAt: Date | null, now: Date = new Date()): boolean {
  if (!backedUpAt) return false
  const due = new Date(backedUpAt.getTime())
  due.setMonth(due.getMonth() + BACKUP_CHECK_MONTHS)
  return now.getTime() > due.getTime()
}

/**
 * How long ago a backup was, in the unit people say it in: days under a month, months under two
 * years ("14 months ago", as 1Password says it), then years. For Intl.RelativeTimeFormat.
 */
export function backupAge(backedUpAt: Date, now: Date = new Date()): { value: number; unit: 'day' | 'month' | 'year' } {
  const months = monthsBetween(backedUpAt, now)
  if (months < 1) return { value: Math.max(0, Math.floor((now.getTime() - backedUpAt.getTime()) / 86_400_000)), unit: 'day' }
  if (months < 24) return { value: months, unit: 'month' }
  return { value: Math.floor(months / 12), unit: 'year' }
}

/** "14 months ago", "yesterday", "today", in the reader's language. */
export function formatBackupAge(backedUpAt: Date, now: Date = new Date(), locale = 'en'): string {
  const { value, unit } = backupAge(backedUpAt, now)
  let format: Intl.RelativeTimeFormat
  try { format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }) } catch { format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) }
  return format.format(-value, unit)
}

/** What the overview needs to know about connected apps (Apps → Connected's filters). */
export interface AppsReview {
  /** apps with a spending limit that haven't been used for three months */
  staleSpending: number
  /** apps that can see your identity certificates */
  identity: number
}

/**
 * Counts the connected apps worth a look, from what the Apps screen already knows: each app's
 * last use and its access summary (keyed by its bare domain). Apps whose access hasn't loaded
 * yet count as nothing.
 */
export function reviewApps(apps: readonly { domain: string; lastUsed?: number }[], access: Record<string, AppAccessSummary>, now = Date.now()): AppsReview {
  let staleSpending = 0
  let identity = 0
  for (const app of apps) {
    const summary = access[bare(app.domain)]
    if (!summary) continue
    if (summary.spend > 0 && isStale(app, now)) staleSpending++
    if (summary.identity) identity++
  }
  return { staleSpending, identity }
}

export interface SecurityInputs {
  backedUpAt: string | null | undefined
  autoLockMinutes: number
  now?: Date
  /** this computer's biometrics (Touch ID, Windows Hello); leave out when there are none */
  biometrics?: { available: boolean; on: boolean } | null
  /** connected apps to review; leave out until they are known */
  apps?: AppsReview | null
  /** whether this wallet's backup can be checked here (recovery-phrase wallets); default true */
  canCheckBackup?: boolean
}

/**
 * The security status, after 1Password's Watchtower: each item a plain status with one fix. A
 * backup matters most (without one, losing this computer loses the wallet), then checking an old
 * backup still works, then locking, then apps that can still spend but aren't used. Two items are
 * for information only, shown but never counted or offered as the next step: apps that can see
 * who you are (often on purpose), and biometrics (a convenience, not a fix: its row is a switch
 * that turns Touch ID on or off at any time, as is the one under Settings → Security).
 */
export function securityOverview({ backedUpAt, autoLockMinutes, now = new Date(), biometrics, apps, canCheckBackup = true }: SecurityInputs): SecurityOverview {
  const backupDate = parseBackupTime(backedUpAt)
  const checks: SecurityCheck[] = [{ id: 'backup', ok: backupDate !== null }]
  if (backupDate && canCheckBackup) checks.push({ id: 'backup-check', ok: !backupCheckDue(backupDate, now) })
  checks.push({ id: 'auto-lock', ok: Number.isFinite(autoLockMinutes) && autoLockMinutes > 0 })
  if (apps) {
    checks.push({ id: 'stale-spending', ok: apps.staleSpending === 0, count: apps.staleSpending })
    checks.push({ id: 'identity-apps', ok: apps.identity === 0, count: apps.identity, advisory: true })
  }
  if (biometrics?.available) checks.push({ id: 'biometrics', ok: biometrics.on, advisory: true })
  const counted = checks.filter(check => !check.advisory)
  const done = counted.filter(check => check.ok).length
  return { checks, done, total: counted.length, next: counted.find(check => !check.ok)?.id ?? null, backedUpAt: backupDate }
}

/** Where each item's fix is: the backup page (at its check), Apps → Connected filtered. */
export const BACKUP_PATH = '/dashboard/settings/backup'
export const BACKUP_CHECK_PATH = `${BACKUP_PATH}?check=phrase`
export const appsReviewPath = (filter: 'stale' | 'identity' | 'spend') => `/dashboard/apps?tab=connected&filter=${filter}`

/**
 * Splits a section's rows into runs of the same kind, keeping their order, so each run of
 * navigation rows becomes one keyboard list (one Tab stop, arrows inside) while inline controls
 * keep their own Tab stops.
 */
export function groupRuns<T extends { kind: string }>(rows: readonly T[]): { kind: T['kind']; rows: T[] }[] {
  const runs: { kind: T['kind']; rows: T[] }[] = []
  for (const row of rows) {
    const last = runs[runs.length - 1]
    if (last && last.kind === row.kind) last.rows.push(row)
    else runs.push({ kind: row.kind, rows: [row] })
  }
  return runs
}
