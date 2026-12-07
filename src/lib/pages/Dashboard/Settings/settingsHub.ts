/**
 * The pure parts of the Settings hub: the settings filter (after macOS and Raycast settings
 * search) and the security overview at the top of the page (after 1Password's Watchtower and
 * CleanMyMac: a plain status and one obvious next step).
 *
 * No React and no storage, so it is tested directly (test/settingsHub.test.ts).
 */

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

/** What the security overview checks. */
export type SecurityCheckId = 'backup' | 'auto-lock'

export interface SecurityCheck { id: SecurityCheckId; ok: boolean }

export interface SecurityOverview {
  checks: SecurityCheck[]
  /** how many checks pass */
  done: number
  total: number
  /** the one thing to do next, most important first; null when everything is done */
  next: SecurityCheckId | null
  /** when the recovery phrase was last saved, copied or split, if it was */
  backedUpAt: Date | null
}

/** The choice "Turn on" makes when auto-lock is off: long enough not to get in the way. */
export const RECOMMENDED_AUTO_LOCK_MINUTES = 15

/** A saved ISO timestamp as a date, or null for anything missing or unreadable. */
export function parseBackupTime(value: string | null | undefined): Date | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time)
}

/**
 * The security status, from the backup marker (getWalletBackupTime) and the auto-lock choice
 * (readAutoLockMinutes). A backup matters more than locking: without one, losing this computer
 * loses the wallet, so it is the next step whenever it is missing.
 */
export function securityOverview({ backedUpAt, autoLockMinutes }: { backedUpAt: string | null | undefined; autoLockMinutes: number }): SecurityOverview {
  const backupDate = parseBackupTime(backedUpAt)
  const checks: SecurityCheck[] = [
    { id: 'backup', ok: backupDate !== null },
    { id: 'auto-lock', ok: Number.isFinite(autoLockMinutes) && autoLockMinutes > 0 },
  ]
  const done = checks.filter(check => check.ok).length
  return { checks, done, total: checks.length, next: checks.find(check => !check.ok)?.id ?? null, backedUpAt: backupDate }
}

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
